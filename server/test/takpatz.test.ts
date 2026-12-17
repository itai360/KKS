// The takpatz (תקפ"צ): a team commander keeps their own team's only - reading, changing, exporting and
// saving to Drive, whatever the address - and the course commander every team's; the plans, the
// tracking, the thirds and the spreadsheet. The names here are made up.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BOARD_SHEET_NAMES } from '../../shared/takpatz';
import { db, Db, migrate } from '../src/db';
import { setDriveFetch } from '../src/googleDrive';
import { setSheetFetcher } from '../src/sheets';
import { parseTakpatz, resetTakpatzSync } from '../src/takpatzSync';
import { login, setup, staffMay, type Agent, type Ctx } from './helpers';

let c: Ctx;
let team1 = 0;
let team2 = 0;
const ids: Record<string, number> = {};

beforeEach(async () => {
  c = await setup();
  team1 = (await c.cmd.post('/api/teams', { name: 'צוות אלון', commanderId: c.ids.s1 })).body[0].id;
  team2 = (await c.cmd.post('/api/teams', { name: 'צוות ברוש', commanderId: c.ids.s2 })).body.find((t: { name: string }) => t.name === 'צוות ברוש').id;
  const add = async (first: string, last: string, team: number) => {
    ids[first] = (await c.cmd.post('/api/cadets', { firstName: first, lastName: last, personalNumber: '', teamId: team })).body.cadet.id;
  };
  for (const [f, l] of [['אביב', 'שקד'], ['גלעד', 'רימון'], ['דורית', 'אלה']]) await add(f, l, team1);
  for (const [f, l] of [['הדר', 'תמר'], ['ורד', 'זית']]) await add(f, l, team2);
});

afterEach(() => {
  setDriveFetch(null);
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
});

const place = (agent: Agent, body: Record<string, unknown>) => agent.post('/api/takpatz/placements', { board: 'main', category: 'command_team', label: 'ממ"ש שטח', weekFrom: 1, weekTo: 1, ...body });

describe('who keeps which takpatz', () => {
  it('a team commander their own team, the commander every team, anyone else none', async () => {
    expect((await c.s1.get('/api/takpatz')).body).toMatchObject({ scope: 'team', teams: [{ id: team1, name: 'צוות אלון' }] });
    expect((await c.s1.get('/api/takpatz')).body.teams).toHaveLength(1);
    expect((await c.s3.get('/api/takpatz')).body).toEqual({ scope: 'none', teams: [] });
    expect((await c.cmd.get('/api/takpatz')).body.teams.map((t: { id: number }) => t.id).sort()).toEqual([team1, team2].sort());
    const view = (await c.s1.get(`/api/takpatz/teams/${team1}`)).body;
    expect(view.cadets.map((x: { name: string }) => x.name)).toEqual(['אביב שקד', 'גלעד רימון', 'דורית אלה']);
    expect(view.canManageCatalog).toBe(false);
    expect((await c.cmd.get(`/api/takpatz/teams/${team1}`)).body.canManageCatalog).toBe(true);
  });

  it("another team's takpatz stays closed by every address - also when the commander opened the files of every team", async () => {
    const theirs = (await place(c.s2, { cadetId: ids['הדר'] })).body.id;
    for (const agent of [c.s1, c.s3]) {
      expect((await agent.get(`/api/takpatz/teams/${team2}`)).status).toBe(403);
      expect((await agent.patch(`/api/takpatz/cadets/${ids['הדר']}`, { notes: 'x' })).status).toBe(403);
      expect((await place(agent, { cadetId: ids['הדר'], weekFrom: 3, weekTo: 3 })).status).toBe(403);
      expect((await agent.patch(`/api/takpatz/placements/${theirs}`, { label: 'x' })).status).toBe(403);
      expect((await agent.del(`/api/takpatz/placements/${theirs}`)).status).toBe(403);
      expect((await agent.post(`/api/takpatz/placements/${theirs}/copy`, { to: 'alt' })).status).toBe(403);
      expect((await agent.put('/api/takpatz/stages', { placementId: theirs, stage: 'exec', status: 'done' })).status).toBe(403);
      expect((await agent.post('/api/takpatz/tracking', { cadetId: ids['הדר'], label: 'x' })).status).toBe(403);
      expect((await agent.post(`/api/takpatz/teams/${team2}/copy-board`, { from: 'main', to: 'alt' })).status).toBe(403);
      expect((await agent.get(`/api/takpatz/teams/${team2}/export`)).status).toBe(403);
      expect((await agent.post(`/api/takpatz/teams/${team2}/drive`)).status).toBe(403);
    }
    await staffMay(c, { cadetFiles: true });
    expect((await c.s1.get(`/api/takpatz/teams/${team2}`)).status).toBe(403);
    expect((await c.s1.get('/api/takpatz')).body.teams).toHaveLength(1);
    // nothing of theirs changed; the commander keeps it
    expect(db().get<{ label: string }>('SELECT label FROM takpatz_placements WHERE id = ?', theirs)!.label).toBe('ממ"ש שטח');
    expect((await c.cmd.patch(`/api/takpatz/placements/${theirs}`, { label: 'ממ"ש היסוד' })).status).toBe(200);
  });

  it('a cadet moved to another team takes their takpatz along - and out of the old commander’s reach', async () => {
    await c.s1.patch(`/api/takpatz/cadets/${ids['אביב']}`, { goals: ['קבלת החלטות', '', ''] });
    await c.cmd.patch(`/api/cadets/${ids['אביב']}`, { teamId: team2 });
    expect((await c.s1.patch(`/api/takpatz/cadets/${ids['אביב']}`, { notes: 'x' })).status).toBe(403);
    const view = (await c.s2.get(`/api/takpatz/teams/${team2}`)).body;
    expect(view.cadets.find((x: { id: number }) => x.id === ids['אביב']).goals[0]).toBe('קבלת החלטות');
  });

  it('the catalog is the commander’s', async () => {
    expect((await c.s1.post('/api/takpatz/catalog', { half: 1, kind: 'command_team', name: 'ממ"ש חדש' })).status).toBe(403);
    const list = (await c.cmd.post('/api/takpatz/catalog', { half: 1, kind: 'command_team', name: 'ממ"ש חדש' })).body;
    expect(list.some((x: { name: string }) => x.name === 'ממ"ש חדש')).toBe(true);
  });
});

describe("a cadet's own details", () => {
  it('goals, notes and ideas are kept and read back; the third and rank with when and by whom', async () => {
    const saved = (await c.s1.patch(`/api/takpatz/cadets/${ids['גלעד']}`, { goals: ['ביטחון עצמי', 'העברת מסרים', ''], notes: 'רוחב ב?', ideas: 'מ"כ ניווטים', third: 'upper', rank: 2 })).body;
    expect(saved).toMatchObject({ goals: ['ביטחון עצמי', 'העברת מסרים', ''], notes: 'רוחב ב?', third: 'upper', rank: 2, thirdUpdatedByName: 'מפק"צ 1' });
    const again = (await (await login(c.app, 's1')).get(`/api/takpatz/teams/${team1}`)).body.cadets.find((x: { id: number }) => x.id === ids['גלעד']);
    expect(again).toMatchObject({ goals: ['ביטחון עצמי', 'העברת מסרים', ''], ideas: 'מ"כ ניווטים', rank: 2 });
    // a partial change leaves the rest
    await c.s1.patch(`/api/takpatz/cadets/${ids['גלעד']}`, { notes: '' });
    expect((await c.s1.get(`/api/takpatz/teams/${team1}`)).body.cadets.find((x: { id: number }) => x.id === ids['גלעד']).goals[1]).toBe('העברת מסרים');
  });

  it('a rank already given asks first, and is given once confirmed', async () => {
    await c.s1.patch(`/api/takpatz/cadets/${ids['אביב']}`, { rank: 1 });
    const r = await c.s1.patch(`/api/takpatz/cadets/${ids['גלעד']}`, { rank: 1 });
    expect(r.status).toBe(409);
    expect(r.body.error).toContain('אביב שקד');
    expect((await c.s1.patch(`/api/takpatz/cadets/${ids['גלעד']}`, { rank: 1, allowDuplicateRank: true })).status).toBe(200);
  });
});

