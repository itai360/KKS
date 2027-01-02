// The branch's שבצ״ק table in Google (rosterSheet.ts): the cadets' status there follows the absences here, and the rest
// of it stays. The names are made up; Google is a function that keeps the table.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dayInTitle, isHere, isOver, rosterText, type RosterSheetStatus } from '../../shared/rosterSheet';
import { clock } from '../src/core';
import { db } from '../src/db';
import { seal } from '../src/gcalSync';
import { setSheetFetch } from '../src/gradeSheet';
import { lookAtRosterSheet, resetRosterSheet, rosterSheetSettled } from '../src/rosterSheet';
import { at, NOW, setup, type Ctx } from './helpers';

const FILE = 'ROSTER_SHEET_TEST_0123456789012345';
const URL_ = `https://docs.google.com/spreadsheets/d/${FILE}/edit?usp=drivesdk`;
const HEAD = ['מס״ד', 'שם מלא', 'סטטוס', 'קבוצה', 'תפקיד / הערה'];

let c: Ctx;
const id: Record<string, number> = {};
/** the table as it is in Google now */
let file: { name: string; mimeType: string; canEdit: boolean; tabs: { title: string; rows: (string | number)[][] }[] };
let calls: string[] = [];
let down: Response | null = null;

const colAt = (s: string) => [...s].reduce((n, x) => n * 26 + x.charCodeAt(0) - 64, 0) - 1;
async function google(raw: string, init?: RequestInit): Promise<Response> {
  const url = new URL(raw);
  const method = init?.method ?? 'GET';
  if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'access', refresh_token: 'refresh', expires_in: 3600, scope: 'openid email https://www.googleapis.com/auth/drive' });
  calls.push(`${method} ${decodeURIComponent(url.pathname).split('/').at(-1)}`);
  if (down) return down.clone();
  const api = `/v4/spreadsheets/${FILE}`;
  if (url.pathname === `/drive/v3/files/${FILE}`) return Response.json({ id: FILE, name: file.name, mimeType: file.mimeType, capabilities: { canEdit: file.canEdit } });
  if (url.pathname === api) return Response.json({ sheets: file.tabs.map((t, i) => ({ properties: { sheetId: i + 10, title: t.title } })) });
  if (url.pathname === `${api}/values:batchGet`)
    return Response.json({ valueRanges: url.searchParams.getAll('ranges').map((r) => ({ values: file.tabs.find((t) => `'${t.title}'` === r)!.rows })) });
  const body = JSON.parse(String(init?.body ?? '{}'));
  if (url.pathname === `${api}/values:batchUpdate`) {
    expect(body.valueInputOption).toBe('RAW');
    for (const d of body.data as { range: string; values: string[][] }[]) {
      const [, title, col, line] = /^'(.+)'!([A-Z]+)(\d+)$/.exec(d.range)!;
      file.tabs.find((t) => t.title === title)!.rows[Number(line) - 1][colAt(col)] = d.values[0][0];
    }
    return Response.json({});
  }
  if (url.pathname === `${api}:batchUpdate`) {
    for (const r of body.requests) {
      const at = (r.insertDimension ?? r.deleteDimension)?.range ?? r.updateCells.range;
      const rows = file.tabs[at.sheetId - 10].rows;
      if (r.insertDimension) rows.splice(at.startIndex, 0, ...Array.from({ length: at.endIndex - at.startIndex }, () => []));
      else if (r.deleteDimension) rows.splice(at.startIndex, at.endIndex - at.startIndex);
      else
        r.updateCells.rows.forEach((x: { values: { userEnteredValue: { stringValue?: string; numberValue?: number } }[] }, i: number) =>
          x.values.forEach((v, j) => (rows[at.startRowIndex + i][at.startColumnIndex + j] = (v.userEnteredValue.stringValue ?? v.userEnteredValue.numberValue)!)),
        );
    }
    return Response.json({});
  }
  return new Response('no such address', { status: 404 });
}

