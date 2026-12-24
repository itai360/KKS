// The grade sheet read live (gradeLive.ts): what is typed into it comes into the evaluation files, only what
// changed in it, and nothing typed in the app is undone. The names and numbers here are made up; Google is a
// function that answers with the sheet as it is now.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EvaluationChange, EvaluationFile, GradeLiveStatus, GradesBoard } from '../../shared/types';
import { db } from '../src/db';
import { gradeSheetSettled, lookAtGradeSheet, resetGradeLive } from '../src/gradeLive';
import { setSheetFetcher } from '../src/sheets';
import { setup, type Ctx } from './helpers';

const URL_ = 'https://docs.google.com/spreadsheets/d/LIVE_SHEET_TEST_0123456789/edit?usp=sharing';
const HEAD = ['צוות', 'מספר אישי', 'שם פרטי', 'שם משפחה', 'פ"א מפ', 'כש"ג פתיחה', 'ציון מקראות', 'ציון חש"צ', 'ציון סופי'];
let c: Ctx;
let a = 0;
let b = 0;
/** the sheet as it is in Google now - or why it does not open */
let sheet: string[][] = [];
let shared = true;
let reads = 0;

beforeEach(async () => {
  c = await setup();
  resetGradeLive();
  shared = true;
  reads = 0;
  const team = (await c.cmd.post('/api/teams', { name: 'צוות 1', commanderId: c.ids.s1 })).body[0].id;
  a = (await c.cmd.post('/api/cadets', { firstName: 'נועה', lastName: 'כהן', personalNumber: '1000001', teamId: team })).body.cadet.id;
  b = (await c.cmd.post('/api/cadets', { firstName: 'עידו', lastName: 'לוי', personalNumber: '1000002', teamId: team })).body.cadet.id;
  sheet = [HEAD, ['אלון'], ['1', '1000001', 'נועה', 'כהן', '', '', '', '', ''], ['2', '1000002', 'עידו', 'לוי', '', '', '', '', '']];
  setSheetFetcher(async () => {
    reads++;
    if (!shared) return new Response('<html>sign in</html>', { headers: { 'content-type': 'text/html' } });
    const csv = sheet.map((r) => r.map((x) => `"${x.replace(/"/g, '""')}"`).join(',')).join('\n');
    return new Response(csv, { headers: { 'content-type': 'text/csv', 'content-disposition': "attachment; filename*=UTF-8''grades.xlsx" } });
  });
});
afterEach(async () => {
  await gradeSheetSettled();
  resetGradeLive();
  setSheetFetcher(async () => new Response('', { status: 404 }));
});

const type = (row: 'a' | 'b', column: string, value: string) => void (sheet[row === 'a' ? 2 : 3][HEAD.indexOf(column)] = value);
const link = async () => (await c.cmd.put('/api/grades/live', { url: URL_ })).body as GradeLiveStatus;
const now = async () => (await c.cmd.post('/api/grades/live/read')).body as GradeLiveStatus;
const exams = async (id: number) => ((await c.cmd.get(`/api/evaluations/${id}`)).body as EvaluationFile).exams;
const board = async () => (await c.cmd.get('/api/grades')).body as GradesBoard;
const history = async (id: number) => (await c.cmd.get(`/api/evaluations/${id}/history`)).body as EvaluationChange[];
/** a moment on: a reading starts after the one before it */
const tick = () => new Promise((r) => setTimeout(r, 3));