describe('the plans', () => {
  it('an experience over several weeks, changed and removed; two in one week are allowed (weighed), beside the weeks they wait', async () => {
    const p = (await place(c.s1, { cadetId: ids['אביב'], category: 'broad_team', label: 'קה"ד צוותי', weekFrom: 1, weekTo: 4 })).body;
    expect(p).toMatchObject({ weekFrom: 1, weekTo: 4, span: 4, board: 'main', status: 'planned' });
    // the board weighs alternatives: a second experience in the same week is kept (the screens say it shares the week)
    const clash = await place(c.s1, { cadetId: ids['אביב'], weekFrom: 3, weekTo: 3 });
    expect(clash.status).toBe(200);
    await c.s1.del(`/api/takpatz/placements/${clash.body.id}`);
    // beside the weeks, as long as it will be
    expect((await place(c.s1, { cadetId: ids['אביב'], label: 'מ"כ ניווטים', weekFrom: null, weekTo: null, span: 3 })).body).toMatchObject({ weekFrom: null, span: 3 });
    // another cadet's week is theirs
    expect((await place(c.s1, { cadetId: ids['גלעד'], weekFrom: 3, weekTo: 3 })).status).toBe(200);
    expect((await c.s1.patch(`/api/takpatz/placements/${p.id}`, { weekTo: 2 })).body).toMatchObject({ weekTo: 2, span: 2 });
    expect((await place(c.s1, { cadetId: ids['אביב'], weekFrom: 3, weekTo: 3 })).status).toBe(200);
    expect((await c.s1.patch(`/api/takpatz/placements/${p.id}`, { weekTo: 5 })).status).toBe(200);
    expect((await c.s1.del(`/api/takpatz/placements/${p.id}`)).status).toBe(200);
    // weeks out of the plan, or half of them, are refused
    expect((await place(c.s1, { cadetId: ids['דורית'], weekFrom: 0, weekTo: 9 })).status).toBe(400);
    expect((await place(c.s1, { cadetId: ids['דורית'], weekFrom: 2, weekTo: null })).status).toBe(400);
    expect((await place(c.s1, { cadetId: ids['דורית'], weekFrom: 4, weekTo: 2 })).status).toBe(400);
  });

  it('the second plan is its own: the same weeks hold other experiences, the cadets’ details are shared', async () => {
    const main = (await place(c.s1, { cadetId: ids['אביב'], weekFrom: 1, weekTo: 2 })).body;
    expect((await place(c.s1, { cadetId: ids['אביב'], board: 'alt', category: 'instruct_team', label: 'סק"ן כוכבים', weekFrom: 1, weekTo: 1 })).status).toBe(200);
    await c.s1.patch(`/api/takpatz/cadets/${ids['אביב']}`, { goals: ['לסמוך על אחרים', '', ''] });
    const v = (await c.s1.get(`/api/takpatz/teams/${team1}`)).body;
    expect(v.placements.filter((x: { board: string }) => x.board === 'main').map((x: { label: string }) => x.label)).toEqual(['ממ"ש שטח']);
    expect(v.placements.filter((x: { board: string }) => x.board === 'alt').map((x: { label: string }) => x.label)).toEqual(['סק"ן כוכבים']);
    // only the main plan's experiences are tracked
    expect(v.tracking.map((t: { label: string }) => t.label)).toEqual(['ממ"ש שטח']);
    // copying one into the other plan: kept beside what is there, in the same week
    const copied = (await c.s1.post(`/api/takpatz/placements/${main.id}/copy`, { to: 'alt' })).body;
    await c.s1.del(`/api/takpatz/placements/${copied.id}`);
    // the second plan as a copy of the main one
    expect((await c.s1.post(`/api/takpatz/teams/${team1}/copy-board`, { from: 'main', to: 'alt' })).body).toEqual({ copied: 1 });
    const after = (await c.s1.get(`/api/takpatz/teams/${team1}`)).body;
    expect(after.placements.filter((x: { board: string }) => x.board === 'alt').map((x: { label: string; weekTo: number }) => [x.label, x.weekTo])).toEqual([['ממ"ש שטח', 2]]);
    expect(after.history[0].text).toContain('תכנון נוסף הוחלף');
  });
});

describe('the tracking', () => {
  it("each experience of the main plan is a row; its stages are kept; the numbers follow", async () => {
    const p = (await place(c.s1, { cadetId: ids['אביב'], weekFrom: 2, weekTo: 2 })).body;
    await c.s1.put('/api/takpatz/stages', { placementId: p.id, stage: 'download', status: 'done', date: '2026-10-04' });
    const row = (await c.s1.put('/api/takpatz/stages', { placementId: p.id, stage: 'exec', status: 'done', note: 'בוצע בשטח' })).body;
    expect(row.stages.download).toEqual({ status: 'done', date: '2026-10-04', note: '' });
    expect(row.stages.exec).toMatchObject({ status: 'done', note: 'בוצע בשטח' });
    // one tracked on its own, beside the plan
    const own = (await c.s1.post('/api/takpatz/tracking', { cadetId: ids['גלעד'], label: 'ק. אקדמיה', week: 3 })).body.id;
    await c.s1.put('/api/takpatz/stages', { trackingId: own, stage: 'at', status: 'set' });
    let v = (await c.s1.get(`/api/takpatz/teams/${team1}`)).body;
    expect(v.tracking.map((t: { label: string; cadetName: string }) => [t.label, t.cadetName])).toEqual([
      ['ממ"ש שטח', 'אביב שקד'],
      ['ק. אקדמיה', 'גלעד רימון'],
    ]);
    expect(v.metrics).toMatchObject({ cadets: 3, planned: 1, executed: 1, feedbackToWrite: 1, feedbackToDeliver: 0, withoutExperience: 2 });
    await c.s1.put('/api/takpatz/stages', { placementId: p.id, stage: 'write', status: 'done' });
    v = (await c.s1.get(`/api/takpatz/teams/${team1}`)).body;
    expect(v.metrics).toMatchObject({ feedbackToWrite: 0, feedbackToDeliver: 1 });
    // the commander's view of the company has the same numbers
    expect((await c.cmd.get('/api/takpatz')).body.teams.find((t: { id: number }) => t.id === team1).metrics).toMatchObject({ executed: 1, feedbackToDeliver: 1 });
    // removing the experience keeps what was tracked, as a row of its own
    await c.s1.del(`/api/takpatz/placements/${p.id}`);
    v = (await c.s1.get(`/api/takpatz/teams/${team1}`)).body;
    expect(v.tracking.find((t: { label: string }) => t.label === 'ממ"ש שטח')).toMatchObject({ placementId: null, stages: { exec: { status: 'done' } } });
  });
});

// ---------------- the spreadsheet ----------------

/** the files of a zip as written here (stored, no compression) */
function readZip(zip: Uint8Array): Map<string, string> {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const out = new Map<string, string>();
  let at = 0;
  while (v.getUint32(at, true) === 0x04034b50) {
    const size = v.getUint32(at + 18, true);
    const nameLen = v.getUint16(at + 26, true);
    const name = new TextDecoder().decode(zip.subarray(at + 30, at + 30 + nameLen));
    out.set(name, new TextDecoder().decode(zip.subarray(at + 30 + nameLen, at + 30 + nameLen + size)));
    at += 30 + nameLen + size;
  }
  return out;
}

const binary = (res: { body: unknown }) => new Uint8Array(res.body as Buffer);
async function exportOf(agent: Agent, teamId: number) {
  const res = await agent.get(`/api/takpatz/teams/${teamId}/export`).buffer(true).parse((r, cb) => {
    const chunks: Buffer[] = [];
    r.on('data', (d: Buffer) => chunks.push(d));
    r.on('end', () => cb(null, Buffer.concat(chunks)));
  });
  return res;
}
const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const strings = (files: Map<string, string>) => [...files.get('xl/sharedStrings.xml')!.matchAll(/<t(?: xml:space="preserve")?>([^<]*)<\/t>/g)].map((m) => unescape(m[1]));
const cell = (xml: string, files: Map<string, string>, ref: string) => {
  const m = xml.match(new RegExp(`<c r="${ref}" s="(\\d+)"(?: t="s")?(?:/>|><v>([^<]*)</v></c>)`));
  if (!m) return null;
  const isText = new RegExp(`<c r="${ref}" s="\\d+" t="s">`).test(xml);
  return { s: Number(m[1]), v: m[2] === undefined ? null : isText ? strings(files)[Number(m[2])] : Number(m[2]) };
};

