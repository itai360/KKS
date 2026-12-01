// Cadet lists from spreadsheets: Excel files in the common layouts, CSV, Google
// links, and an import that moves cadets between teams instead of adding copies.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cadetsFromSpreadsheet, googleDownloadUrls, readCsv, setSheetFetcher } from '../src/sheets';
import { setup, staffMay, zip, type Ctx } from './helpers';
import { phoneKey, resolveColumns } from '../../shared/cadetColumns';
import { parseTakpatz } from '../src/takpatzSync';
import type { Cadet } from '../../shared/types';

/** A minimal .xlsx (stored zip entries): one sheet per array of rows. */
function xlsx(sheets: Record<string, (string | number)[][]>): Buffer {
  const strings: string[] = [];
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const col = (i: number) => String.fromCharCode(65 + i);
  const names = Object.keys(sheets);
  const files: [string, string][] = [
    ['xl/workbook.xml', `<workbook xmlns:r="r"><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<Relationships>${names.map((_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`],
    ...names.map((n, i): [string, string] => [
      `xl/worksheets/sheet${i + 1}.xml`,
      `<worksheet><sheetData>${sheets[n]
        .map(
          (row, r) =>
            `<row r="${r + 1}">${row
              .map((v, c) => {
                if (v === '') return '';
                if (typeof v === 'number') return `<c r="${col(c)}${r + 1}"><v>${v}</v></c>`;
                strings.push(v);
                return `<c r="${col(c)}${r + 1}" t="s"><v>${strings.length - 1}</v></c>`;
              })
              .join('')}</row>`,
        )
        .join('')}</sheetData></worksheet>`,
    ]),
  ];
  files.push(['xl/sharedStrings.xml', `<sst>${strings.map((s) => `<si><t>${esc(s)}</t></si>`).join('')}</sst>`]);
  return zip(files);
}

// like a course grade sheet: the "צוות" column numbers the cadets, the team is a title row above them
const gradeSheet = xlsx({
  ציונים: [
    ['צוות', 'מספר אישי', 'שם משפחה', 'שם פרטי', 'מבחן 1'],
    ['אלון'],
    [1, 9397319.0, 'גור אריה', 'יהב', 90],
    [2, 9239377, 'שפיגלר', 'איתן משה', 85],
    ['גיורא'],
    [1, 9198271, 'שמש', 'עמית', ''],
  ],
});

describe('reading a spreadsheet', () => {
  it('finds the cadets under team title rows, keeping first and last names apart', () => {
    const r = cadetsFromSpreadsheet(gradeSheet);
    expect(r).toMatchObject({ sheet: 'ציונים', cadets: 3, teams: ['אלון', 'גיורא'] });
    expect(r.text.split('\n')).toEqual([
      'שם פרטי\tשם משפחה\tמספר אישי\tטלפון\tצוות',
      'יהב\tגור אריה\t9397319\t\tאלון',
      'איתן משה\tשפיגלר\t9239377\t\tאלון',
      'עמית\tשמש\t9198271\t\tגיורא',
    ]);
  });

  it('reads a column for each team, and skips sheets without a list', () => {
    const r = cadetsFromSpreadsheet(xlsx({ ריק: [['הערות כלליות']], צוותים: [['צוות 1', '', 'צוות 2'], ['הילה ליפיק', '', 'עמית שמש'], ['סתיו שגב']] }));
    expect(r).toMatchObject({ sheet: 'צוותים', cadets: 3, teams: ['צוות 1', 'צוות 2'] });
    expect(r.text.split('\n')).toEqual(['שם מלא\tצוות', 'הילה ליפיק\tצוות 1', 'סתיו שגב\tצוות 1', 'עמית שמש\tצוות 2']);
  });

  it('reads CSV with quotes, and says so when there is no list', () => {
    expect(readCsv('שם מלא,צוות\n"כהן, דני",אלון\r\nמאיה לוי,"גיורא"')).toEqual([
      ['שם מלא', 'צוות'],
      ['כהן, דני', 'אלון'],
      ['מאיה לוי', 'גיורא'],
    ]);
    expect(() => cadetsFromSpreadsheet(Buffer.from('סתם טקסט'))).toThrow(/לא נמצאה בקובץ רשימת צוערים/);
  });

  it('turns Google Sheets and Drive links into download addresses, and nothing else', () => {
    expect(googleDownloadUrls('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit?usp=sharing&rtpof=true')).toEqual([
      'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/export?format=xlsx',
      'https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKlMnOpQrStUvWxYz012345',
    ]);
    expect(googleDownloadUrls('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view')[1]).toContain('id=1AbCdEfGhIjKlMnOpQrStUvWxYz012345');
    for (const bad of ['https://example.com/d/1AbCdEfGhIjKlMnOpQrStUvW/x', 'http://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvW/edit', 'not a link']) {
      expect(() => googleDownloadUrls(bad)).toThrow();
    }
  });
});

