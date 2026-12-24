// Grades from the course's grade sheet: matching cadets, what goes where, seeing it before importing,
// the history of every change, and that an empty cell never erases a grade. The names and numbers
// here are made up.

import { beforeEach, describe, expect, it } from 'vitest';
import type { EvaluationChange, EvaluationFile, ExamSheet, GradesBoard } from '../../shared/types';
import { GRADE_SHEET_LAYOUT } from '../../shared/evaluation';
import { db } from '../src/db';
import { sheetNamesOf } from '../src/gradeLayout';
import { runTime } from '../src/grades';
import { locate } from '../src/xlsxPatch';
import { setup, staffMay, type Ctx } from './helpers';

let c: Ctx;
let a = 0;
let b = 0;

beforeEach(async () => {
  c = await setup();
  const team = (await c.cmd.post('/api/teams', { name: 'צוות 1', commanderId: c.ids.s1 })).body[0].id;
  a = (await c.cmd.post('/api/cadets', { firstName: 'נועה', lastName: 'כהן', personalNumber: '1000001', teamId: team })).body.cadet.id;
  b = (await c.cmd.post('/api/cadets', { firstName: 'עידו', lastName: 'לוי', personalNumber: '', teamId: team })).body.cadet.id;
});

// the sheet's layout: a header, a team's title row, a row per cadet
const sheet = (rowsA: string[], rowsB: string[]) => [
  ['צוות', 'מספר אישי', 'שם משפחה', 'שם פרטי', 'פ"א מפ', 'כש"ג פתיחה', 'כש"ג אמצע', 'ציון מקראות', 'ציון חש"צ', 'מבחן 1', 'ציון סופי'],
  ['אלון', '', '', '', '', '', '', '', '', '', ''],
  ['1.0', '1000001.0', 'כהן', 'נועה', 'V', ...rowsA],
  ['2.0', '', 'לוי', 'עידו', 'V', ...rowsB], // found by name
  ['3.0', '1999999.0', 'אחר', 'מישהו', 'V', '80', '', '', '', '', ''], // not in the course
];
const file = async (id: number) => (await c.cmd.get(`/api/evaluations/${id}`)).body as EvaluationFile;