describe('the spreadsheet', () => {
  it('five sheets as the course file has them, the data in its cells, the merges from the weeks', async () => {
    await c.s1.patch(`/api/takpatz/cadets/${ids['אביב']}`, { goals: ['קבלת החלטות', 'לא לרצות', ''], third: 'middle', rank: 2 });
    await c.s1.patch(`/api/takpatz/cadets/${ids['גלעד']}`, { rank: 1, third: 'upper' });
    await place(c.s1, { cadetId: ids['אביב'], category: 'broad_company', label: 'סמ"פ', weekFrom: 1, weekTo: 4 });
    const single = (await place(c.s1, { cadetId: ids['אביב'], weekFrom: 6, weekTo: 6, label: 'ממ"ש' })).body;
    await place(c.s1, { cadetId: ids['גלעד'], label: 'מ"כ ניווטים', weekFrom: null, weekTo: null, span: 3 });
    await place(c.s1, { cadetId: ids['גלעד'], board: 'alt', category: 'instruct_team', label: 'סיור הר הרצל', weekFrom: 6, weekTo: 6 });
    await c.s1.put('/api/takpatz/stages', { placementId: single.id, stage: 'download', status: 'done' });
    const res = await exportOf(c.s1, team1);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('spreadsheetml');
    expect(decodeURIComponent(res.headers['content-disposition'])).toContain('תקפ״צ - צוות אלון - ');
    const files = readZip(binary(res));
    const wb = files.get('xl/workbook.xml')!;
    expect([...wb.matchAll(/<sheet [^>]*name="([^"]+)"/g)].map((m) => m[1])).toEqual([BOARD_SHEET_NAMES.main, 'Sheet8', 'מעקב התנסויות ומשובים', 'תכנון התנסויות צוותיות', 'מיפוי שלישים לאחר ODT']);
    const s1 = files.get('xl/worksheets/sheet1.xml')!;
    // right to left, the thirds, the names and the head frozen, filters over the cadets - the columns as the course's
    // document has them: שליש, שליש עדכני, שם הצוער, the goals, the ideas, the weeks (the last "8-9")
    expect(s1).toContain('<sheetView rightToLeft="1" workbookViewId="0"><pane xSplit="3.0" ySplit="1.0" topLeftCell="D2" activePane="bottomRight" state="frozen"/>');
    expect(s1).not.toContain('hidden="1" min="2"');
    expect(s1).toContain('<autoFilter ref="$A$1:$P$4"/>');
    expect(['A1', 'B1', 'C1', 'D1', 'G1'].map((r) => cell(s1, files, r)!.v)).toEqual(['שליש', 'שליש עדכני', 'שם הצוער', 'יעד אישי 1', 'רעיונות ומחשבות']);
    expect(cell(s1, files, 'H1')!.v).toBe('שבוע 0\nסף');
    expect(cell(s1, files, 'P1')!.v).toBe('שבוע 8-9\nמסכמים');
    expect(cell(s1, files, 'A2')).toEqual({ s: 5, v: null });
    expect(cell(s1, files, 'B2')).toEqual({ s: 5, v: 'אמצע' });
    expect(cell(s1, files, 'C2')).toEqual({ s: 4, v: 'אביב שקד' });
    expect(cell(s1, files, 'D2')).toEqual({ s: 4, v: 'קבלת החלטות' });
    // four weeks of a broad company experience: one green cell from week 1 (I) to week 4 (L)
    expect(cell(s1, files, 'I2')).toEqual({ s: 12, v: 'סמ"פ' });
    expect(cell(s1, files, 'J2')!.s).toBe(8);
    expect(cell(s1, files, 'L2')!.s).toBe(10);
    expect(s1).toContain('<mergeCell ref="I2:L2"/>');
    // one week of a command experience: blue, alone; the empty weeks gray
    expect(cell(s1, files, 'N2')).toEqual({ s: 19, v: 'ממ"ש' });
    expect(cell(s1, files, 'H2')!.s).toBe(9);
    // beside the weeks from R, three columns long
    expect(cell(s1, files, 'R3')).toEqual({ s: 50, v: 'מ"כ ניווטים' });
    expect(s1).toContain('<mergeCell ref="R3:T3"/>');
    // under the three cadets (row 4), as the document: the catalog by halves from E, a title and the experiences of each kind
    expect([cell(s1, files, 'E6')!.v, cell(s1, files, 'K6')!.v]).toEqual(["חציון א'", "חציון ב'"]);
    expect([cell(s1, files, 'E7')!.v, cell(s1, files, 'E8')!.v, cell(s1, files, 'F8')!.v]).toEqual(['רוחב פלוגתי', 'תפקידן רוחב X', 'תפקידן רוחב Y']);
    expect([cell(s1, files, 'E11')!.v, cell(s1, files, 'E12')!.v, cell(s1, files, 'K12')!.v]).toEqual(['פיקודי - צוות', 'ממ"ש היסוד', 'ממ"ש מנהיגות']);
    expect(cell(s1, files, 'K13')!.v).toBe('הדרכתי - צוותי');
    // the second plan: its own experiences, the same details
    const s2 = files.get('xl/worksheets/sheet2.xml')!;
    expect(cell(s2, files, 'I2')!.s).toBe(9);
    expect(cell(s2, files, 'N3')).toEqual({ s: 75, v: 'סיור הר הרצל' });
    expect(cell(s2, files, 'D2')!.v).toBe('קבלת החלטות');
    // the tracking: a row for each experience of the main plan, a table over them, the list to choose from
    const s3 = files.get('xl/worksheets/sheet3.xml')!;
    expect(cell(s3, files, 'C1')!.v).toBe('הורדת התנסות');
    const tracked = [2, 3, 4].map((r) => [cell(s3, files, `A${r}`)!.v, cell(s3, files, `B${r}`)!.v]);
    expect(tracked).toEqual([
      ['סמ"פ', 'אביב שקד'],
      ['ממ"ש', 'אביב שקד'],
      ['מ"כ ניווטים', 'גלעד רימון'],
    ]);
    expect(cell(s3, files, 'C3')!.v).toBe('בוצע');
    expect(s3).toContain('sqref="C2:G4"><formula1>&quot;בוצע,נקבע,לא נקבע&quot;</formula1>');
    expect(files.get('xl/tables/table1.xml')).toContain('ref="A1:G4"');
    // the planning by halves: the catalog's blocks, and who has each
    const s4 = files.get('xl/worksheets/sheet4.xml')!;
    expect(cell(s4, files, 'A1')!.v).toBe("חציון א'");
    expect(s4).toContain('<mergeCell ref="A1:E1"/>'); // the first half's widest: its five command experiences
    expect(cell(s4, files, 'G1')!.v).toBe("חציון ב'");
    expect(cell(s4, files, 'A9')!.v).toBe('ממ"ש היסוד');
    expect(cell(s4, files, 'G11')!.v).toBe('הדרכתי - צוותי');
    expect(cell(s4, files, 'M3')!.v).toBe('סמפ א');
    expect(s4).toContain('<col customWidth="1" min="8" max="8" width="18.43"/>');
    // the thirds by rank, numbered up to the team's size, the list to choose from
    const s5 = files.get('xl/worksheets/sheet5.xml')!;
    expect(cell(s5, files, 'C1')!.v).toBe('מספור (1-3)');
    expect([cell(s5, files, 'A2')!.v, cell(s5, files, 'B2')!.v, cell(s5, files, 'C2')!.v]).toEqual(['גלעד רימון', 'עליון', 1]);
    expect(s5).toContain('sqref="B2:B4"><formula1>&quot;עליון,אמצעי עליון,אמצע,אמצעי תחתון,תחתון,טרם נקבע&quot;</formula1>');
    expect(s5).toContain('<autoFilter ref="$A$1:$C$4">');
    // every text is the team's or the file's own headings - nothing else
    expect(strings(files).some((s) => /הדר תמר|ורד זית/.test(s))).toBe(false);
  });

  it('a team larger than the example: a row for each cadet, the legends and the ranges after them', async () => {
    for (let i = 0; i < 13; i++) await c.cmd.post('/api/cadets', { firstName: `צוער${i + 1}`, lastName: 'בדיקה', personalNumber: '', teamId: team1 });
    const files = readZip(binary(await exportOf(c.s1, team1)));
    const s1 = files.get('xl/worksheets/sheet1.xml')!;
    // 16 cadets in rows 2-17: the catalog under them from row 19
    expect(s1).toContain('<autoFilter ref="$A$1:$P$17"/>');
    expect(cell(s1, files, 'E19')!.v).toBe("חציון א'");
    expect(cell(s1, files, 'E20')!.v).toBe('רוחב פלוגתי');
    expect(cell(files.get('xl/worksheets/sheet5.xml')!, files, 'C1')!.v).toBe('מספור (1-16)');
    expect(files.get('xl/workbook.xml')).toContain("'מיפוי שלישים לאחר ODT'!$A$1:$C$17");
  });

  it('two experiences in one week are written together in the week’s cells; options still weighed are not the plan', async () => {
    await place(c.s1, { cadetId: ids['אביב'], weekFrom: 1, weekTo: 2 });
    await place(c.s1, { cadetId: ids['אביב'], category: 'broad_team', label: 'קחו"ם', weekFrom: 2, weekTo: 3 });
    await place(c.s1, { cadetId: ids['אביב'], category: 'broad_team', label: 'קה"ד', weekFrom: 5, weekTo: 5, status: 'option' });
    const res = await exportOf(c.s1, team1);
    expect(res.status).toBe(200);
    const files = readZip(binary(res));
    const s1 = files.get('xl/worksheets/sheet1.xml')!;
    // the team's cadets in their order (the first is this one)
    const row = 2;
    expect(cell(s1, files, `I${row}`)?.v).toBe('ממ"ש שטח');
    expect(cell(s1, files, `J${row}`)?.v).toBe('ממ"ש שטח / קחו"ם');
    expect(cell(s1, files, `K${row}`)?.v).toBe('קחו"ם');
    expect(cell(s1, files, `M${row}`)?.v ?? null).toBeNull();
  });
});

// ---------------- Google Drive ----------------

describe('saving to Google Drive', () => {
  it('is offered only once set up on the server', async () => {
    expect((await c.s1.get(`/api/takpatz/teams/${team1}`)).body.driveAvailable).toBe(false);
    expect((await c.s1.post(`/api/takpatz/teams/${team1}/drive`)).status).toBe(503);
  });

  it("goes by Google's sign-in, uploads the file as it is into the app's folder, and keeps no token", async () => {
    process.env.GOOGLE_CLIENT_ID = 'test-client';
    process.env.GOOGLE_CLIENT_SECRET = 'test-secret';
    const calls: { url: string; init?: RequestInit }[] = [];
    setDriveFetch(async (url, init) => {
      calls.push({ url, init });
      if (url.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'ya29.one-time' });
      if (url.includes('/drive/v3/files?q=') || url.includes('drive/v3/files?q')) return Response.json({ files: [] });
      if (url.startsWith('https://www.googleapis.com/drive/v3/files?fields=id')) return Response.json({ id: 'folder1' });
      if (url.startsWith('https://www.googleapis.com/upload/drive/v3/files')) return Response.json({ id: 'file1', webViewLink: 'https://drive.google.com/file/d/file1/view' });
      return new Response('', { status: 200 });
    });
    const start = (await c.s1.post(`/api/takpatz/teams/${team1}/drive`)).body.url as string;
    const u = new URL(start);
    expect(u.origin + u.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(u.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/drive.file');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    const state = u.searchParams.get('state')!;
    // someone else coming back with it: refused, and the save is used up
    const other = await (await login(c.app, 's2')).get(`/api/google/drive/callback?state=${state}&code=abc`);
    expect(other.headers.location).toBe(`/takpatz/${team1}?drive=denied`);
    expect((await c.s1.get(`/api/google/drive/callback?state=${state}&code=abc`)).headers.location).toBe('/takpatz?drive=expired');
    // the one who asked
    const again = new URL((await c.s1.post(`/api/takpatz/teams/${team1}/drive`)).body.url as string).searchParams.get('state')!;
    calls.length = 0;
    const done = await c.s1.get(`/api/google/drive/callback?state=${again}&code=abc`);
    expect(done.status).toBe(303);
    expect(done.headers.location).toBe(`/takpatz/${team1}?drive=ok&link=${encodeURIComponent('https://drive.google.com/file/d/file1/view')}`);
    const token = calls.find((x) => x.url.startsWith('https://oauth2.googleapis.com/token'))!;
    expect(String(token.init!.body)).toContain('code_verifier=');
    expect(String(token.init!.body)).toContain('code=abc');
    const upload = calls.find((x) => x.url.startsWith('https://www.googleapis.com/upload/'))!;
    const body = (upload.init!.body as Buffer).toString('utf8');
    expect(body).toContain('"mimeType":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"');
    expect(body).toContain('"parents":["folder1"]');
    expect(body).toContain('תקפ״צ - צוות אלון');
    // the token is given back, and nothing of it is kept
    await new Promise((r) => setTimeout(r, 0));
    expect(calls.some((x) => x.url.startsWith('https://oauth2.googleapis.com/revoke?token=ya29.one-time'))).toBe(true);
    expect(db().get<{ n: number }>('SELECT count(*) AS n FROM google_drive_requests')!.n).toBe(0);
    // the Drive API not turned on in the Google project: said as such, nothing saved
    setDriveFetch(async (url) => {
      if (url.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'ya29.other' });
      if (url.startsWith('https://www.googleapis.com/drive/')) return Response.json({ error: { errors: [{ reason: 'accessNotConfigured' }], message: 'Google Drive API has not been used in project 1 before or it is disabled.' } }, { status: 403 });
      return new Response('', { status: 200 });
    });
    const off = new URL((await c.s1.post(`/api/takpatz/teams/${team1}/drive`)).body.url as string).searchParams.get('state')!;
    expect((await c.s1.get(`/api/google/drive/callback?state=${off}&code=abc`)).headers.location).toBe(`/takpatz/${team1}?drive=api`);
    // a wrong secret: Google refuses the code
    setDriveFetch(async (url) => (url.startsWith('https://oauth2.googleapis.com/token') ? Response.json({ error: 'invalid_client' }, { status: 401 }) : new Response('', { status: 200 })));
    const bad = new URL((await c.s1.post(`/api/takpatz/teams/${team1}/drive`)).body.url as string).searchParams.get('state')!;
    expect((await c.s1.get(`/api/google/drive/callback?state=${bad}&code=abc`)).headers.location).toBe(`/takpatz/${team1}?drive=client`);
    // Google saying no: back to the takpatz, nothing saved
    const third = new URL((await c.s1.post(`/api/takpatz/teams/${team1}/drive`)).body.url as string).searchParams.get('state')!;
    expect((await c.s1.get(`/api/google/drive/callback?state=${third}&error=access_denied`)).headers.location).toBe(`/takpatz/${team1}?drive=cancelled`);
  });
});

describe('a takpatz kept in a spreadsheet in Google (תקפ"צ נושם)', () => {
  afterEach(() => {
    setSheetFetcher((url) => fetch(url));
    resetTakpatzSync();
  });

  /** "Google": the file at its export address is whatever the test says now */
  let file: Buffer = Buffer.alloc(0);
  const serveFile = () =>
    setSheetFetcher(async () => new Response(new Uint8Array(file), { status: 200, headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } }));
  const LINK = 'https://docs.google.com/spreadsheets/d/AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit#gid=0';

  async function fill() {
    // an experience over two weeks, one in a week, one not in a week yet, one in the second plan; a stage; goals and a third
    const long = (await place(c.s1, { cadetId: ids['אביב'], category: 'broad_company', label: 'קל"ג', weekFrom: 2, weekTo: 3 })).body;
    await place(c.s1, { cadetId: ids['גלעד'], category: 'instruct_team', label: 'קה"ד', weekFrom: 5, weekTo: 5 });
    await place(c.s1, { cadetId: ids['גלעד'], category: 'broad_team', label: 'סיור סד"ח', weekFrom: null, weekTo: null, span: 2 });
    await place(c.s1, { cadetId: ids['דורית'], board: 'alt', category: 'command_team', label: 'ממ"ש פרט', weekFrom: 4, weekTo: 4 });
    await c.s1.put('/api/takpatz/stages', { placementId: long.id, stage: 'exec', status: 'done' });
    await c.s1.patch(`/api/takpatz/cadets/${ids['אביב']}`, { goals: ['קבלת החלטות', 'הקשבה', ''], notes: 'לחזק', ideas: 'מ"כ', firstThird: 'lower', third: 'upper', rank: 1 });
  }

  it('reads the course\'s file: the details, the experiences by their weeks and colors, the tracking and the thirds', async () => {
    await fill();
    const p = parseTakpatz(Buffer.from((await exportOf(c.s1, team1)).body as Buffer));
    expect(p.boards).toEqual(['main', 'alt']);
    // the document's columns: no notes column (left as it is), the first third and the third now
    expect(p.cadets?.find((x) => x.name === 'אביב שקד')).toEqual({ name: 'אביב שקד', firstThird: 'lower', third: 'upper', goals: ['קבלת החלטות', 'הקשבה', ''], ideas: 'מ"כ' });
    const byLabel = (l: string) => p.placements.find((x) => x.label === l);
    expect(byLabel('קל"ג')).toMatchObject({ cadet: 'אביב שקד', board: 'main', category: 'broad_company', weekFrom: 2, weekTo: 3, span: 2 });
    expect(byLabel('קה"ד')).toMatchObject({ category: 'instruct_team', weekFrom: 5, weekTo: 5 });
    expect(byLabel('סיור סד"ח')).toMatchObject({ category: 'broad_team', weekFrom: null, weekTo: null, span: 2 });
    expect(byLabel('ממ"ש פרט')).toMatchObject({ cadet: 'דורית אלה', board: 'alt', category: 'command_team', weekFrom: 4 });
    expect(p.tracking?.find((t) => t.label === 'קל"ג')).toMatchObject({ cadet: 'אביב שקד', stages: { exec: 'done' } });
    expect(p.thirds?.find((t) => t.name === 'אביב שקד')).toEqual({ name: 'אביב שקד', third: 'upper', rank: 1 });
  });

  it('linked: what the file says is the takpatz - read again when it changes, and changed only there', async () => {
    await fill();
    const before = Buffer.from((await exportOf(c.s1, team1)).body as Buffer);
    // the file has one more experience than the app
    await place(c.s1, { cadetId: ids['דורית'], category: 'command_team', label: 'מ"כ שטח', weekFrom: 6, weekTo: 6 });
    file = Buffer.from((await exportOf(c.s1, team1)).body as Buffer);
    serveFile();
    const gone = (await c.s1.get(`/api/takpatz/teams/${team1}`)).body.placements.find((x: { label: string }) => x.label === 'מ"כ שטח').id;
    await c.s1.del(`/api/takpatz/placements/${gone}`);

    // someone else's team: not theirs to link
    expect((await c.s2.put(`/api/takpatz/teams/${team1}/source`, { link: LINK })).status).toBe(403);
    const linked = await c.s1.put(`/api/takpatz/teams/${team1}/source`, { link: LINK });
    expect(linked.status, JSON.stringify(linked.body)).toBe(200);
    expect(linked.body.source).toMatchObject({ link: LINK, error: '', missing: [] });
    expect(linked.body.placements.map((x: { label: string }) => x.label).sort()).toEqual(['מ"כ שטח', 'ממ"ש פרט', 'סיור סד"ח', 'קה"ד', 'קל"ג'].sort());
    // the stage stayed with its experience
    expect(linked.body.tracking.find((t: { label: string }) => t.label === 'קל"ג').stages.exec.status).toBe('done');

    // changed only in the file
    expect((await c.s1.patch(`/api/takpatz/cadets/${ids['אביב']}`, { notes: 'x' })).status).toBe(409);
    expect((await place(c.s1, { cadetId: ids['גלעד'], weekFrom: 7, weekTo: 7 })).status).toBe(409);
    expect((await c.s1.post(`/api/takpatz/teams/${team1}/copy-board`, { from: 'main', to: 'alt' })).status).toBe(409);

    // the file changes: the next read brings it - once
    file = before;
    expect((await c.s1.post(`/api/takpatz/teams/${team1}/sync`, {})).body).toEqual({ changed: false }); // read a moment ago
    expect((await c.s1.post(`/api/takpatz/teams/${team1}/sync`, { force: true })).body).toEqual({ changed: true });
    expect((await c.s1.get(`/api/takpatz/teams/${team1}`)).body.placements.map((x: { label: string }) => x.label)).not.toContain('מ"כ שטח');
    expect((await c.s1.post(`/api/takpatz/teams/${team1}/sync`, { force: true })).body).toEqual({ changed: false });

    // a name in the file of no cadet of the team is said
    db().run("UPDATE cadets SET first_name = 'אביבה' WHERE id = ?", ids['אביב']);
    await c.s1.post(`/api/takpatz/teams/${team1}/sync`, { force: true });
    db().run('UPDATE takpatz_sources SET digest = ?', 'x');
    await c.s1.post(`/api/takpatz/teams/${team1}/sync`, { force: true });
    expect((await c.s1.get(`/api/takpatz/teams/${team1}`)).body.source.missing).toEqual(['אביב שקד']);

    // the file cannot be read: said, and the takpatz stays
    setSheetFetcher(async () => new Response('<html>sign in</html>', { status: 200, headers: { 'content-type': 'text/html' } }));
    await c.s1.post(`/api/takpatz/teams/${team1}/sync`, { force: true });
    const view = (await c.s1.get(`/api/takpatz/teams/${team1}`)).body;
    expect(view.source.error).toContain('לשתף');
    expect(view.placements.length).toBeGreaterThan(0);

    // unlinked: kept here again, as the file last had it
    expect((await c.s1.put(`/api/takpatz/teams/${team1}/source`, { link: null })).body.source).toBeNull();
    expect((await c.s1.patch(`/api/takpatz/cadets/${ids['גלעד']}`, { notes: 'שוב כאן' })).status).toBe(200);
  });

  it('a link that is no takpatz is said before it is kept', async () => {
    file = Buffer.from('a,b\n1,2');
    serveFile();
    const r = await c.s1.put(`/api/takpatz/teams/${team1}/source`, { link: LINK });
    expect(r.status).toBe(400);
    expect((await c.s1.get(`/api/takpatz/teams/${team1}`)).body.source).toBeNull();
    expect((await c.s1.put(`/api/takpatz/teams/${team1}/source`, { link: 'https://example.com/x' })).status).toBe(400);
  });
});