describe('the grade sheet read live', () => {
  it('a grade typed into the sheet comes into the file, told as the sheet\'s; one changed there changes, one erased goes', async () => {
    type('a', 'כש"ג פתיחה', '85');
    const s = await link();
    expect(s).toMatchObject({ on: true, error: '', url: URL_, fileName: 'grades', missing: [], differs: [], canManage: true });
    expect(s.updatedAt).not.toBeNull();
    expect((await exams(a)).fitBaseScore).toBe(85);

    // the next readings: a grade of a field, a grade of the course's own, the talk's V
    await tick();
    type('a', 'כש"ג פתיחה', '88');
    type('b', 'ציון מקראות', '92.5');
    type('b', 'ציון חש"צ', '100');
    type('b', 'פ"א מפ', 'V');
    await now();
    expect((await exams(a)).fitBaseScore).toBe(88);
    expect((await exams(b)).readingsA).toBe(92.5);
    let g = await board();
    const own = g.items.find((i) => i.name === 'ציון חש"צ')!;
    expect(g.rows.find((r) => r.cadetId === b)).toMatchObject({ grades: { [own.id]: 100 }, checks: { company_talk: { byName: '' } } });
    expect((await history(a)).map((h) => [h.userName, h.oldValue, h.newValue])).toEqual([
      ['גליון הציונים', '85', '88'],
      ['גליון הציונים', null, '85'],
    ]);

    await tick();
    type('b', 'ציון חש"צ', '');
    type('b', 'פ"א מפ', '');
    await now();
    g = await board();
    expect(g.rows.find((r) => r.cadetId === b)!.grades[own.id] ?? null).toBeNull();
    // a talk that was held stays marked: it is cleared in the tracking
    expect(g.rows.find((r) => r.cadetId === b)!.checks.company_talk).toBeTruthy();
    // one line in the activity for all of it
    expect(db().all<{ text: string }>("SELECT text FROM activity WHERE action = 'grades_live'").map((x) => x.text)).toEqual(['מגליון הציונים: 4 ציונים עודכנו, 1 נמחקו, 1 שיחות סומנו במעקב על צוערים']);
  });

  it('the first reading replaces nothing: it fills what is empty and tells which grades differ - the commander takes them', async () => {
    await c.cmd.patch(`/api/evaluations/${a}`, { changes: { fitBaseScore: 70 } });
    expect((await exams(a)).fitBaseScore).toBe(70);
    type('a', 'כש"ג פתיחה', '85');
    type('b', 'כש"ג פתיחה', '90');
    const s = await link();
    expect((await exams(a)).fitBaseScore).toBe(70);
    expect((await exams(b)).fitBaseScore).toBe(90);
    expect(s.differs).toEqual([expect.objectContaining({ cadetId: a, name: 'נועה כהן', here: '70', sheet: '85' })]);
    // the staff see that it is live, not whose grades differ nor the link
    expect((await c.s1.get('/api/grades/live')).body).toMatchObject({ on: true, canManage: false, url: '', differs: [], missing: [] });
    expect((await c.s1.post('/api/grades/live/take')).status).toBe(403);
    expect((await c.cmd.post('/api/grades/live/take')).body).toMatchObject({ taken: 1, live: { differs: [] } });
    expect((await exams(a)).fitBaseScore).toBe(85);
  });

  it('a grade changed in the app stays while its cell in the sheet does; typed anew in the sheet, the sheet\'s', async () => {
    type('a', 'כש"ג פתיחה', '85');
    await link();
    await c.cmd.patch(`/api/evaluations/${a}`, { changes: { fitBaseScore: 60 } });
    await tick();
    type('b', 'כש"ג פתיחה', '77');
    const s = await now();
    expect((await exams(a)).fitBaseScore).toBe(60);
    expect((await exams(b)).fitBaseScore).toBe(77);
    expect(s.differs).toEqual([expect.objectContaining({ cadetId: a, here: '60', sheet: '85' })]);
    // erased in the sheet: the app's own grade is not the sheet's to erase
    await tick();
    type('a', 'כש"ג פתיחה', '');
    await now();
    expect((await exams(a)).fitBaseScore).toBe(60);
    await tick();
    type('a', 'כש"ג פתיחה', '86');
    await now();
    expect((await exams(a)).fitBaseScore).toBe(86);
  });

  it('nothing is written when nothing changed in the sheet', async () => {
    type('a', 'כש"ג פתיחה', '85');
    await link();
    await now();
    const changes = () => db().get<{ n: number }>('SELECT total_changes() AS n')!.n;
    const before = changes();
    await tick();
    lookAtGradeSheet(0);
    await gradeSheetSettled();
    expect(reads).toBe(3);
    expect(changes()).toBe(before);
  });

  it('read beside the requests while the grades screen is open - at most once in a few seconds', async () => {
    await link();
    expect(reads).toBe(1);
    await c.cmd.get('/api/grades');
    await gradeSheetSettled();
    expect(reads).toBe(1); // read a moment ago
    resetGradeLive();
    type('a', 'ציון מקראות', '81');
    await tick();
    await c.cmd.get('/api/grades');
    await gradeSheetSettled();
    expect(reads).toBe(2);
    expect((await exams(a)).readingsA).toBe(81);
    // turned off: not read, and what came stays
    expect((await c.cmd.put('/api/grades/live', { on: false })).body).toMatchObject({ on: false });
    lookAtGradeSheet(0);
    await gradeSheetSettled();
    expect(reads).toBe(2);
    expect((await exams(a)).readingsA).toBe(81);
  });

  it('says what did not come in: rows of no cadet, cells that are no grade - and empties nothing with a sheet emptied', async () => {
    sheet.push(['3', '1999999', 'מישהו', 'אחר', '', '80', '', '', '']);
    type('a', 'כש"ג פתיחה', 'פטור');
    type('b', 'כש"ג פתיחה', '850');
    type('a', 'ציון סופי', '#DIV/0!');
    const s = await link();
    expect(s.missing).toEqual(['מישהו אחר']);
    expect(s.unread).toEqual([
      { name: 'נועה כהן', column: 'כש"ג פתיחה', text: 'פטור' },
      { name: 'עידו לוי', column: 'כש"ג פתיחה', text: '850' },
    ]);
    // a whole sheet's worth of cells gone at once
    for (let i = 0; i < 12; i++) {
      const pn = String(2000000 + i);
      await c.cmd.post('/api/cadets', { firstName: `פלוני${i}`, lastName: 'בדיקה', personalNumber: pn });
      sheet.push([String(i), pn, `פלוני${i}`, 'בדיקה', '', '75', '', '', '']);
    }
    await tick();
    await now();
    const filled = async () => (await board()).rows.filter((r) => r.exams.fitBaseScore === 75).length;
    expect(await filled()).toBe(12);
    for (const r of sheet.slice(5)) r[5] = '';
    await tick();
    await now();
    expect(await filled()).toBe(12);
  });

  it('a sheet that does not open: said to the commander, the grades as they were - and right again when it does', async () => {
    type('a', 'כש"ג פתיחה', '85');
    await link();
    shared = false;
    await tick();
    // now and then a reading fails: not a word at once
    lookAtGradeSheet(0);
    await gradeSheetSettled();
    expect((await c.cmd.get('/api/grades/live')).body.error).toBe('');
    expect((await now()).error).toContain('הגליון לא נפתח לקריאה');
    expect((await exams(a)).fitBaseScore).toBe(85);
    shared = true;
    await tick();
    expect((await now()).error).toBe('');
  });

  it('a reading from before the app wrote into the sheet is not put in', async () => {
    await link();
    db().run('UPDATE grade_sheet SET live_wrote = ? WHERE id = 1', new Date().toISOString());
    type('a', 'כש"ג פתיחה', '85');
    await now();
    expect((await exams(a)).fitBaseScore).toBeNull();
    db().run('UPDATE grade_sheet SET live_wrote = ? WHERE id = 1', new Date(Date.now() - 5000).toISOString());
    await tick();
    await now();
    expect((await exams(a)).fitBaseScore).toBe(85);
  });

  it('a column chosen not to come in an import does not come live either; another sheet starts anew', async () => {
    const rows = [[...HEAD, 'מספר נעל'], ['1', '1000001', 'נועה', 'כהן', '', '', '', '', '', '42']];
    await c.cmd.post('/api/evaluations/grades/import', { rows, mapping: { 9: 'skip' } });
    sheet = rows;
    await link();
    expect((await board()).items).toEqual([]);
    expect(db().get<{ n: number }>('SELECT count(*) AS n FROM grade_sheet_cells')!.n).toBe(0);
    sheet = [HEAD, ['1', '1000001', 'נועה', 'כהן', '', '64', '', '', '']];
    await tick();
    await now();
    expect(db().get<{ n: number }>('SELECT count(*) AS n FROM grade_sheet_cells')!.n).toBe(1);
    await c.cmd.put('/api/grade-sheet', { url: 'https://docs.google.com/spreadsheets/d/ANOTHER_SHEET_0123456789/edit' });
    expect(db().get<{ n: number }>('SELECT count(*) AS n FROM grade_sheet_cells')!.n).toBe(0);
  });
});