describe('importing cadets from a spreadsheet', () => {
  let c: Ctx;
  beforeEach(async () => {
    c = await setup();
  });
  afterEach(() => setSheetFetcher(async () => new Response('', { status: 404 })));

  it('reads an uploaded file into the import box, then imports it', async () => {
    const res = await c.cmd.post('/api/cadets/import/file').set('content-type', 'application/octet-stream').send(gradeSheet);
    expect(res.status).toBe(200);
    expect(res.body.cadets).toBe(3);
    await staffMay(c, { imports: false });
    expect((await c.s1.post('/api/cadets/import/file').set('content-type', 'application/octet-stream').send(gradeSheet)).status).toBe(403);
    expect((await c.cmd.post('/api/cadets/import', { text: res.body.text })).body).toEqual({ imported: 3, updated: 0, skipped: 0, unmatched: 0, unmatchedNames: [] });
  });

  it('downloads a shared Google sheet; one that is not shared says how to share it', async () => {
    let shared = false;
    const asked: string[] = [];
    setSheetFetcher(async (url) => {
      asked.push(url);
      if (!shared || url.includes('/export')) return new Response('<html>sign in</html>', { status: 200, headers: { 'content-type': 'text/html' } });
      return new Response(gradeSheet, { status: 200, headers: { 'content-type': 'application/octet-stream' } });
    });
    const url = 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit?usp=sharing';
    const closed = await c.cmd.post('/api/cadets/import/link', { url });
    expect(closed.status).toBe(400);
    expect(closed.body.error).toContain('כל מי שיש לו את הקישור');
    shared = true;
    const open = await c.cmd.post('/api/cadets/import/link', { url });
    expect(open.body).toMatchObject({ cadets: 3, teams: ['אלון', 'גיורא'] });
    expect(asked.at(-1)).toContain('drive.google.com/uc');
  });

  it('a new list adds cadets and fills missing details without replacing their existing team', async () => {
    const team1 = (await c.cmd.post('/api/teams', { name: 'צוות 1 - אלון' })).body[0].id;
    await c.cmd.post('/api/cadets/import', { text: 'שם פרטי\tשם משפחה\tמספר אישי\tצוות\nיהב\tגור אריה\t9397319\tגיורא\nעמית\tשמש\t\tגיורא' });
    // Existing teams stay; עמית שמש gets his missing personal number.
    const r = await c.cmd.post('/api/cadets/import', { text: 'שם מלא\tמספר אישי\tצוות\nיהב גור אריה\t9397319\tאלון\nעמית שמש\t9198271\tגיורא\nסתיו שגב\t9416936\tאלון' });
    expect(r.body).toEqual({ imported: 1, updated: 1, skipped: 1, unmatched: 0, unmatchedNames: [] });
    const cadets = (await c.cmd.get('/api/cadets')).body as { fullName: string; personalNumber: string; teamId: number }[];
    expect(cadets).toHaveLength(3);
    expect(cadets.find((x) => x.fullName === 'יהב גור אריה')?.teamId).not.toBe(team1);
    expect(cadets.find((x) => x.fullName === 'עמית שמש')).toMatchObject({ personalNumber: '9198271' });
    expect(cadets.find((x) => x.fullName === 'סתיו שגב')).toMatchObject({ teamId: team1 });
    // by number: "צוות 1 - אלון" is 1 (the number in its name), the new one comes after it
    expect((await c.cmd.get('/api/teams')).body.map((t: { name: string; sort: number }) => [t.sort, t.name])).toEqual([
      [1, 'צוות 1 - אלון'],
      [2, 'גיורא'],
    ]);
  });

  it('imports typed rows followed by files with different header orders without losing or misreading any row', async () => {
    const text = 'נועם ידני, 9000001, 0501111111, צוות ידני\n' +
      'שם פרטי\tשם משפחה\tמספר אישי\tטלפון\tצוות\nיעל\tמקובץ\t9000002\t0502222222\tצוות קובץ\n' +
      'צוות,מספר אישי,שם מלא\nצוות נוסף,9000003,איתי מקובץ\n' +
      'שם מלא\tמספר אישי\tטלפון\tצוות\nנועם ידני\t9000001\t0509999999\tצוות קובץ';
    expect((await c.cmd.post('/api/cadets/import', { text })).body).toEqual({ imported: 3, updated: 0, skipped: 1, unmatched: 0, unmatchedNames: [] });
    const cadets = (await c.cmd.get('/api/cadets')).body as { fullName: string; personalNumber: string; phone: string; teamName: string }[];
    expect(cadets).toHaveLength(3);
    expect(cadets.find((x) => x.personalNumber === '9000001')).toMatchObject({ fullName: 'נועם ידני', phone: '0501111111', teamName: 'צוות ידני' });
    expect(cadets.find((x) => x.personalNumber === '9000002')).toMatchObject({ fullName: 'יעל מקובץ', phone: '0502222222', teamName: 'צוות קובץ' });
    expect(cadets.find((x) => x.personalNumber === '9000003')).toMatchObject({ fullName: 'איתי מקובץ', teamName: 'צוות נוסף' });
  });
});