/** the status of each name in the course's tab */
const statuses = () => Object.fromEntries(file.tabs[1].rows.slice(2).map((r) => [r[1], r[2]]));
const put = (name: string, status: string) => void (file.tabs[1].rows.find((r) => r[1] === name)![2] = status);
const summaryOf = (label: string) => file.tabs[2].rows.filter((r) => r[0] === label).map((r) => [r[1], r[2]]);
const link = async () => (await c.cmd.put('/api/roster-sheet', { url: URL_ })).body as RosterSheetStatus;
const now = async () => (await c.cmd.post('/api/roster-sheet/now')).body as RosterSheetStatus;
const connect = () => db().run("INSERT INTO grade_sheet(id, refresh_token, email) VALUES (1, ?, 'editor@example.test') ON CONFLICT(id) DO UPDATE SET refresh_token = excluded.refresh_token", seal('refresh'));
const absent = async (who: string, startDate: string, endDate: string, kind = 'hatzach', note = '') => {
  const r = await c.s1.post('/api/cadet-absences', { cadetId: id[who], startDate, endDate, kind, note });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  await rosterSheetSettled();
  return r.body.absence.id as number;
};

beforeEach(async () => {
  vi.stubEnv('GOOGLE_CLIENT_ID', 'test-client');
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'test-secret');
  c = await setup();
  resetRosterSheet();
  const team = (await c.cmd.post('/api/teams', { name: 'צוות 1', commanderId: c.ids.s1 })).body[0].id;
  for (const [key, firstName, lastName] of [['noa', 'נועה', 'כהן'], ['ido', 'עידו', 'לוי'], ['gal', 'גל', 'בר-און'], ['tom', 'תום', 'שחר']])
    id[key] = (await c.cmd.post('/api/cadets', { firstName, lastName, teamId: team })).body.cadet.id;
  file = {
    name: 'שבצק ענף שבת 3.10',
    mimeType: 'application/vnd.google-apps.spreadsheet',
    canEdit: true,
    tabs: [
      // another course's: one of the same name there is not ours
      { title: 'קורס אחר', rows: [['שבצק ענף שבת 3.10 - קורס אחר'], HEAD, [1, 'נועה כהן', 'בבית', 'צוערים'], [2, 'אלה דור', 'בבית', 'צוערים'], [3, 'רז גל', 'הצח', 'צוערים']] },
      {
        title: 'קק״ס',
        rows: [
          ['שבצק ענף שבת 3.10 - קק״ס'],
          HEAD,
          [1, 'מפקד כלשהו', 'נופש בחיפה', 'סגל'],
          [2, 'נועה כהן', 'בבית', 'צוות 1'],
          [3, 'עידו יונתן לוי', 'בבית', 'צוות 1'],
          [4, 'גל בר און', 'בבית', 'צוות 1'],
          [5, 'תום שחר', 'בבית', 'צוות 1'],
        ],
      },
      { title: 'סיכום', rows: [['סיכום שבצק ענף שבת 3.10'], ['גיליון / שיוך', 'סטטוס', 'כמות'], ['קורס אחר', 'בבית', 2], ['קק״ס', 'בבית', 4], ['קק״ס', 'נופש בחיפה', 1], ['סה״כ', '', 8]] },
    ],
  };
  calls = [];
  down = null;
  setSheetFetch(google);
});
afterEach(async () => {
  await rosterSheetSettled();
  resetRosterSheet();
  setSheetFetch(null);
  clock.set(NOW);
  vi.unstubAllEnvs();
});

describe('what the table is told, and what it says', () => {
  it('a status by the absences of the day', () => {
    const a = (kind: 'b' | 'hatzach' | 'other', startDate: string, endDate: string, note = '') => ({ kind, note, startDate, endDate });
    expect(rosterText([a('hatzach', '2026-10-01', '2026-10-08')], '2026-10-03')).toBe('הצ״ח, עד 8.10');
    expect(rosterText([a('hatzach', '2026-10-04', '2026-10-08')], '2026-10-03')).toBeNull();
    expect(rosterText([a('b', '2026-10-01', '2026-10-03'), a('other', '2026-10-03', '2026-10-05', 'אירוע משפחתי')], '2026-10-03')).toBe('ב׳ + אירוע משפחתי, עד 5.10');
  });
  it('the day in its title', () => {
    expect(dayInTitle('שבצק ענף מפקדים שבת 2.1', '2026-12-30')).toBe('2027-01-02');
    expect(dayInTitle('שבת 31.12', '2027-01-02')).toBe('2026-12-31');
    expect(dayInTitle('סופ״ש 8.1-9.1', '2027-01-02')).toBe('2027-01-09');
    expect(dayInTitle('9/1/27', '2026-06-01')).toBe('2027-01-09');
    expect(dayInTitle('שבצ״ק 45.13 גרסה 30.2', '2027-01-02')).toBe('');
    expect(dayInTitle('שבצ״ק שוטף', '2027-01-02')).toBe('');
  });
  it('here, and over', () => {
    expect(['בבית', 'נוכחת', 'נוכח בבסיס'].map(isHere)).toEqual([true, true, true]);
    expect(['גימלים בבית', 'הצח', 'ביתר'].map(isHere)).toEqual([false, false, false]);
    expect(isOver('הצ״ח, עד 2.10', '2026-10-03')).toBe(true);
    expect(isOver('הצ״ח, עד 3.10', '2026-10-03')).toBe(false);
    expect(isOver('הצ״ח', '2026-10-03')).toBe(false);
  });
});