describe('the planning board', () => {
  type Item = { id: number; half: number; kind: string; name: string; week: number | null };
  const slot = async (name: string, half = 1) => ((await c.s1.get(`/api/takpatz/teams/${team1}`)).body.catalog as Item[]).find((x) => x.name === name && x.half === half)!;
  const assign = (agent: Agent, body: Record<string, unknown>) => agent.post('/api/takpatz/slots/assign', body);
  const viewOf = async (agent: Agent, team: number) => (await agent.get(`/api/takpatz/teams/${team}`)).body;

  it('a command experience is in its week; a cadet placed in it is an option there, and in the weekly plan the same one', async () => {
    const field = await slot('ממ"ש שטח');
    expect(field.week).toBe(3); // שטח is the course's third week, before פרט
    expect((await slot('קה"ד')).week).toBeNull();
    const r = (await assign(c.s1, { cadetId: ids['אביב'], catalogId: field.id })).body;
    expect(r.placement).toMatchObject({ cadetId: ids['אביב'], catalogId: field.id, label: 'ממ"ש שטח', category: 'command_team', weekFrom: 3, weekTo: 3, status: 'option', board: 'main' });
    expect(r.clashes).toEqual([]);
    // the same cadet in another experience of the same week: kept, and said
    const other = (await assign(c.s1, { cadetId: ids['אביב'], catalogId: (await slot('מ"כ שטח')).id })).body;
    expect(other.clashes).toEqual(['ממ"ש שטח (שבוע 3)']);
    // a role of the broad company: a broad company experience
    const role = (await assign(c.s1, { cadetId: ids['אביב'], catalogId: (await slot('סמפ א')).id })).body;
    expect(role.placement).toMatchObject({ category: 'broad_company', weekFrom: 1, weekTo: 4 }); // a role of a half: the whole half
    // one record: the weekly plan shows it, and its change is the slot's
    const v = await viewOf(c.s1, team1);
    expect(v.placements.filter((p: { cadetId: number }) => p.cadetId === ids['אביב'])).toHaveLength(3);
    await c.s1.patch(`/api/takpatz/placements/${r.placement.id}`, { weekFrom: 5, weekTo: 5 });
    expect((await viewOf(c.s1, team1)).placements.find((p: { id: number }) => p.id === r.placement.id)).toMatchObject({ catalogId: field.id, weekFrom: 5 });
  });

  it('candidates in an order; moved before another, or to another slot - its name, kind and week then', async () => {
    const field = await slot('ממ"ש שטח');
    const a = (await assign(c.s1, { cadetId: ids['אביב'], catalogId: field.id })).body.placement;
    const b = (await assign(c.s1, { cadetId: ids['גלעד'], catalogId: field.id })).body.placement;
    const d = (await assign(c.s1, { cadetId: ids['דורית'], catalogId: field.id, beforeId: a.id })).body.placement;
    const order = async () =>
      ((await viewOf(c.s1, team1)).placements as { id: number; catalogId: number; slotSort: number }[])
        .filter((p) => p.catalogId === field.id)
        .sort((x, y) => x.slotSort - y.slotSort)
        .map((p) => p.id);
    expect(await order()).toEqual([d.id, a.id, b.id]);
    await c.s1.put(`/api/takpatz/placements/${b.id}/slot`, { catalogId: field.id, beforeId: d.id });
    expect(await order()).toEqual([b.id, d.id, a.id]);
    const kahad = await slot('קה"ד');
    const moved = (await c.s1.put(`/api/takpatz/placements/${a.id}/slot`, { catalogId: kahad.id })).body.placement;
    // קה"ד lasts a half: the first half's weeks
    expect(moved).toMatchObject({ catalogId: kahad.id, label: 'קה"ד', category: 'broad_team', weekFrom: 1, weekTo: 4 });
    expect(await order()).toEqual([b.id, d.id]);
  });

  it('one final placement in a slot: another replaces it once asked, and the one before is planned again', async () => {
    const field = await slot('ממ"ש שטח');
    const a = (await assign(c.s1, { cadetId: ids['אביב'], catalogId: field.id })).body.placement;
    const b = (await assign(c.s1, { cadetId: ids['גלעד'], catalogId: field.id })).body.placement;
    expect((await c.s1.put(`/api/takpatz/placements/${a.id}/status`, { status: 'final' })).body.demoted).toEqual([]);
    const refused = await c.s1.put(`/api/takpatz/placements/${b.id}/status`, { status: 'final' });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toContain('אביב שקד');
    expect((await c.s1.put(`/api/takpatz/placements/${b.id}/status`, { status: 'final', replaceFinal: true })).body).toMatchObject({ placement: { status: 'final' }, demoted: [a.id] });
    const v = await viewOf(c.s1, team1);
    expect(v.placements.find((p: { id: number }) => p.id === a.id).status).toBe('planned');
    // another team's final in the same slot is theirs
    const theirs = (await assign(c.s2, { cadetId: ids['הדר'], catalogId: field.id, status: 'final' })).body.placement;
    expect(theirs.status).toBe('final');
  });

  it('moves a final only after confirming the current occupant; undo restores both slot assignments', async () => {
    const field = await slot('ממ"ש שטח');
    const kahad = await slot('קה"ד');
    const a = (await assign(c.s1, { cadetId: ids['אביב'], catalogId: field.id, status: 'final' })).body.placement;
    const b = (await assign(c.s1, { cadetId: ids['גלעד'], catalogId: kahad.id, status: 'final' })).body.placement;
    const url = `/api/takpatz/placements/${a.id}/slot`;
    expect((await c.s1.put(url, { catalogId: kahad.id })).status).toBe(409);
    expect((await c.s1.put(url, { catalogId: kahad.id, replaceFinalId: a.id })).status).toBe(409);
    expect((await c.s1.put(url, { catalogId: kahad.id, replaceFinalId: b.id })).body.demotedId).toBe(b.id);
    const moved = (await viewOf(c.s1, team1)).placements;
    expect(moved).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: a.id, catalogId: kahad.id, status: 'final' }),
      expect.objectContaining({ id: b.id, catalogId: kahad.id, status: 'planned' }),
    ]));
    expect((await c.s1.put(url, { catalogId: field.id, restoreFinalId: b.id })).status).toBe(200);
    expect((await viewOf(c.s1, team1)).placements).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: a.id, catalogId: field.id, status: 'final' }),
      expect.objectContaining({ id: b.id, catalogId: kahad.id, status: 'final' }),
    ]));
  });

  it('undoes a removal with the same placement id and feedback, confined to the author and team', async () => {
    const field = await slot('ממ"ש שטח');
    const p = (await assign(c.s1, { cadetId: ids['אביב'], catalogId: field.id })).body.placement;
    await c.s1.put('/api/takpatz/stages', { placementId: p.id, stage: 'write', status: 'done', note: 'הערה שנשמרה' });
    const before = (await viewOf(c.s1, team1)).tracking.find((row: { placementId: number }) => row.placementId === p.id);
    const removed = await c.s1.del(`/api/takpatz/placements/${p.id}?undo=1`);
    const undo = `/api/takpatz/teams/${team1}/restore-placement/${removed.body.undoId}`;
    expect((await c.s2.post(undo, {})).status).toBe(403);
    expect((await c.s1.post(undo, {})).body).toMatchObject({ id: p.id, cadetId: p.cadetId, catalogId: field.id });
    expect((await viewOf(c.s1, team1)).tracking).toEqual([before]);
    expect((await c.s1.post(undo, {})).status).toBe(404);
  });

  it('each team its own: another team’s cadets, placements and notes are neither seen nor touched', async () => {
    const field = await slot('ממ"ש שטח');
    const mine = (await assign(c.s1, { cadetId: ids['אביב'], catalogId: field.id })).body.placement;
    expect((await assign(c.s2, { cadetId: ids['אביב'], catalogId: field.id })).status).toBe(403);
    expect((await c.s2.put(`/api/takpatz/placements/${mine.id}/status`, { status: 'final' })).status).toBe(403);
    expect((await c.s2.put(`/api/takpatz/placements/${mine.id}/slot`, { catalogId: field.id })).status).toBe(403);
    expect((await c.s2.del(`/api/takpatz/placements/${mine.id}`)).status).toBe(403);
    expect((await c.s2.get(`/api/takpatz/teams/${team1}`)).status).toBe(403);
    const theirs = await viewOf(c.s2, team2);
    expect(theirs.placements).toEqual([]);
    expect(theirs.cadets.map((x: { id: number }) => x.id).sort()).toEqual([ids['הדר'], ids['ורד']].sort());
    // the notes on an experience: the team's
    expect((await c.s1.put(`/api/takpatz/teams/${team1}/slot-notes/${field.id}`, { note: 'לתאם מראש' })).body).toEqual({ [field.id]: 'לתאם מראש' });
    expect((await c.s2.put(`/api/takpatz/teams/${team1}/slot-notes/${field.id}`, { note: 'x' })).status).toBe(403);
    expect((await viewOf(c.s2, team2)).slotNotes).toEqual({});
    expect((await viewOf(c.s1, team1)).slotNotes).toEqual({ [field.id]: 'לתאם מראש' });
    expect((await c.s1.put(`/api/takpatz/teams/${team1}/slot-notes/${field.id}`, { note: '' })).body).toEqual({});
  });

  it('the thirds are the commander’s options: words, colors and order; one taken out is none again', async () => {
    const v = await viewOf(c.s1, team1);
    expect(v.thirdOptions.map((o: { label: string }) => o.label)).toEqual(['עליון', 'אמצעי עליון', 'אמצע', 'אמצעי תחתון', 'תחתון', 'טרם נקבע']);
    await c.s1.patch(`/api/takpatz/cadets/${ids['אביב']}`, { third: 'upper_middle', firstThird: 'pending' });
    expect((await c.s1.patch(`/api/takpatz/cadets/${ids['אביב']}`, { third: 'nope' })).status).toBe(400);
    // "not yet" is no mapping
    expect((await viewOf(c.s1, team1)).metrics.mapped).toBe(1);
    await c.s1.patch(`/api/takpatz/cadets/${ids['אביב']}`, { third: 'pending' });
    expect((await viewOf(c.s1, team1)).metrics.mapped).toBe(0);
    await c.s1.patch(`/api/takpatz/cadets/${ids['אביב']}`, { third: 'upper_middle' });
    const options = v.thirdOptions as { key: string; label: string; color: string; unset: boolean }[];
    expect((await c.s1.put('/api/takpatz/options/third', { options })).status).toBe(403);
    const next = [...options.filter((o) => o.key !== 'upper_middle'), { label: 'מצטיין', color: '#B6D7A8' }];
    const saved = (await c.cmd.put('/api/takpatz/options/third', { options: next })).body as { key: string; label: string }[];
    expect(saved.map((o) => o.label)).toEqual(['עליון', 'אמצע', 'אמצעי תחתון', 'תחתון', 'טרם נקבע', 'מצטיין']);
    const after = (await viewOf(c.s1, team1)).cadets.find((x: { id: number }) => x.id === ids['אביב']);
    expect(after).toMatchObject({ third: null, firstThird: 'pending' });
    expect((await c.s1.patch(`/api/takpatz/cadets/${ids['אביב']}`, { third: saved[5].key })).status).toBe(200);
    expect((await c.cmd.put('/api/takpatz/options/third', { options: [{ label: 'א', color: '#D9EAD3' }, { label: 'א', color: '#D9EAD3' }] })).status).toBe(400);
  });

  it('an experience’s week moved by the commander moves those placed in it', async () => {
    const field = await slot('ממ"ש שטח');
    const a = (await assign(c.s1, { cadetId: ids['אביב'], catalogId: field.id })).body.placement;
    expect((await c.s1.patch(`/api/takpatz/catalog/${field.id}`, { week: 5 })).status).toBe(403);
    await c.cmd.patch(`/api/takpatz/catalog/${field.id}`, { week: 5 });
    expect((await viewOf(c.s1, team1)).placements.find((p: { id: number }) => p.id === a.id)).toMatchObject({ weekFrom: 5, weekTo: 5 });
  });
});