describe('the grade sheet', () => {
  it('shows what goes where before anything is written - for the course commander only', async () => {
    const rows = sheet(['85.0', '', '92', '100', '120', '88.5'], ['70', '', '', '95', '', '']);
    await staffMay(c, { imports: false });
    expect((await c.s1.post('/api/evaluations/grades/preview', { rows })).status).toBe(403);
    const p = (await c.cmd.post('/api/evaluations/grades/preview', { rows })).body;
    expect(p.headerRow).toBe(1);
    expect(Object.fromEntries(p.columns.map((x: { header: string; target: string }) => [x.header, x.target]))).toEqual({
      'פ"א מפ': 'skip',
      'כש"ג פתיחה': 'fitBaseScore',
      'כש"ג אמצע': 'midFitScore',
      'ציון מקראות': 'readingsA',
      'ציון חש"צ': 'new',
      'מבחן 1': 'midA',
      'ציון סופי': 'new',
    });
    const col = (h: string) => p.columns.find((x: { header: string }) => x.header === h);
    // not a grade: its marks (V) are of the company commander's talk, in "מעקב על צוערים"
    expect(col('פ"א מפ')).toMatchObject({ values: 0, other: 0, check: { key: 'company_talk', marks: 2, adds: 2 } });
    expect(col('מבחן 1')).toMatchObject({ values: 0, outOfRange: 1 });
    expect(p.rows.map((r: { cadetId: number | null }) => r.cadetId)).toEqual([a, b, null]);
    // nothing written yet
    expect((await file(a)).exams.fitBaseScore).toBeNull();
  });

  it('imports into each cadet\'s file, with the tests and grades it needs, every change in the history', async () => {
    const rows = sheet(['85.0', '', '92', '100', '61', '88.5'], ['70', '', '', '95', '', '']);
    const r = (await c.cmd.post('/api/evaluations/grades/import', { rows })).body;
    expect(r).toMatchObject({ cadets: 2, set: 7, replaced: 0, unmatched: 1 });
    const fa = await file(a);
    expect(fa.exams).toMatchObject({ fitBaseScore: 85, readingsA: 92, midA: 61, midFitScore: null });
    expect(fa.tests).toContain('midExam'); // the mid exam came with its grade
    expect(fa.grades.map((g) => [g.name, g.value])).toEqual([
      ['ציון חש"צ', 100],
      ['ציון סופי', 88.5],
    ]);
    expect((await file(b)).grades.map((g) => g.value)).toEqual([95, null]);
    const history = (await c.cmd.get(`/api/evaluations/${a}/history`)).body as EvaluationChange[];
    expect(history.map((h) => h.label)).toEqual(expect.arrayContaining(['כושר גופני סף - ציון כש"ג', 'ציון: ציון חש"צ', 'מבחן אמצע - מועד א׳']));
    // the team commander sees them in the file, and can correct one
    const id = fa.grades[0].id;
    expect((await c.s1.patch(`/api/evaluations/${a}`, { changes: { [`grade:${id}`]: 98 }, base: { [`grade:${id}`]: 100 } })).status).toBe(200);
    expect((await c.s1.patch(`/api/evaluations/${a}`, { changes: { [`grade:${id}`]: 97 }, base: { [`grade:${id}`]: 100 } })).status).toBe(409);
    expect((await c.s1.patch(`/api/evaluations/${a}`, { changes: { [`grade:${id}`]: 101 } })).status).toBe(400);
  });

  it('the next sheet adds what is new; an empty cell erases nothing; a different grade is kept unless asked', async () => {
    await c.cmd.post('/api/evaluations/grades/import', { rows: sheet(['85', '', '92', '100', '', ''], ['70', '', '', '', '', '']) });
    // after the mid fitness test: the threshold column changed for one cadet, the readings column is empty
    const next = sheet(['86', '77', '', '100', '', ''], ['70', '81', '', '', '', '']);
    const p = (await c.cmd.post('/api/evaluations/grades/preview', { rows: next })).body;
    expect(p.columns.find((x: { header: string }) => x.header === 'כש"ג פתיחה')).toMatchObject({ values: 2, changes: 1, same: 1, changed: [{ cadetId: a, name: 'נועה כהן', before: 85, after: 86 }] });
    expect((await c.cmd.post('/api/evaluations/grades/import', { rows: next })).body).toMatchObject({ set: 2, kept: 1, unchanged: 2 });
    expect((await file(a)).exams).toMatchObject({ fitBaseScore: 85, midFitScore: 77, readingsA: 92 });
    expect((await c.cmd.post('/api/evaluations/grades/import', { rows: next, overwrite: true })).body).toMatchObject({ set: 1, replaced: 1, unchanged: 4 });
    expect((await file(a)).exams.fitBaseScore).toBe(86);
  });

  it('a column can go elsewhere, never two to one place; a grade nobody has can be taken away', async () => {
    const rows = sheet(['85', '', '92', '100', '', ''], ['', '', '', '', '', '']);
    const twice = await c.cmd.post('/api/evaluations/grades/preview', { rows, mapping: { 7: 'fitBaseScore' } });
    expect(twice.body.error).toContain('שתי עמודות');
    const moved = (await c.cmd.post('/api/evaluations/grades/import', { rows, mapping: { 7: 'readingsB', 8: 'skip' } })).body;
    expect(moved.set).toBe(2);
    expect((await file(a)).exams).toMatchObject({ readingsA: null, readingsB: 92 });
    expect((await file(a)).grades).toEqual([]);
    const unused = db().run("INSERT INTO grade_items(name, created_at) VALUES ('ציון ניסיון', '2026-10-05T08:00:00.000Z')").id;
    expect((await file(a)).grades).toEqual([{ id: unused, name: 'ציון ניסיון', value: null, removable: true }]);
    expect((await c.s1.del(`/api/evaluations/grade-items/${unused}`)).status).toBe(403);
    expect((await c.cmd.del(`/api/evaluations/grade-items/${unused}`)).status).toBe(200);
    expect((await file(a)).grades).toEqual([]);
  });
});

