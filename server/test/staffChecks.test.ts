// The staff's checklist for each cadet: a table for each team, a square marked once it happened; the assignment's
// needs its grade - into the cadet's evaluation file, and into the course's grade sheet (an Excel file in Google
// Drive, written as it is). And the team commanders' weekly ממ"ש tasks.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StaffChecksBoard } from '../../shared/types';
import { STAFF_CHECK_ITEMS } from '../../shared/staffChecks';
import { zipStore } from '../../shared/zip';
import { Db, db, migrate } from '../src/db';
import { seal } from '../src/gcalSync';
import { setSheetFetch } from '../src/gradeSheet';
import { generateRecurring } from '../src/recurring';
import { readXlsx } from '../src/sheets';
import { locate, setCellXml, writeGradeXlsx } from '../src/xlsxPatch';
import { setup, staffMay, type Ctx } from './helpers';

/** a grade sheet as the course keeps it: a header, then each team under its commander's name (made-up people) */
function gradeSheet(): Buffer {
  const strings = ['צוות', 'מספר אישי', 'שם פרטי', 'שם משפחה', 'מבחן 1', 'ציון ספרא סייפא', 'ממוצע', 'מפקד א', 'רועי', 'אלון', 'שירה', 'גל'];
  const s = (t: string) => `<c t="s"><v>${strings.indexOf(t)}</v></c>`;
  const sheet = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
<row r="1" spans="1:7"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c><c r="E1" t="s"><v>4</v></c><c r="F1" t="s"><v>5</v></c><c r="G1" t="s"><v>6</v></c></row>
<row r="2"><c r="A2" t="s"><v>7</v></c></row>
<row r="3" spans="1:7"><c r="A3"><v>1</v></c><c r="B3"><v>1234567</v></c><c r="C3" t="s"><v>8</v></c><c r="D3" t="s"><v>9</v></c><c r="E3" s="2"><v>90</v></c><c r="F3" s="2"/><c r="G3"><f>AVERAGE(E3:F3)</f><v>90</v></c></row>
<row r="4" spans="1:5"><c r="A4"><v>2</v></c><c r="B4"><v>7654321</v></c><c r="C4" t="s"><v>10</v></c><c r="D4" t="s"><v>11</v></c><c r="E4"><v>80</v></c></row>
</sheetData></worksheet>`.replace(/\n/g, '');
  void s;
  const shared = `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${strings.map((t) => `<si><t>${t}</t></si>`).join('')}</sst>`;
  return Buffer.from(
    zipStore([
      { name: '[Content_Types].xml', data: '<Types/>' },
      { name: 'xl/workbook.xml', data: '<workbook xmlns:r="r"><sheets><sheet name="ציונים" sheetId="1" r:id="rId1"/></sheets><calcPr calcId="1"/></workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', data: '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>' },
      { name: 'xl/worksheets/sheet1.xml', data: sheet },
      { name: 'xl/sharedStrings.xml', data: shared },
      { name: 'xl/media/logo.png', data: new Uint8Array([137, 80, 78, 71, 1, 2, 3]) },
    ]),
  );
}

describe('a grade into the grade sheet, the file kept as it is', () => {
  it('finds the row by personal number (or name) and the column by its header; one cell changes', () => {
    const out = writeGradeXlsx(gradeSheet(), { pn: '1234567', first: 'רועי', last: 'אלון' }, 'ציון ספרא סייפא', 87);
    if ('error' in out) throw new Error(out.error);
    expect(out.cell).toBe('F3');
    const [sheet] = readXlsx(out.file);
    expect(sheet.rows[2]).toEqual(['1', '1234567', 'רועי', 'אלון', '90', '87', '90']);
    expect(sheet.rows[3].slice(0, 5)).toEqual(['2', '7654321', 'שירה', 'גל', '80']);
    // by name, a cell that was not there - in its place in the row
    const byName = writeGradeXlsx(out.file, { pn: '', first: 'שירה', last: 'גל' }, 'ספרא סייפא', 92.5);
    if ('error' in byName) throw new Error(byName.error);
    expect(byName.cell).toBe('F4');
    expect(readXlsx(byName.file)[0].rows[3]).toEqual(['2', '7654321', 'שירה', 'גל', '80', '92.5']);
    // the cell's look stays; the other files of the workbook too
    expect(setCellXml('<sheetData><row r="3"><c r="F3" s="2"/></row></sheetData>', 3, 5, 87)).toBe('<sheetData><row r="3"><c r="F3" s="2"><v>87</v></c></row></sheetData>');
    expect(byName.file.includes(Buffer.from('logo.png'))).toBe(true);
  });

  it('says why, when it cannot', () => {
    expect(writeGradeXlsx(gradeSheet(), { pn: '1111111', first: 'אין', last: 'כזה' }, 'ציון ספרא סייפא', 80)).toEqual({ error: 'הצוער לא נמצא בגליון (לפי מספר אישי או שם)' });
    expect(writeGradeXlsx(gradeSheet(), { pn: '1234567', first: '', last: '' }, 'ציון אחר לגמרי', 80)).toEqual({ error: 'לא נמצאה בגליון עמודה "ציון אחר לגמרי"' });
    expect(setCellXml('<row r="3"><c r="G3"><f>SUM(A1)</f></c></row>', 3, 6, 1)).toEqual({ error: 'בתא של הציון בגליון יש נוסחה - לא נכתב' });
    expect(writeGradeXlsx(Buffer.from('not a zip'), { pn: '1', first: '', last: '' }, 'x', 1)).toEqual({ error: 'קובץ הגליון אינו קובץ אקסל תקין' });
    // a Google Sheets file's values: the same search
    expect(locate([{ row: 1, cells: ['מספר אישי', 'ציון ספרא סייפא'] }, { row: 2, cells: ['555', ''] }], { pn: '555', first: '', last: '' }, 'ציון ספרא סייפא')).toEqual({ row: 2, col: 1 });
  });
});

describe("the staff's checklist", () => {
  let c: Ctx;
  let cadet: number;
  beforeEach(async () => {
    c = await setup();
    const team = (await c.cmd.post('/api/teams', { name: 'צוות 1', commanderId: c.ids.s1 })).body[0].id;
    cadet = (await c.cmd.post('/api/cadets', { firstName: 'רועי', lastName: 'אלון', personalNumber: '1234567', teamId: team })).body.cadet.id;
  });
  afterEach(() => {
    setSheetFetch(null);
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const board = async () => (await c.s1.get('/api/staff-checks')).body as StaffChecksBoard;

  async function nativeSheet() {
    vi.stubEnv('GOOGLE_CLIENT_ID', 'native-test-client');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'native-test-secret');
    const network = vi.fn(async () => { throw new Error('Unexpected real network request in native Sheets test'); });
    vi.stubGlobal('fetch', network);
    const fileId = 'NATIVE_SHEET_TEST_0123456789012345';
    const title = "ציוני צוות א'";
    const quotedTitle = "'ציוני צוות א'''";
    const connected = await c.cmd.put('/api/grade-sheet', { url: `https://docs.google.com/spreadsheets/d/${fileId}/edit` });
    expect(connected.status).toBe(200);
    db().run("UPDATE grade_sheet SET refresh_token = ?, email = 'native-editor@example.test' WHERE id = 1", seal('native-refresh-token'));
    const rows: (string | number | null)[][] = [
      ['צוות', 'מספר אישי', 'שם פרטי', 'שם משפחה', 'מבחן 1', 'ציון ספרא סייפא', 'ממוצע'],
      ['מפקד א'],
      [1, 7654321, 'רועי', 'אלון', 70, null, '=AVERAGE(E3:F3)'],
      [1, 1234567, 'רועי', 'אלון', 90, null, '=AVERAGE(E4:F4)'],
    ];
    const calls: { url: URL; method: string; headers: Headers; body: RequestInit['body'] }[] = [];
    const provider = { canEdit: true, writeStatus: 200 };
    setSheetFetch(async (raw, init) => {
      const url = new URL(raw), method = init?.method ?? 'GET';
      calls.push({ url, method, headers: new Headers(init?.headers), body: init?.body });
      if (url.origin === 'https://oauth2.googleapis.com' && url.pathname === '/token' && method === 'POST') {
        return Response.json({ access_token: 'native-access-token', expires_in: 3600 });
      }
      if (url.origin === 'https://www.googleapis.com' && url.pathname === `/drive/v3/files/${fileId}` && method === 'GET') {
        return Response.json({ id: fileId, name: 'גליון ציונים לבדיקה', mimeType: 'application/vnd.google-apps.spreadsheet', capabilities: { canEdit: provider.canEdit } });
      }
      if (url.origin === 'https://sheets.googleapis.com' && url.pathname === `/v4/spreadsheets/${fileId}` && method === 'GET') {
        return Response.json({ sheets: [{ properties: { title: 'הערות' } }, { properties: { title } }] });
      }
      if (url.origin === 'https://sheets.googleapis.com' && url.pathname === `/v4/spreadsheets/${fileId}/values:batchUpdate` && method === 'POST') {
        const body = JSON.parse(String(init?.body)) as { data: { range: string; values: number[][] }[] };
        for (const d of body.data) {
          const m = /!([A-Z]+)(\d+)$/.exec(d.range)!;
          rows[Number(m[2]) - 1][m[1].charCodeAt(0) - 65] = d.values[0][0];
        }
        return Response.json({ totalUpdatedCells: body.data.length });
      }
      const prefix = `/v4/spreadsheets/${fileId}/values/`;
      if (url.origin === 'https://sheets.googleapis.com' && url.pathname.startsWith(prefix)) {
        const range = decodeURIComponent(url.pathname.slice(prefix.length));
        if (method === 'GET' && range === "'הערות'!A1:AZ3000") return Response.json({ values: [['הערות כלליות']] });
        if (method === 'GET' && range === `${quotedTitle}!A1:AZ3000`) return Response.json({ values: rows });
        if (method === 'PUT' && range === `${quotedTitle}!F4`) {
          if (provider.writeStatus !== 200) return Response.json({ error: { code: provider.writeStatus, message: 'synthetic provider denial' } }, { status: provider.writeStatus });
          const body = JSON.parse(String(init?.body)) as { values: number[][] };
          rows[3][5] = body.values[0][0];
          return Response.json({ spreadsheetId: fileId, updatedRange: range, updatedRows: 1, updatedColumns: 1, updatedCells: 1 });
        }
      }
      return new Response('Unexpected mocked endpoint', { status: 404 });
    });
    return { fileId, title, quotedTitle, rows, calls, provider, network };
  }

  it("a square marked once it happened - by the team's commander; the assignment's needs its grade, which goes into the evaluation file", async () => {
    const b = await board();
    expect(b.teams[0]).toMatchObject({ name: 'צוות 1', mine: true, canMark: true, cadets: [{ id: cadet, name: 'רועי אלון', marks: {} }] });
    expect(b.sheet).toMatchObject({ connected: false, canManage: false });

    expect((await c.s1.put(`/api/staff-checks/${cadet}/opening_talk`, { done: true })).status).toBe(200);
    expect((await c.s1.put(`/api/staff-checks/${cadet}/nope`, { done: true })).status).toBe(404);
    expect((await c.s1.put(`/api/staff-checks/${cadet}/sifra_assignment`, { done: true })).body.error).toContain('צריך לרשום את הציון');
    expect((await c.s1.put(`/api/staff-checks/${cadet}/sifra_assignment`, { done: true, grade: 120 })).status).toBe(400);
    const r = await c.s1.put(`/api/staff-checks/${cadet}/sifra_assignment`, { done: true, grade: 88 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.mark).toMatchObject({ grade: 88, sheet: 'off', byName: 'מפק"צ 1' });
    const marks = (await board()).teams[0].cadets[0].marks;
    expect(Object.keys(marks).sort()).toEqual(['opening_talk', 'sifra_assignment']);
    // one of the course's grades in the cadet's evaluation file
    expect(db().get<{ value: number }>("SELECT v.value FROM grade_values v JOIN grade_items i ON i.id = v.item_id WHERE i.name = 'ציון ספרא סייפא' AND v.cadet_id = ?", cadet)?.value).toBe(88);

    // "תפיסת פיקוד בוסרית" is a plain square; "למה דווקא ישראל" needs its grade, just before ספרא וסייפא
    const keys = STAFF_CHECK_ITEMS.map((i) => i.key);
    expect(keys.slice(keys.indexOf('command_concept'), keys.indexOf('sifra_assignment') + 1)).toEqual(['command_concept', 'why_israel', 'sifra_assignment']);
    expect((await c.s1.put(`/api/staff-checks/${cadet}/command_concept`, { done: true })).status).toBe(200);
    expect((await c.s1.put(`/api/staff-checks/${cadet}/why_israel`, { done: true })).body.error).toContain('צריך לרשום את הציון');
    expect((await c.s1.put(`/api/staff-checks/${cadet}/why_israel`, { done: true, grade: 95 })).status).toBe(200);
    expect(db().get<{ value: number }>("SELECT v.value FROM grade_values v JOIN grade_items i ON i.id = v.item_id WHERE i.name = 'ציון למה דווקא ישראל' AND v.cadet_id = ?", cadet)?.value).toBe(95);
    expect((await c.s1.put(`/api/staff-checks/${cadet}/command_concept`, { done: false })).status).toBe(200);
    expect((await c.s1.put(`/api/staff-checks/${cadet}/why_israel`, { done: false })).status).toBe(200);

    // cleared
    expect((await c.s1.put(`/api/staff-checks/${cadet}/opening_talk`, { done: false })).body.mark).toBeNull();
    expect(Object.keys((await board()).teams[0].cadets[0].marks)).toEqual(['sifra_assignment']);

    // another staff member, when the commander did not open every team's cadets to the staff: not theirs to mark
    await staffMay(c, { cadets: false });
    expect((await c.s2.get('/api/staff-checks')).body.teams[0]).toMatchObject({ canMark: false, mine: false });
    expect((await c.s2.put(`/api/staff-checks/${cadet}/opening_talk`, { done: true })).status).toBe(403);
    expect((await c.s1.put(`/api/staff-checks/${cadet}/opening_talk`, { done: true })).status).toBe(200);
  });

  it('with the grade sheet connected: the grade is written into the Excel file in Drive', async () => {
    process.env.GOOGLE_CLIENT_ID ||= 'test-client';
    process.env.GOOGLE_CLIENT_SECRET ||= 'test-secret';
    const fileId = 'FILE_ID_FOR_THE_TEST_0123456789';
    expect((await c.cmd.put('/api/grade-sheet', { url: `https://docs.google.com/spreadsheets/d/${fileId}/edit` })).body).toMatchObject({ url: expect.stringContaining(fileId), connected: false, canManage: true });
    db().run("UPDATE grade_sheet SET refresh_token = ?, email = 'editor@example.com' WHERE id = 1", seal('refresh-token'));
    let uploaded: Buffer | null = null;
    setSheetFetch(async (url, init) => {
      if (url.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'access', expires_in: 3600 });
      if (url.includes(`/files/${fileId}?fields=`)) return Response.json({ id: fileId, name: 'גליון ציונים', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', capabilities: { canEdit: true } });
      if (url.includes(`/files/${fileId}?alt=media`)) return new Response(new Uint8Array(gradeSheet()));
      if (url.includes(`/upload/drive/v3/files/${fileId}`) && init?.method === 'PATCH') {
        uploaded = Buffer.from(init.body as Uint8Array);
        return Response.json({ id: fileId });
      }
      return new Response('not found', { status: 404 });
    });
    const r = await c.s1.put(`/api/staff-checks/${cadet}/sifra_assignment`, { done: true, grade: 91 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.mark).toMatchObject({ grade: 91, sheet: 'written', sheetNote: 'ציונים F3' });
    expect(readXlsx(uploaded!)[0].rows[2][5]).toBe('91');

    // Google says no: the grade is kept, why it did not reach the sheet is told, and it is tried again
    setSheetFetch(async (url) => (url.startsWith('https://oauth2.googleapis.com/token') ? Response.json({ access_token: 'access2', expires_in: 3600 }) : new Response('', { status: 403 })));
    const denied = await c.s1.put(`/api/staff-checks/${cadet}/sifra_assignment`, { done: true, grade: 93 });
    expect(denied.body.mark).toMatchObject({ grade: 93, sheet: 'error', sheetNote: 'לחשבון המחובר אין הרשאה לערוך את הגליון' });
    expect((await c.cmd.post('/api/staff-checks/sheet/retry')).body).toEqual({ written: 0, failed: 1 });
  });

  it('writes one numeric grade through native Google Sheets PUT, mapping the personal number and quoted Hebrew tab correctly', async () => {
    const sheet = await nativeSheet();
    const before = structuredClone(sheet.rows);
    const result = await c.s1.put(`/api/staff-checks/${cadet}/sifra_assignment`, { done: true, grade: 92.5 });
    expect(result.status).toBe(200);
    expect(result.body.mark).toMatchObject({ grade: 92.5, sheet: 'written', sheetNote: `${sheet.title} F4` });
    const writes = sheet.calls.filter(call => call.method === 'PUT');
    expect(writes).toHaveLength(1);
    expect(writes[0].url.origin).toBe('https://sheets.googleapis.com');
    expect(decodeURIComponent(writes[0].url.pathname)).toBe(`/v4/spreadsheets/${sheet.fileId}/values/${sheet.quotedTitle}!F4`);
    expect(writes[0].url.searchParams.get('valueInputOption')).toBe('USER_ENTERED');
    expect(writes[0].headers.get('content-type')).toBe('application/json');
    expect(writes[0].headers.get('authorization')).toBe('Bearer native-access-token');
    expect(JSON.parse(String(writes[0].body))).toEqual({ values: [[92.5]] });
    before[3][5] = 92.5;
    expect(sheet.rows).toEqual(before); // the same-name cadet and both adjacent formulas stay unchanged
    expect(sheet.calls.some(call => call.method === 'PATCH' || call.url.searchParams.has('alt'))).toBe(false);
    const tokens = sheet.calls.filter(call => call.url.origin === 'https://oauth2.googleapis.com');
    expect(tokens).toHaveLength(1);
    expect(new URLSearchParams(String(tokens[0].body)).get('grant_type')).toBe('refresh_token');
    expect(new URLSearchParams(String(tokens[0].body)).get('refresh_token')).toBe('native-refresh-token');
    expect(db().get<{ value: number }>("SELECT v.value FROM grade_values v JOIN grade_items i ON i.id = v.item_id WHERE i.name = 'ציון ספרא סייפא' AND v.cadet_id = ?", cadet)?.value).toBe(92.5);
    expect(sheet.network).not.toHaveBeenCalled();
  });

  it.each([
    { status: 403, note: 'לחשבון המחובר אין הרשאה לערוך את הגליון' },
    { status: 429, note: 'Google לא אפשר לכתוב כרגע (429) - אפשר לנסות שוב' },
  ])('keeps the grade on native Sheets HTTP $status, enforces retry permissions, and retries once when the provider recovers', async ({ status, note }) => {
    const sheet = await nativeSheet();
    sheet.provider.writeStatus = status;
    const result = await c.s1.put(`/api/staff-checks/${cadet}/sifra_assignment`, { done: true, grade: 93 });
    expect(result.status).toBe(200);
    expect(result.body.mark).toMatchObject({ grade: 93, sheet: 'error', sheetNote: note, byName: 'מפק"צ 1' });
    expect(sheet.calls.filter(call => call.method === 'PUT')).toHaveLength(1);
    expect(sheet.rows[3][5]).toBeNull();
    expect(db().get<{ value: number }>("SELECT v.value FROM grade_values v JOIN grade_items i ON i.id = v.item_id WHERE i.name = 'ציון ספרא סייפא' AND v.cadet_id = ?", cadet)?.value).toBe(93);
    await staffMay(c, { cadets: false });
    const callsBeforeDeniedRetry = sheet.calls.length;
    expect((await c.s2.post(`/api/staff-checks/${cadet}/sifra_assignment/sheet`)).status).toBe(403);
    expect((await c.s1.post('/api/staff-checks/sheet/retry')).status).toBe(403);
    expect(sheet.calls).toHaveLength(callsBeforeDeniedRetry);
    sheet.provider.writeStatus = 200;
    const retried = await c.cmd.post('/api/staff-checks/sheet/retry');
    expect(retried.status).toBe(200);
    expect(retried.body).toEqual({ written: 1, failed: 0 });
    expect(sheet.calls.filter(call => call.method === 'PUT')).toHaveLength(2);
    expect(sheet.rows[3][5]).toBe(93);
    expect((await board()).teams[0].cadets[0].marks.sifra_assignment).toMatchObject({ grade: 93, sheet: 'written', sheetNote: `${sheet.title} F4`, byName: 'מפק"צ 1' });
    const callsAfterSuccess = sheet.calls.length;
    expect((await c.cmd.post('/api/staff-checks/sheet/retry')).body).toEqual({ written: 0, failed: 0 });
    expect(sheet.calls).toHaveLength(callsAfterSuccess);
    expect(sheet.network).not.toHaveBeenCalled();
  });

  it('does not call the native Sheets API when Drive metadata denies edit permission', async () => {
    const sheet = await nativeSheet();
    sheet.provider.canEdit = false;
    const result = await c.s1.put(`/api/staff-checks/${cadet}/sifra_assignment`, { done: true, grade: 89 });
    expect(result.status).toBe(200);
    expect(result.body.mark).toMatchObject({ grade: 89, sheet: 'error', sheetNote: 'לחשבון native-editor@example.test אין הרשאת עריכה לגליון' });
    expect(sheet.calls.some(call => call.url.origin === 'https://sheets.googleapis.com')).toBe(false);
    expect(sheet.network).not.toHaveBeenCalled();
  });

  it('a grade typed in the evaluation file goes into the grade sheet as well, under its column; one it has no column for is left out', async () => {
    const sheet = await nativeSheet();
    const item = (name: string) => db().run("INSERT INTO grade_items(name, created_at) VALUES (?, '2026-01-01')", name).id;
    const sifra = item('ציון ספרא סייפא');
    const missing = item('ציון שאין בגליון');
    const changes = { [`grade:${sifra}`]: 91, [`grade:${missing}`]: 70 };
    expect((await c.cmd.patch(`/api/evaluations/${cadet}`, { changes })).status).toBe(200);
    expect(sheet.rows[3][5]).toBe(91);
    expect(sheet.rows[2][5]).toBeNull();
  });

  it('a square keeps what was written in its form, shown in the evaluation file; the company talk after the opening one', async () => {
    expect(STAFF_CHECK_ITEMS.map((i) => i.key).slice(0, 2)).toEqual(['opening_talk', 'company_talk']);
    const data = { person: 'מרעננה, אוהב ריצה', motive: 'פיקוד ביחידה טכנולוגית', bogus: 'לא נשמר', next: '  ' };
    const r = await c.cmd.put(`/api/staff-checks/${cadet}/company_talk`, { done: true, data });
    expect(r.status).toBe(200);
    expect(r.body.mark.data).toEqual({ person: 'מרעננה, אוהב ריצה', motive: 'פיקוד ביחידה טכנולוגית' });
    // tapped again without a form: what was written stays
    expect((await c.cmd.put(`/api/staff-checks/${cadet}/company_talk`, { done: true })).body.mark.data.motive).toBe('פיקוד ביחידה טכנולוגית');
    const file = (await c.cmd.get(`/api/evaluations/${cadet}`)).body;
    expect(file.staffChecks).toEqual([expect.objectContaining({ key: 'company_talk', label: 'שיחה אישית - מ"פ', data: { person: 'מרעננה, אוהב ריצה', motive: 'פיקוד ביחידה טכנולוגית' } })]);
    // the mid feedback written marks its square
    const point = (title: string, axis = 'המקצוע הצבאי - להוביל') => ({ title, axis, text: '' });
    const fb = { general: 'טוב', keep: [point('תשדורת סמכותית'), point('מיקום המפקד')], improve: [point('ניהול זמנים', 'המקצוע הצבאי - לבצע'), point('מיקוד במסרים')], score: 80 };
    expect((await c.cmd.put(`/api/cadets/${cadet}/feedbacks/mid`, fb)).status).toBe(200);
    const board = (await c.cmd.get('/api/staff-checks')).body as StaffChecksBoard;
    expect(board.teams.flatMap((t) => t.cadets).find((x) => x.id === cadet)!.marks.mid_feedback_written).toBeTruthy();
    // too long a field
    expect((await c.cmd.put(`/api/staff-checks/${cadet}/opening_talk`, { done: true, data: { summary: 'א'.repeat(4001) } })).status).toBe(400);
  });

  it('the whole talk pasted is split by its topics; the details it tells go into the file, only where still empty', async () => {
    const talk = `# **שיחת היכרות אישית – צוער רועי אלון**

פתיחה

| פרטי זיהוי | נתונים |
| שם הצוער | רועי אלון |

# **1. האדם שמחוץ למדים**

  - **מגורים ומשפחה:** רועי 21, מרעננה. הבכור במשפחה.
  - **תחביבים ותחומי עניין:** אוהב ספורט – בעיקר ריצה.

# **2. הדרך לקצונה**

  - **תפקיד נוכחי/קודם:** מפתח ב-7160 במערך ברק, צבר ניסיון משמעותי.
  - **מניע אישי לקצונה:** שאיפה לשירות משמעותי.

# **3. חוזקה ואתגר**

  - **חוזקה:** לקיחת אחריות.
  - **אתגר:** ניהול משימות לאורך זמן.

# **4. מה חשוב שאדע כמפקד**

  - הגיע כדי להשתתף באופן מלא.

# **סיכום**

  - רועי מתאר רצון מתמשך לשירות משמעותי.

# **רישום קצר מיד בסיום**

  - **פרט אישי לזכור:** ריצה (חמש אצבעות) וקריאת ביוגרפיות.
  - **המניע לקצונה:** הרחבת התרומה.
  - **חוזקה מרכזית:** לקיחת אחריות ונכונות לקבל משימות.
  - **אתגר / נושא למעקב:** תכנון ארוך טווח.
  - **פעולת המשך, אם נדרשת:** א.מ.ל.
`;
    const r = await c.cmd.post(`/api/staff-checks/${cadet}/company_talk/split`, { text: talk });
    expect(r.status).toBe(200);
    expect(r.body.data.person).toContain('מרעננה');
    expect(r.body.data.path).toContain('מערך ברק');
    expect(r.body.data.remember).toContain('ריצה');
    expect(r.body.data.next).toContain('א.מ.ל');
    expect(r.body.details).toMatchObject({ city: 'רעננה', unit: 'ברק' });
    expect((await c.cmd.post(`/api/staff-checks/${cadet}/company_talk/split`, { text: 'סתם מלל בלי נושאים' })).status).toBe(400);
    // saved with the details: into the file where empty
    const saved = await c.cmd.put(`/api/staff-checks/${cadet}/company_talk`, { done: true, data: r.body.data, details: { city: 'רעננה', unit: 'ברק' } });
    expect(saved.status).toBe(200);
    expect(saved.body.filled).toEqual(['עיר מגורים', 'מערך']);
    let file = (await c.cmd.get(`/api/evaluations/${cadet}`)).body;
    expect(file.details).toMatchObject({ city: 'רעננה', unit: 'ברק' });
    // what is already written is not overwritten
    const again = await c.cmd.put(`/api/staff-checks/${cadet}/company_talk`, { done: true, details: { city: 'חיפה', militaryPath: 'מפתח' } });
    expect(again.body.filled).toEqual(['מסלול צבאי']);
    file = (await c.cmd.get(`/api/evaluations/${cadet}`)).body;
    expect(file.details.city).toBe('רעננה');
    expect(file.militaryPath).toBe('מפתח');
  });
});

describe("the team commanders' weekly ממ\"ש tasks", () => {
  it('a course with a staff gets them once; each team commander a task of their own, on Tuesday and on Thursday', async () => {
    const c = await setup();
    // the course's database as it was before them, its staff in it: brought up to date
    const old = new Db(':memory:');
    migrate(old, 63);
    old.run("INSERT INTO users(username, password_hash, display_name, role, created_at) VALUES ('x', 'x', 'מפקד', 'commander', '2026-01-01')");
    migrate(old);
    expect(old.all<{ title: string; weekdays: string; assignee: string }>('SELECT title, weekdays, assignee FROM recurring_rules ORDER BY id')).toEqual([
      { title: 'הורדת התנסות ממ״ש', weekdays: '[2]', assignee: 'team_commanders' },
      { title: 'לעשות אישור תכניות ממ״ש', weekdays: '[4]', assignee: 'team_commanders' },
    ]);
    old.close();

    await c.cmd.post('/api/teams', { name: 'צוות 1', commanderId: c.ids.s1 });
    await c.cmd.post('/api/teams', { name: 'צוות 2', commanderId: c.ids.s2 });
    const rule = await c.cmd.post('/api/recurring', { title: 'הורדת התנסות ממ״ש', frequency: 'weekly', weekdays: [2], time: '18:00', assignee: 'team_commanders' });
    expect(rule.status, JSON.stringify(rule.body)).toBe(200);
    expect(rule.body.assigneeLabel ?? (await c.cmd.get('/api/recurring')).body[0].assigneeLabel).toBe('המפק״צים');
    // Tuesday 6.10.2026
    expect(generateRecurring('2026-10-06')).toBe(2);
    const owners = db().all<{ owner_id: number }>("SELECT owner_id FROM tasks WHERE title = 'הורדת התנסות ממ״ש' ORDER BY owner_id").map((t) => t.owner_id);
    expect(owners).toEqual([c.ids.s1, c.ids.s2].sort((a, b) => a - b));
    expect(generateRecurring('2026-10-07')).toBe(0);
  });
});