describe('the halves and the weeks', () => {
  type Item = { id: number; half: number; kind: string; name: string; week: number | null };
  const catalog = async () => (await c.s1.get(`/api/takpatz/teams/${team1}`)).body.catalog as Item[];
  const slot = async (name: string, half = 1) => (await catalog()).find((x) => x.name === name && x.half === half)!;
  const placementsOf = async () => (await c.s1.get(`/api/takpatz/teams/${team1}`)).body.placements as { id: number; cadetId: number; label: string; weekFrom: number | null; weekTo: number | null; catalogId: number | null }[];

  it('a role of a half lasts the half; ממ"ש פרט is the first half\'s, and מ"כ שטח is there', async () => {
    const r = (await c.s1.post('/api/takpatz/slots/assign', { cadetId: ids['אביב'], catalogId: (await slot('סמפ ב', 2)).id })).body.placement;
    expect(r).toMatchObject({ weekFrom: 5, weekTo: 8 });
    const officer = (await c.s1.post('/api/takpatz/slots/assign', { cadetId: ids['גלעד'], catalogId: (await slot('ק ניווטים')).id })).body.placement;
    expect(officer).toMatchObject({ weekFrom: 1, weekTo: 4 });
    expect(await slot('ממ"ש פרט')).toMatchObject({ week: 4 });
    expect(await slot('מ"כ שטח')).toMatchObject({ kind: 'command_team', week: 3 });
    expect(await slot('ק סק"מ', 2)).toMatchObject({ kind: 'role' });
  });

  it('a placement moves to another cadet of the team - not to another team', async () => {
    const p = (await c.s1.post('/api/takpatz/slots/assign', { cadetId: ids['אביב'], catalogId: (await slot('ממ"ש היסוד')).id })).body.placement;
    expect((await c.s1.patch(`/api/takpatz/placements/${p.id}`, { cadetId: ids['דורית'], weekFrom: 2, weekTo: 3 })).status).toBe(200);
    expect((await placementsOf()).find((x) => x.id === p.id)).toMatchObject({ cadetId: ids['דורית'], weekFrom: 2, weekTo: 3 });
    const stranger = (await c.cmd.post('/api/cadets', { firstName: 'זר', lastName: 'א', personalNumber: '', teamId: team2 })).body.cadet.id;
    expect((await c.cmd.patch(`/api/takpatz/placements/${p.id}`, { cadetId: stranger })).status).toBe(400);
  });

  it('the weeks are the weeks screen\'s, in its order: titles, command experiences and those planned in them', async () => {
    const field = await slot('ממ"ש שטח');
    const planned = (await c.s1.post('/api/takpatz/slots/assign', { cadetId: ids['גלעד'], catalogId: field.id })).body.placement;
    expect(planned).toMatchObject({ weekFrom: 3, weekTo: 3 });
    // the course's weeks by the calendar's numbers, פרט before שטח
    const names = ['סף', 'לבנת היסוד', 'המקצוע הצבאי', 'פרט', 'שטח', 'מנהיגות', 'זהות', 'סד"ח', 'מסכמים', 'מסכמים'];
    const made: number[] = [];
    for (const [i, name] of names.entries()) {
      const start = `2027-0${1 + Math.floor(i / 4)}-${String(1 + (i % 4) * 7).padStart(2, '0')}`;
      made.push((await c.cmd.post('/api/weeks', { name: `שבוע ${40 + i} - ${name}`, startDate: start, endDate: start })).body.id);
    }
    try {
      const v = (await c.s1.get(`/api/takpatz/teams/${team1}`)).body;
      expect(v.weeks.map((w: { title: string }) => w.title)).toEqual(['סף', 'לבנת היסוד', 'המקצוע הצבאי', 'פרט', 'שטח', 'מנהיגות', 'זהות', 'סד"ח', 'מסכמים']);
      expect(await slot('ממ"ש שטח')).toMatchObject({ week: 4 });
      expect(await slot('ממ"ש פרט')).toMatchObject({ week: 3 });
      expect((await placementsOf()).find((x) => x.id === planned.id)).toMatchObject({ weekFrom: 4, weekTo: 4 });
      const p = (await c.s1.post('/api/takpatz/slots/assign', { cadetId: ids['גלעד'], catalogId: (await slot('מ"כ שטח')).id })).body.placement;
      expect(p).toMatchObject({ weekFrom: 4, weekTo: 4 });
    } finally {
      for (const id of made) db().run('DELETE FROM weeks WHERE id = ?', id);
    }
  });

  it('מ"כ ניווטים is a team\'s command experience, and an experience of the catalog may last a few weeks', async () => {
    const nav = await slot('מ"כ ניווטים', 2);
    expect(nav).toMatchObject({ kind: 'command_team', week: null, weekTo: null });
    const p = (await c.s1.post('/api/takpatz/slots/assign', { cadetId: ids['אביב'], catalogId: nav.id })).body.placement;
    // its weeks set by the commander: those placed in it move along, over all of them
    expect((await c.s1.patch(`/api/takpatz/catalog/${nav.id}`, { week: 2, weekTo: 4 })).status).toBe(403);
    await c.cmd.patch(`/api/takpatz/catalog/${nav.id}`, { week: 2, weekTo: 4 });
    expect(await slot('מ"כ ניווטים', 2)).toMatchObject({ week: 2, weekTo: 4 });
    expect((await placementsOf()).find((x) => x.id === p.id)).toMatchObject({ weekFrom: 2, weekTo: 4 });
    // a cadet placed now: all of its weeks
    expect((await c.s1.post('/api/takpatz/slots/assign', { cadetId: ids['גלעד'], catalogId: nav.id })).body.placement).toMatchObject({ weekFrom: 2, weekTo: 4 });
    // moved a week on: the same length
    await c.cmd.patch(`/api/takpatz/catalog/${nav.id}`, { week: 3 });
    expect(await slot('מ"כ ניווטים', 2)).toMatchObject({ week: 3, weekTo: 5 });
    // back to one week
    await c.cmd.patch(`/api/takpatz/catalog/${nav.id}`, { weekTo: null });
    expect(await slot('מ"כ ניווטים', 2)).toMatchObject({ week: 3, weekTo: null });
    expect((await placementsOf()).find((x) => x.id === p.id)).toMatchObject({ weekFrom: 3, weekTo: 3 });
  });

  it('ממ"ש פרט moves to the first half and מ"כ ניווטים to the second, with the cadets placed in them', () => {
    const old = new Db(':memory:');
    migrate(old, 105);
    old.run("UPDATE takpatz_catalog SET half = 2 WHERE name = 'ממ\"ש פרט'");
    old.run("UPDATE takpatz_catalog SET half = 1, week = 2, week_set = 1 WHERE name = 'מ\"כ ניווטים'");
    old.run("INSERT INTO cadets(id, first_name, last_name, status, created_at, updated_at) VALUES (1, 'נועם', 'לוי', 'active', '2026-10-01', '2026-10-01')");
    const prat = old.get<{ id: number }>("SELECT id FROM takpatz_catalog WHERE name = 'ממ\"ש פרט'")!.id;
    const p = old.run(
      "INSERT INTO takpatz_placements(cadet_id, board, category, catalog_id, label, week_from, week_to, span, notes, status, slot_sort, created_at, updated_at) VALUES (1, 'main', 'command_team', ?, 'ממ\"ש פרט', 4, 4, 1, '', 'planned', 0, '2026-10-01', '2026-10-01')",
      prat,
    ).id;
    migrate(old);
    expect(old.all("SELECT id, half, week FROM takpatz_catalog WHERE name = 'ממ\"ש פרט'")).toEqual([{ id: prat, half: 1, week: 4 }]);
    expect(old.get('SELECT catalog_id, week_from FROM takpatz_placements WHERE id = ?', p)).toEqual({ catalog_id: prat, week_from: 4 });
    expect(old.all("SELECT half, week FROM takpatz_catalog WHERE name = 'מ\"כ ניווטים'")).toEqual([{ half: 2, week: null }]);
  });

  it('a course from before: its experiences to their weeks, with the cadets in them, and its roles across their half', () => {
    const old = new Db(':memory:');
    migrate(old, 94);
    const id = (name: string, half = 1) => old.get<{ id: number }>('SELECT id FROM takpatz_catalog WHERE name = ? AND half = ?', name, half)!.id;
    // as it was: שטח the fourth week, ממ"ש פרט the first half's, no מ"כ שטח, a role in no week
    old.run("UPDATE takpatz_catalog SET week = 4 WHERE name = 'ממ\"ש שטח'");
    old.run("UPDATE takpatz_catalog SET half = 1, week = 3 WHERE name = 'ממ\"ש פרט'");
    old.run("DELETE FROM takpatz_catalog WHERE name IN ('מ\"כ שטח', 'ק סק\"מ', 'מ\"כ ניווטים')");
    old.run("INSERT INTO cadets(id, first_name, last_name, status, created_at, updated_at) VALUES (1, 'נועם', 'לוי', 'active', '2026-10-01', '2026-10-01')");
    const place = (catalogId: number, label: string, category: string, week: number | null) =>
      old.run(
        "INSERT INTO takpatz_placements(cadet_id, board, category, catalog_id, label, week_from, week_to, span, notes, status, slot_sort, created_at, updated_at) VALUES (1, 'main', ?, ?, ?, ?, ?, 1, '', 'planned', 0, '2026-10-01', '2026-10-01')",
        category, catalogId, label, week, week,
      ).id;
    const field = place(id('ממ"ש שטח'), 'ממ"ש שטח', 'command_team', 4);
    const role = place(id('סמפ א'), 'סמפ א', 'broad_company', null);
    migrate(old);
    const weeks = (pid: number) => old.get('SELECT week_from, week_to FROM takpatz_placements WHERE id = ?', pid);
    expect(weeks(field)).toEqual({ week_from: 3, week_to: 3 });
    expect(weeks(role)).toEqual({ week_from: 1, week_to: 4 });
    expect(old.get("SELECT half, week FROM takpatz_catalog WHERE name = 'ממ\"ש פרט'")).toEqual({ half: 1, week: 4 });
    expect(old.all("SELECT half FROM takpatz_catalog WHERE name = 'מ\"כ שטח'")).toEqual([{ half: 1 }]);
    expect(old.all("SELECT half, kind, week, week_to FROM takpatz_catalog WHERE name = 'מ\"כ ניווטים'")).toEqual([{ half: 2, kind: 'command_team', week: null, week_to: null }]);
    expect(old.all("SELECT half FROM takpatz_catalog WHERE name = 'ק סק\"מ' ORDER BY half")).toEqual([{ half: 1 }, { half: 2 }]);
  });
});