describe('the contact for an emergency (כתובת למקרה אסון)', () => {
  let c: Ctx;
  beforeEach(async () => {
    c = await setup();
  });

  // made-up people: the cadet's details under "פרטי הצוער", the contact under its own group
  const grouped = xlsx({
    רשימה: [
      ['פרטי הצוער', '', '', '', 'כתובת למקרה אסון', '', '', ''],
      ['שם פרטי', 'שם משפחה', 'צוות', 'פלאפון', 'שם', 'קרבה', 'מספר פלאפון', 'כתובת'],
      ['דנה', 'לדוגמה', 'צוות א', '050-0000001', 'רות לדוגמה', 'אמא', '050-0000101', 'הדוגמה 1, עיר לדוגמה'],
      ['יואב', 'בדיקה', 'צוות א', '050-0000002', 'משה בדיקה', 'אבא', '050-0000102', 'הניסיון 2 דירה 3'],
    ],
  });

  it("reads the cadet's group and the contact's group apart - the contact's name is not the cadet's", async () => {
    const r = cadetsFromSpreadsheet(grouped);
    expect(r.cadets).toBe(2);
    expect(r.text.split('\n')[0].split('\t')).toEqual(['שם פרטי', 'שם משפחה', 'מספר אישי', 'טלפון', 'צוות', 'שם איש קשר', 'קרבה', 'טלפון איש קשר', 'כתובת למקרה אסון']);
    expect((await c.cmd.post('/api/cadets/import', { text: r.text })).body).toEqual({ imported: 2, updated: 0, skipped: 0, unmatched: 0, unmatchedNames: [] });
    const cadets = (await c.cmd.get('/api/cadets')).body as Cadet[];
    expect(cadets.find((x) => x.fullName === 'דנה לדוגמה')).toMatchObject({ phone: '050-0000001', teamName: 'צוות א', emergency: { name: 'רות לדוגמה', relation: 'אמא', phone: '050-0000101', address: 'הדוגמה 1, עיר לדוגמה' } });
    expect(cadets.map((x) => x.fullName).sort()).toEqual(['דנה לדוגמה', 'יואב בדיקה'].sort());
  });

  it("a pasted table of contacts goes to the cadets by their phones - the rest are counted, not added", async () => {
    const a = (await c.cmd.post('/api/cadets', { firstName: 'נועה', lastName: 'ניסוי', phone: '0500000003' })).body.cadet.id as number;
    await c.cmd.post('/api/cadets', { firstName: 'עומר', lastName: 'ניסוי', phone: '050-0000004' });
    // as copied from the sheet: the cadet's phone, then the contact - its name just before "קרבה"
    const text = [
      'פלאפון\tשם\tקרבה\tמספר פלאפון\tכתובת',
      '050-0000003\tשרה ניסוי\tאמא\t050-0000103\tהשקד 5, עיר לדוגמה',
      '+972 50-000-0004\tדוד ניסוי\tאבא\t500000104\tהתמר 6',
      '050-0000099\tמישהו\tאח\t050-0000199\tלא ידוע 1',
    ].join('\n');
    expect((await c.cmd.post('/api/cadets/import', { text })).body).toEqual({ imported: 0, updated: 2, skipped: 0, unmatched: 1, unmatchedNames: [] });
    const one = (await c.cmd.get(`/api/cadets/${a}`)).body.cadet as Cadet;
    expect(one.emergency).toEqual({ name: 'שרה ניסוי', relation: 'אמא', phone: '050-0000103', address: 'השקד 5, עיר לדוגמה' });
    expect(((await c.cmd.get('/api/cadets')).body as Cadet[]).length).toBe(2);
    // a phone the sheet kept as a number gets its zero back
    expect(((await c.cmd.get('/api/cadets')).body as Cadet[]).find((x) => x.firstName === 'עומר')!.emergency.phone).toBe('0500000104');
    // the same again changes nothing
    expect((await c.cmd.post('/api/cadets/import', { text })).body).toEqual({ imported: 0, updated: 0, skipped: 2, unmatched: 1, unmatchedNames: [] });
  });

  it('is written in the cadet\'s details, by whoever may edit them', async () => {
    const id = (await c.cmd.post('/api/cadets', { firstName: 'גיל', lastName: 'דוגמה' })).body.cadet.id as number;
    const res = await c.cmd.patch(`/api/cadets/${id}`, { emergency: { name: 'אורנה דוגמה', relation: 'אמא', phone: '050-0000105', address: 'הגפן 7' } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.cadet.emergency).toEqual({ name: 'אורנה דוגמה', relation: 'אמא', phone: '050-0000105', address: 'הגפן 7' });
    // a part changed: the rest stays
    expect((await c.cmd.patch(`/api/cadets/${id}`, { emergency: { address: 'הגפן 8' } })).body.cadet.emergency).toMatchObject({ name: 'אורנה דוגמה', address: 'הגפן 8' });
  });

  // the course's list of contacts, in its own columns (made-up people)
  const HEAD = ['מס"ד', 'שם פרטי צוער', 'שם משפחה צוער', 'פלאפון', 'שם', 'קרבה', 'מספר פלאפון', 'כתובת'];

  it("the course's list of contacts: each row to its cadet by name - even one with a personal number - and no cadet added", async () => {
    expect(resolveColumns(HEAD)).toEqual([null, 'first', 'last', 'phone', 'cName', 'cRelation', 'cPhone', 'cAddress']);
    const a = (await c.cmd.post('/api/cadets', { firstName: 'תמר', lastName: 'בן-ניסוי', personalNumber: '1000001' })).body.cadet.id as number;
    const b = (await c.cmd.post('/api/cadets', { firstName: 'אלון', lastName: 'דוגמאי', personalNumber: '1000002', phone: '050-0000300' })).body.cadet.id as number;
    const text = [
      HEAD.join('\t'),
      // the name as the sheet writes it: "בן ניסוי" for "בן-ניסוי"; the cadet had no phone - now has
      `1\tתמר\tבן ניסוי\t050-0000201\tיעל בן ניסוי\tאמא\t050-0000301\tהזית 3, עיר לדוגמה`,
      // a name the list spells otherwise: found by the cadet's phone
      `2\tאלונה\tדוגמאי\t050-0000300\tגד דוגמאי\tאבא\t050-0000302\tהאלה 9`,
      `3\tפלוני\tאלמוני\t050-0000299\tאלמונית\tאחות\t050-0000399\tלא ידוע 1`,
    ].join('\n');
    const r = await c.cmd.post('/api/cadets/import', { text, contactsOnly: true });
    expect(r.body).toEqual({ imported: 0, updated: 2, skipped: 0, unmatched: 1, unmatchedNames: ['פלוני אלמוני'] });
    const cadets = (await c.cmd.get('/api/cadets')).body as Cadet[];
    expect(cadets).toHaveLength(2);
    expect(cadets.find((x) => x.id === a)).toMatchObject({ phone: '050-0000201', emergency: { name: 'יעל בן ניסוי', relation: 'אמא', phone: '050-0000301', address: 'הזית 3, עיר לדוגמה' } });
    expect(cadets.find((x) => x.id === b)!.emergency).toEqual({ name: 'גד דוגמאי', relation: 'אבא', phone: '050-0000302', address: 'האלה 9' });
    // brought again: nothing new, the same row still unmatched
    expect((await c.cmd.post('/api/cadets/import', { text, contactsOnly: true })).body).toEqual({ imported: 0, updated: 0, skipped: 2, unmatched: 1, unmatchedNames: ['פלוני אלמוני'] });
  });

  it("the same list as a file: read in its columns, then brought to the cadets", async () => {
    await c.cmd.post('/api/cadets', { firstName: 'רוני', lastName: 'בדיקתי', personalNumber: '1000003' });
    const file = xlsx({ גיליון1: [HEAD, [1, 'רוני', 'בדיקתי', '0500000401', 'שירה בדיקתי', 'אמא', '0500000501', 'התאנה 12, עיר לדוגמה']] });
    const read = cadetsFromSpreadsheet(file);
    expect(read.cadets).toBe(1);
    expect((await c.cmd.post('/api/cadets/import', { text: read.text, contactsOnly: true })).body).toMatchObject({ updated: 1, unmatched: 0 });
    const one = ((await c.cmd.get('/api/cadets')).body as Cadet[])[0];
    expect(one.emergency).toEqual({ name: 'שירה בדיקתי', relation: 'אמא', phone: '0500000501', address: 'התאנה 12, עיר לדוגמה' });
    expect(one.phone).toBe('0500000401');
  });
});

describe('the columns of a cadet list', () => {
  it('finds the contact around its relation, and keeps each column once', () => {
    expect(resolveColumns(['פלאפון', 'שם', 'קרבה', 'מספר פלאפון', 'כתובת'])).toEqual(['phone', 'cName', 'cRelation', 'cPhone', 'cAddress']);
    expect(resolveColumns(['שם', 'מ"א', 'טלפון', 'טלפון'])).toEqual(['full', 'pn', 'phone', null]);
    expect(resolveColumns(['שם', 'שם', 'קרבה'], ['פרטי הצוער', 'איש קשר לחירום', ''])).toEqual(['full', 'cName', 'cRelation']);
    // only the cadet's group, when there is one: another group's columns are not read
    expect(resolveColumns(['שם', 'טלפון', 'שם'], ['פרטי הצוער', '', 'פרטי המפקד'])).toEqual(['full', 'phone', null]);
    expect(phoneKey('+972 54-123-4567')).toBe('0541234567');
    expect(phoneKey('541234567')).toBe('0541234567');
    expect(phoneKey('12')).toBe('');
  });
});

describe("the takpatz as the course's document has it", () => {
  it('reads its two tabs: the thirds, the cadet, the goals, the ideas, the weeks to "8-9" - and stops at the catalog under them', () => {
    const doc = xlsx({
      'תקפצ א': [
        ['שליש', 'שליש עדכני', 'שם הצוער', 'יעד אישי 1', 'יעד אישי 2', 'יעד אישי 3', 'רעיונות ומחשבות', 'שבוע 0\nסף', 'שבוע 1\nלבנת היסוד', 'שבוע 2\nהמקצוע הצבאי', 'שבוע 3\nפרט', 'שבוע 4\nשטח', 'שבוע 5\nמנהיגות', 'שבוע 6\nסד"ח', 'שבוע 7\nזהות', 'שבוע 8-9\nמסכמים'],
        ['תחתון', 'אמצעי', 'רוני לדוגמה', 'הקשבה', '', '', 'לתת אתגר', '', '', 'ממ"ש', '', '', '', '', '', 'ממ"ש סיום'],
        ['עליון', '', 'שחר בדיקה', '', '', '', '', '', '', '', '', 'קה"ד', '', '', '', ''],
        [],
        ['', '', '', '', "חציון א'", '', '', '', '', '', "חציון ב'"],
        ['', '', '', '', 'רוחב פלוגתי', '', '', '', '', '', 'רוחב פלוגתי'],
        ['', '', '', '', 'תפקידן רוחב X', 'תפקידן רוחב Y', '', '', '', '', '', '', '', '', 'מקום לדוגמה', 'הערה'],
      ],
      'תכנון התנסויות צוותיות': [["חציון א'", '', '', '', '', '', "חציון ב'"], ['רוחב פלוגתי']],
    });
    const p = parseTakpatz(doc, (label) => (label === 'קה"ד' ? 'broad_team' : 'command_team'));
    expect(p.boards).toEqual(['main']);
    expect(p.cadets).toEqual([
      { name: 'רוני לדוגמה', firstThird: 'lower', third: 'middle', goals: ['הקשבה', '', ''], ideas: 'לתת אתגר' },
      { name: 'שחר בדיקה', firstThird: 'upper', third: null, goals: ['', '', ''], ideas: '' },
    ]);
    expect(p.placements).toEqual([
      { cadet: 'רוני לדוגמה', board: 'main', label: 'ממ"ש', category: 'command_team', weekFrom: 2, weekTo: 2, span: 1 },
      { cadet: 'רוני לדוגמה', board: 'main', label: 'ממ"ש סיום', category: 'command_team', weekFrom: 8, weekTo: 8, span: 1 },
      { cadet: 'שחר בדיקה', board: 'main', label: 'קה"ד', category: 'broad_team', weekFrom: 4, weekTo: 4, span: 1 },
    ]);
    expect(p.tracking).toBeNull();
    expect(p.thirds).toBeNull();
  });
});