describe("the branch's שבצ״ק table", () => {
  it('linked before an account is connected: it waits - then, back from Google, it can be brought up to date', async () => {
    await absent('noa', '2026-10-01', '2026-10-08');
    expect(await link()).toMatchObject({ url: URL_, connected: false, available: true, error: '' });
    expect(calls).toEqual([]);
    const { url } = (await c.cmd.post('/api/roster-sheet/connect')).body as { url: string };
    const back = await c.cmd.get(`/api/google/drive/callback?code=abc&state=${new URL(url).searchParams.get('state')}`);
    expect([back.status, back.headers.location]).toEqual([303, '/overview?roster=ok']);
    expect(await now()).toMatchObject({ connected: true, error: '' });
    expect(statuses()).toMatchObject({ 'נועה כהן': 'הצ״ח, עד 8.10', 'עידו יונתן לוי': 'בבית' });
  });

  it('follows the absences: written as one is added, and back as the others when it is taken away - nobody else is touched', async () => {
    connect();
    expect(await link()).toMatchObject({ fileName: file.name, day: '2026-10-03', over: false, error: '', differs: [], noRow: [], unknown: [], updatedAt: null });
    const a = await absent('ido', '2026-10-01', '2026-10-08');
    await absent('gal', '2026-10-03', '2026-10-04', 'other', '=1+1');
    // after the table's day
    await absent('tom', '2026-10-04', '2026-10-06', 'b');
    expect(statuses()).toEqual({ 'מפקד כלשהו': 'נופש בחיפה', 'נועה כהן': 'בבית', 'עידו יונתן לוי': 'הצ״ח, עד 8.10', 'גל בר און': '=1+1, עד 4.10', 'תום שחר': 'בבית' });
    // the same name in another course's tab, and its lines in the summary, stay
    expect(file.tabs[0].rows[2][2]).toBe('בבית');
    expect(summaryOf('קק״ס')).toEqual([['=1+1, עד 4.10', 1], ['בבית', 2], ['הצ״ח, עד 8.10', 1], ['נופש בחיפה', 1]]);
    expect(summaryOf('קורס אחר')).toEqual([['בבית', 2]]);
    expect(file.tabs[2].rows.at(-1)).toEqual(['סה״כ', '', 8]);
    expect((await c.cmd.get('/api/roster-sheet')).body.updatedAt).not.toBeNull();

    expect((await c.s1.del(`/api/cadet-absences/${a}`)).status).toBe(200);
    await rosterSheetSettled();
    expect(statuses()['עידו יונתן לוי']).toBe('בבית');
    expect(summaryOf('קק״ס')).toEqual([['=1+1, עד 4.10', 1], ['בבית', 3], ['נופש בחיפה', 1]]);

    // nothing changed: nothing is written
    calls = [];
    await now();
    expect(calls.filter((x) => x.startsWith('POST'))).toEqual([]);
  });

  it('the app decides: what a person wrote for a cadet who is not away is written over, and told', async () => {
    connect();
    put('נועה כהן', 'גימלים');
    put('עידו יונתן לוי', 'הצ״ח, עד 1.10');
    put('גל בר און', '');
    put('תום שחר', 'נוכח בבסיס');
    file.tabs[1].rows.push([6, 'דן אחר', 'בבית', 'צוות 1']);
    await c.cmd.post('/api/cadets', { firstName: 'שיר', lastName: 'חדש' });
    const s = await link();
    expect(statuses()).toMatchObject({ 'מפקד כלשהו': 'נופש בחיפה', 'נועה כהן': 'בבית', 'עידו יונתן לוי': 'בבית', 'גל בר און': 'בבית', 'תום שחר': 'נוכח בבסיס' });
    expect(s).toMatchObject({ differs: [{ cadetId: id.noa, name: 'נועה כהן', text: 'גימלים', on: '2026-10-03' }], noRow: ['שיר חדש'], unknown: ['דן אחר'] });
    // told until the absence is added - though the table no longer says it, and the link is pasted again
    expect((await now()).differs).toHaveLength(1);
    expect((await link()).differs).toHaveLength(1);
    await absent('noa', '2026-10-01', '2026-10-05', 'g');
    expect(statuses()['נועה כהן']).toBe('ג׳, עד 5.10');
    expect((await now()).differs).toEqual([]);
  });

  it('in the background too - kept for the commander first, and written over the next time', async () => {
    connect();
    await link();
    put('נועה כהן', 'בחו״ל');
    const look = async () => {
      lookAtRosterSheet(0);
      await rosterSheetSettled();
    };
    await look();
    expect(statuses()['נועה כהן']).toBe('בחו״ל');
    expect((await c.cmd.get('/api/roster-sheet')).body.differs).toMatchObject([{ name: 'נועה כהן', text: 'בחו״ל' }]);
    await look();
    expect(statuses()['נועה כהן']).toBe('בבית');
    expect((await c.cmd.get('/api/roster-sheet')).body.differs).toHaveLength(1);
    // the table of the next weekend starts clean
    file.name = 'שבצק ענף שבת 10.10';
    expect((await now()).differs).toEqual([]);
  });

  it('an empty table: at home on a weekend out, present on one the company stays in', async () => {
    connect();
    const empty = () => file.tabs[1].rows.slice(3).forEach((r) => (r[2] = ''));
    empty();
    await link();
    expect(statuses()['נועה כהן']).toBe('בבית');
    expect((await c.cmd.post('/api/events', { title: 'סוגרים שבת', date: '2026-10-02', startTime: '08:00', endTime: '20:00' })).status).toBe(200);
    empty();
    await now();
    expect(statuses()['נועה כהן']).toBe('נוכח');
  });

  it('once its day is over it stays as it was - and a new name brings it back', async () => {
    connect();
    await link();
    clock.set(new Date(at('2026-10-04', '10:00')));
    await absent('noa', '2026-10-04', '2026-10-12');
    expect(statuses()['נועה כהן']).toBe('בבית');
    expect(await now()).toMatchObject({ day: '2026-10-03', over: true });
    file.name = 'שבצק ענף שבת 10.10';
    expect(await now()).toMatchObject({ day: '2026-10-10', over: false });
    expect(statuses()['נועה כהן']).toBe('הצ״ח, עד 12.10');
  });

  it('what is wrong is said, and the absence is kept all the same', async () => {
    connect();
    file.canEdit = false;
    expect((await link()).error).toContain('אין הרשאת עריכה');
    file.canEdit = true;
    expect((await now()).error).toBe('');
    file.mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    expect((await now()).error).toContain('אינו Google Sheets');
    file.mimeType = 'application/vnd.google-apps.spreadsheet';
    down = Response.json({ error: { status: 'PERMISSION_DENIED', details: [{ reason: 'SERVICE_DISABLED' }] } }, { status: 403 });
    expect((await now()).error).toContain('Google Sheets API');
    await absent('noa', '2026-10-01', '2026-10-08');
    down = null;
    lookAtRosterSheet(0);
    await rosterSheetSettled();
    expect(statuses()['נועה כהן']).toBe('הצ״ח, עד 8.10');
    file.tabs.splice(1, 1);
    expect((await now()).error).toContain('לא נמצאה בטבלה לשונית');
    expect((await c.cmd.put('/api/roster-sheet', { url: 'לא קישור' })).status).toBe(400);
    expect((await c.cmd.put('/api/roster-sheet', { url: '' })).body).toMatchObject({ url: '', error: '', connected: true });
  });

  it("the commander's alone", async () => {
    for (const ask of [() => c.s1.get('/api/roster-sheet'), () => c.s1.put('/api/roster-sheet', { url: URL_ }), () => c.s1.post('/api/roster-sheet/now'), () => c.s1.post('/api/roster-sheet/connect')]) expect((await ask()).status).toBe(403);
  });
});