describe('a final placement is an experience of the experiences screen', () => {
  it('made when final, following its weeks, gone when final no more - kept once its feedback was given', async () => {
    const names = ['סף', 'לבנת היסוד', 'המקצוע הצבאי', 'פרט', 'שטח', 'מנהיגות', 'זהות', 'סד"ח', 'מסכמים'];
    const made: number[] = [];
    for (const [i, name] of names.entries()) {
      const start = `2027-0${1 + Math.floor(i / 4)}-${String(1 + (i % 4) * 7).padStart(2, '0')}`;
      made.push((await c.cmd.post('/api/weeks', { name: `שבוע ${40 + i} - ${name}`, startDate: start, endDate: start })).body.id);
    }
    try {
      const mine = async () => ((await c.s1.get('/api/experiences')).body as { id: number; cadetId: number; role: string; startDate: string; endDate: string }[]).filter((x) => x.cadetId === ids['אביב']);
      const p = (await place(c.s1, { cadetId: ids['אביב'], label: 'מ"מ בתרגיל', weekFrom: 2, weekTo: 2 })).body;
      expect(await mine()).toEqual([]);
      expect((await c.s1.put(`/api/takpatz/placements/${p.id}/status`, { status: 'final' })).status).toBe(200);
      let list = await mine();
      expect(list).toEqual([expect.objectContaining({ role: 'מ"מ בתרגיל', startDate: '2027-01-15', endDate: '2027-01-15' })]);
      // its weeks change: the experience follows
      expect((await c.s1.patch(`/api/takpatz/placements/${p.id}`, { weekFrom: 3, weekTo: 4 })).status).toBe(200);
      list = await mine();
      expect(list).toEqual([expect.objectContaining({ startDate: '2027-01-22', endDate: '2027-02-01' })]);
      // removed from the experiences screen: refused, it is the takpatz's
      expect((await c.s1.del(`/api/experiences/${list[0].id}`)).status).toBe(409);
      // final no more: gone
      await c.s1.put(`/api/takpatz/placements/${p.id}/status`, { status: 'planned' });
      expect(await mine()).toEqual([]);
      // final again, its feedback given; then out of the takpatz - it stays
      await c.s1.put(`/api/takpatz/placements/${p.id}/status`, { status: 'final' });
      const x = (await mine())[0];
      const point = (title: string) => ({ title, axis: 'המקצוע הצבאי - להוביל', text: '' });
      const fb = { general: 'הוביל בביטחון', keep: [point('תשדורת סמכותית'), point('מיקום המפקד')], improve: [{ ...point('ניהול זמנים'), axis: 'המקצוע הצבאי - לבצע' }, point('מיקוד במסרים')], score: 80 };
      expect((await c.s1.post(`/api/experiences/${x.id}/feedback`, fb)).status).toBe(200);
      // the feedback marks the square of the staff's checklist, its content in it
      const board = (await c.s1.get('/api/staff-checks')).body as { teams: { cadets: { id: number; marks: Record<string, { data: Record<string, string>; synced?: boolean }> }[] }[] };
      const sq = board.teams.flatMap((t) => t.cadets).find((k) => k.id === ids['אביב'])!.marks.experience_feedback;
      expect(sq).toMatchObject({ synced: true, data: { experience: 'מ"מ בתרגיל' } });
      expect(sq.data.main).toContain('הוביל בביטחון');
      const theirs = (await c.s2.get('/api/staff-checks')).body as typeof board;
      const seen = theirs.teams.flatMap((t) => t.cadets).find((k) => k.id === ids['אביב'])?.marks.experience_feedback;
      // whoever may not read the cadet's feedback in the experiences screen sees the square, not its content
      const canRead = ((await c.s2.get('/api/experiences')).body as { id: number; canSeeFeedback: boolean }[]).find((y) => y.id === x.id)?.canSeeFeedback ?? false;
      if (seen) expect(seen.data.main !== undefined).toBe(canRead);
      expect((await c.s1.del(`/api/takpatz/placements/${p.id}`)).status).toBe(200);
      expect((await mine()).map((y) => y.id)).toEqual([x.id]);
      // a broad one is a broad experience - over the half its weeks are in - and can be edited
      const b = (await place(c.s1, { cadetId: ids['אביב'], category: 'broad_company', label: 'תפקידן רוחב X', weekFrom: 1, weekTo: 4, status: 'final' })).body;
      const broad = (await mine()).find((y) => y.role === 'תפקידן רוחב X') as unknown as { id: number; kind: string; span: string };
      expect(broad).toMatchObject({ kind: 'broad', span: 'first_half' });
      expect((await c.s1.patch(`/api/experiences/${broad.id}`, { goals: 'להוביל' })).status).toBe(200);
      await c.s1.patch(`/api/takpatz/placements/${b.id}`, { weekFrom: 1, weekTo: 6 });
      expect((await mine()).find((y) => y.id === broad.id)).toMatchObject({ span: 'full' });
    } finally {
      for (const id of made) db().run('DELETE FROM weeks WHERE id = ?', id);
    }
  });
});