describe('grades for every cadet at once', () => {
  it("shows a test's fields for every cadet, and writes what was typed into each file", async () => {
    const s = (await c.cmd.get('/api/evaluations/sheet/fitMid')).body as ExamSheet;
    expect(s.fields).toEqual(['midRunResult', 'midRunScore', 'midPushups', 'midPushupsScore', 'midFitScore']);
    expect(s.rows.map((r) => r.fullName).sort()).toEqual(['נועה כהן', 'עידו לוי'].sort());
    const r = await c.cmd.post('/api/evaluations/sheet', {
      test: 'fitMid',
      rows: [
        { cadetId: a, changes: { midRunResult: '10:45', midRunScore: 88, midPushups: 40, midPushupsScore: 92.5, midFitScore: 90 }, base: { midRunResult: null } },
        { cadetId: b, changes: { midFitScore: 71 } },
      ],
    });
    expect(r.body).toMatchObject({ cadets: 2 });
    const fa = await file(a);
    expect(fa.exams).toMatchObject({ midRunResult: '10:45', midRunScore: 88, midPushups: 40, midPushupsScore: 92.5, midFitScore: 90 });
    // the test is in the files of the course from now on
    expect(fa.tests).toContain('fitMid');
    expect((await file(b)).exams.midFitScore).toBe(71);
    const history = (await c.cmd.get(`/api/evaluations/${a}/history`)).body as EvaluationChange[];
    expect(history.map((h) => h.label)).toEqual(expect.arrayContaining(['כושר גופני אמצע - ציון כש"ג', 'כושר גופני אמצע - תוצאת ריצה']));
    // emptied: the grade goes out of the file
    await c.cmd.post('/api/evaluations/sheet', { test: 'fitMid', rows: [{ cadetId: b, changes: { midFitScore: null } }] });
    expect((await file(b)).exams.midFitScore).toBeNull();
  });

  it('writes all of it or none of it, and only into the files its user may open', async () => {
    const bad = await c.cmd.post('/api/evaluations/sheet', {
      test: 'readings',
      rows: [
        { cadetId: a, changes: { readingsA: 90 } },
        { cadetId: b, changes: { readingsA: 120 } },
      ],
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toContain('עידו לוי');
    expect((await file(a)).exams.readingsA).toBeNull();
    // a field of another test is not taken
    expect((await c.cmd.post('/api/evaluations/sheet', { test: 'readings', rows: [{ cadetId: a, changes: { finalA: 90 } }] })).status).toBe(400);
    // a team commander of another team sees no one and writes nothing
    expect(((await c.s2.get('/api/evaluations/sheet/readings')).body as ExamSheet).rows).toEqual([]);
    expect((await c.s2.post('/api/evaluations/sheet', { test: 'readings', rows: [{ cadetId: a, changes: { readingsA: 90 } }] })).status).toBe(403);
    // the cadet's own team commander does
    expect((await c.s1.post('/api/evaluations/sheet', { test: 'readings', rows: [{ cadetId: a, changes: { readingsA: 90 } }] })).body).toMatchObject({ cadets: 1 });
  });

  it('lets the grade editors (the קה"ד) type in exam and fitness grades for every cadet - and nothing else in the file', async () => {
    // only the commander chooses them
    expect((await c.s2.patch('/api/settings', { gradeEditors: [c.ids.s2] })).status).toBe(403);
    expect((await c.cmd.patch('/api/settings', { gradeEditors: [c.ids.s2] })).status).toBe(200);
    const s = (await c.s2.get('/api/evaluations/sheet/fitBase')).body as ExamSheet;
    expect(s.rows.map((r) => r.fullName).sort()).toEqual(['נועה כהן', 'עידו לוי'].sort());
    expect((await c.s2.post('/api/evaluations/sheet', { test: 'readings', rows: [{ cadetId: a, changes: { readingsA: 85 } }] })).body).toMatchObject({ cadets: 1 });
    expect((await c.s2.patch(`/api/evaluations/${a}`, { changes: { readingsB: 70 } })).status).toBe(200);
    expect((await file(a)).exams).toMatchObject({ readingsA: 85, readingsB: 70 });
    // the rest of the file stays closed to them
    expect((await c.s2.get(`/api/evaluations/${a}`)).status).toBe(403);
    expect((await c.s2.patch(`/api/evaluations/${a}`, { changes: { city: 'חיפה' } })).status).toBe(403);
    expect((await c.s2.patch(`/api/evaluations/${a}`, { changes: { readingsA: 60, standing: 'risk' } })).status).toBe(403);
    expect((await c.s2.get('/api/evaluations')).body).toEqual([]);
    // taken off the list: no more
    await c.cmd.patch('/api/settings', { gradeEditors: [] });
    expect((await c.s2.post('/api/evaluations/sheet', { test: 'readings', rows: [{ cadetId: a, changes: { readingsA: 60 } }] })).status).toBe(403);
  });
});

describe('every grade on one screen', () => {
  it("shows the grades of the cadets its user may open - a grade editor's of every cadet", async () => {
    await c.cmd.post('/api/evaluations/sheet', { test: 'readings', rows: [{ cadetId: a, changes: { readingsA: 55, readingsB: 72 } }] });
    await c.cmd.post('/api/evaluations/sheet', { test: 'fitBase', rows: [{ cadetId: b, changes: { fitBaseScore: 88 } }] });
    const g = (await c.cmd.get('/api/grades')).body as GradesBoard;
    expect(g.tests).toEqual(['fitBase', 'readings']);
    expect(g.rows.find((r) => r.cadetId === a)!.exams).toMatchObject({ readingsA: 55, readingsB: 72 });
    expect(g.rows.find((r) => r.cadetId === b)!.exams.fitBaseScore).toBe(88);
    expect(g.rows.every((r) => r.canOpen)).toBe(true);
    // the team's commander sees them; another team's commander sees no one
    expect(((await c.s1.get('/api/grades')).body as GradesBoard).rows).toHaveLength(2);
    expect(((await c.s2.get('/api/grades')).body as GradesBoard).rows).toEqual([]);
    // a grade editor sees every cadet's grades, without opening their files
    await c.cmd.patch('/api/settings', { gradeEditors: [c.ids.s2] });
    const e = (await c.s2.get('/api/grades')).body as GradesBoard;
    expect(e.rows).toHaveLength(2);
    expect(e.rows.every((r) => !r.canOpen)).toBe(true);
    expect(e.canEnter).toBe(true);
  });
});

describe("the grades screen is the course's grade sheet", () => {
  // the course's sheet: a team's title row, then a cadet's number in the team, the personal number, the names apart
  const header = ['צוות', 'מספר אישי', 'שם פרטי', 'שם משפחה', 'פ"א מפ', 'כש"ג פתיחה', 'ציון מקראות', 'ציון חש"צ', 'מבחן 1', 'מבחן 2', 'ציון ספרא סייפא', 'ממוצע'];
  const board = async () => (await c.cmd.get('/api/grades')).body as GradesBoard;

  it('shows its columns in its order, by its names - those with no grades yet too', async () => {
    const g = await board();
    expect(g.layout.map((x) => x.header)).toEqual(GRADE_SHEET_LAYOUT);
    expect(Object.fromEntries(g.layout.map((x) => [x.header, x.target]))).toMatchObject({
      'פ"א מפ': null,
      'כש"ג פתיחה': 'fitBaseScore',
      'כש"ג אמצע': 'midFitScore',
      'כש"ג סוף': 'endFitScore',
      'ציון מקראות': 'readingsA',
      'ציון חש"צ': null,
      'מבחן 1': 'midA',
      'מבחן מסכם': 'finalA',
      'ציון סופי': null,
    });
    // the names apart, as the sheet has them
    expect(g.rows.find((r) => r.cadetId === a)).toMatchObject({ firstName: 'נועה', lastName: 'כהן', personalNumber: '1000001' });
  });

  it('an upload in its format fills in what is missing, keeps what is in - and a new column joins in its place', async () => {
    const first = [header, ['צוות 1 - אלון'], ['1', '1000001', 'נועה', 'כהן', '', '77', '98', '100', '', '', '', '91.7'], ['2', '', 'עידו', 'לוי', '', '', '75', '100', '', '', '', '87.5']];
    expect((await c.cmd.post('/api/evaluations/grades/import', { rows: first })).body).toMatchObject({ cadets: 2, set: 5, unmatched: 0 });
    let g = await board();
    const chatz = g.items.find((i) => i.name === 'ציון חש"צ')!.id;
    // the average of an exported sheet is not one more grade
    expect(g.items.map((i) => i.name)).toEqual(['ציון חש"צ']);
    // the course's order stays; "מבחן 2", still empty, right after "מבחן 1"; "ציון חש"צ" is where its grades went
    const order = [...GRADE_SHEET_LAYOUT.slice(0, 7), 'מבחן 2', ...GRADE_SHEET_LAYOUT.slice(7)];
    expect(g.layout.map((x) => x.header)).toEqual(order);
    expect(g.layout.find((x) => x.header === 'ציון חש"צ')!.target).toBe(`item:${chatz}`);
    expect(g.layout.find((x) => x.header === 'מבחן 2')!.target).toBeNull();

    // the completions: the opening fitness of one who missed it, the first exam - a grade already in stays
    const next = [header, ['צוות 1 - אלון'], ['1', '1000001', 'נועה', 'כהן', '', '78', '98', '100', '81', '', '', ''], ['2', '', 'עידו', 'לוי', '', '70', '75', '100', '64', '', '', '']];
    expect((await c.cmd.post('/api/evaluations/grades/import', { rows: next })).body).toMatchObject({ set: 3, kept: 1 });
    expect((await file(a)).exams).toMatchObject({ fitBaseScore: 77, readingsA: 98, midA: 81 });
    expect((await file(b)).exams).toMatchObject({ fitBaseScore: 70, readingsA: 75, midA: 64 });
    g = await board();
    expect(g.layout.map((x) => x.header)).toEqual(order);

    // "מבחן 2" comes in: a grade of its own, in its column
    const third = [header, ['צוות 1 - אלון'], ['1', '1000001', 'נועה', 'כהן', '', '', '', '', '', '90', '', '']];
    expect((await c.cmd.post('/api/evaluations/grades/import', { rows: third })).body).toMatchObject({ set: 1 });
    g = await board();
    const second = g.items.find((i) => i.name === 'מבחן 2')!.id;
    expect(g.layout.find((x) => x.header === 'מבחן 2')!.target).toBe(`item:${second}`);
    expect(g.layout.map((x) => x.header)).toEqual(order);
  });

  it('"פ"א מפ" is the company commander\'s talk of "מעקב על צוערים": marked there, marked here', async () => {
    let g = await board();
    expect(g.layout.find((x) => x.header === 'פ"א מפ')).toEqual({ header: 'פ"א מפ', target: null, check: 'company_talk' });
    expect(g.rows.every((r) => Object.keys(r.checks).length === 0)).toBe(true);
    expect((await c.s1.put(`/api/staff-checks/${a}/company_talk`, { done: true })).status).toBe(200);
    g = await board();
    expect(g.rows.find((r) => r.cadetId === a)!.checks.company_talk).toMatchObject({ at: expect.any(String) });
    expect(g.rows.find((r) => r.cadetId === b)!.checks).toEqual({});
    // another square of the tracking is not in the grade sheet
    await c.s1.put(`/api/staff-checks/${b}/opening_talk`, { done: true });
    expect((await board()).rows.find((r) => r.cadetId === b)!.checks).toEqual({});
    // unmarked there, unmarked here
    await c.s1.put(`/api/staff-checks/${a}/company_talk`, { done: false });
    expect((await board()).rows.find((r) => r.cadetId === a)!.checks).toEqual({});
    // a sheet with its marks (V): the column stays the talk's, not a grade - and marks the talk in the tracking, once
    const rows = [header, ['צוות 1 - אלון'], ['1', '1000001', 'נועה', 'כהן', 'V', '80', '', '', '', '', '', ''], ['2', '', 'עידו', 'לוי', 'X', '', '', '', '', '', '', '']];
    const p = (await c.cmd.post('/api/evaluations/grades/preview', { rows })).body;
    expect(p.columns[0]).toMatchObject({ header: 'פ"א מפ', target: 'skip', other: 1, check: { key: 'company_talk', label: 'שיחה אישית - מ"פ', marks: 1, adds: 1 } });
    expect((await c.cmd.post('/api/evaluations/grades/import', { rows })).body).toMatchObject({ set: 1, checks: 1 });
    expect((await c.cmd.post('/api/evaluations/grades/import', { rows })).body).toMatchObject({ set: 0, checks: 0 });
    // in the tracking itself: marked by the one who uploaded, nothing written; an X, or an empty cell, marks nothing
    const tracking = (await c.cmd.get('/api/staff-checks')).body as { teams: { cadets: { id: number; marks: Record<string, unknown> }[] }[] };
    const marksOf = (id: number) => tracking.teams.flatMap((t) => t.cadets).find((x) => x.id === id)!.marks;
    expect(marksOf(a).company_talk).toMatchObject({ data: {} });
    expect(marksOf(b)).not.toHaveProperty('company_talk');
    g = await board();
    expect(g.rows.find((r) => r.cadetId === a)!.checks.company_talk).toBeDefined();
    expect(g.layout.map((x) => x.header)).toEqual([...GRADE_SHEET_LAYOUT.slice(0, 7), 'מבחן 2', ...GRADE_SHEET_LAYOUT.slice(7)]);
    expect(g.layout[0]).toMatchObject({ header: 'פ"א מפ', check: 'company_talk' });
    expect(g.items).toEqual([]);
  });

  it("a fitness test's own sheet is not the grade sheet: its columns do not join", async () => {
    const fitness = [['מספר אישי', 'שם פרטי', 'שם משפחה', 'זמן ריצה', 'ציון ריצה', 'שכיבות סמיכה', 'ציון שכיבות סמיכה', 'ציון'], ['1000001', 'נועה', 'כהן', '12:30', '80', '40', '90', '85']];
    expect((await c.cmd.post('/api/evaluations/grades/import', { rows: fitness, fitness: 'fitBase' })).body).toMatchObject({ set: 5 });
    expect((await board()).layout.map((x) => x.header)).toEqual(GRADE_SHEET_LAYOUT);
  });

  it('a grade typed in the app is written into its column of the sheet, by the name the sheet calls it', () => {
    const names = sheetNamesOf('כושר גופני סף - ציון כש"ג');
    expect(names[0]).toBe('כושר גופני סף - ציון כש"ג');
    expect(names).toContain('כש"ג פתיחה');
    expect(sheetNamesOf('מבחן מקראות - מועד א׳')).toContain('ציון מקראות');
    const grid = [
      { row: 1, cells: header },
      { row: 2, cells: ['צוות 1 - אלון'] },
      { row: 3, cells: ['1', '1000001', 'נועה', 'כהן'] },
    ];
    const who = { pn: '1000001', first: 'נועה', last: 'כהן' };
    expect(locate(grid, who, names)).toEqual({ row: 3, col: 5 });
    expect(locate(grid, who, sheetNamesOf('מבחן מקראות - מועד א׳'))).toEqual({ row: 3, col: 6 });
    // by its own name alone the sheet has no such column
    expect(locate(grid, who, 'כושר גופני סף - ציון כש"ג')).toEqual({ error: 'לא נמצאה בגליון עמודה "כושר גופני סף - ציון כש"ג"' });
  });
});

describe('a fitness test sheet (כש"ג)', () => {
  // the course's own layout: running number, personal number, names, the run as Excel time, push-ups, pass, grade
  const fit = [
    ['מס"ד', 'מספר אישי', 'שם משפחה', 'שם פרטי', '3 ק"מ', 'שכיבות שמיכה', 'עבר/לא עבר', 'ציון'],
    ['1', '1000001', 'כהן', 'נועה', '0.01246527777777778', '10', 'עבר', '74'],
    ['2', '', 'לוי', 'עידו', '0.04166666666666666', '37', 'עבר', '-'], // 01:00:00 - didn't run
  ];

  it('reads run times the ways sheets write them', () => {
    expect(['17:57', '0:17:57', '00:17:57', '17:57:00', '0.01246527777777778', '17.57', "17'57"].map(runTime)).toEqual(Array(7).fill('17:57'));
    expect(['1:00:00', '0.04166666666666666', '-', '', 'לא רץ', '3:10'].map(runTime)).toEqual(Array(6).fill(null));
  });

  it('puts the run, the push-ups and the grade into the fitness test of each file - the one asked for', async () => {
    const p = (await c.cmd.post('/api/evaluations/grades/preview', { rows: fit })).body;
    expect(p.fitness).toBe('fitBase');
    expect(Object.fromEntries(p.columns.map((x: { header: string; target: string }) => [x.header, x.target]))).toEqual({
      '3 ק"מ': 'runResult',
      'שכיבות שמיכה': 'pushups',
      'עבר/לא עבר': 'skip',
      'ציון': 'fitBaseScore',
    });
    expect((await c.cmd.post('/api/evaluations/grades/import', { rows: fit })).body).toMatchObject({ cadets: 2 });
    expect((await file(a)).exams).toMatchObject({ runResult: '17:57', pushups: 10, fitBaseScore: 74 });
    expect((await file(b)).exams).toMatchObject({ runResult: null, pushups: 37, fitBaseScore: null });

    // the next sheet goes to the middle test once the first has its grades - or wherever it is sent
    expect((await c.cmd.post('/api/evaluations/grades/preview', { rows: fit })).body.fitness).toBe('fitMid');
    await c.cmd.post('/api/evaluations/grades/import', { rows: fit, fitness: 'fitEnd' });
    expect((await file(a)).exams).toMatchObject({ endRunResult: '17:57', endPushups: 10, endFitScore: 74, midFitScore: null });
  });
});
