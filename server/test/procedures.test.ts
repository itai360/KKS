// Not keeping to procedures (shared/procedures.ts), reported from the "+": any staff member reports on any
// cadet - the kind picked from the list, with its own detail where it has one - and it is kept in the cadet's
// file as discipline: seen by the writer, the team commander and the course commander, each kind counted on
// its own, grouped in the discipline reports under its subject. Made-up names and words.

import { beforeEach, describe, expect, it } from 'vitest';
import { byCadet, caseWords, kindOfCase, kindsLine, ladderCaseOf, ladderStep, procedureBody, procedureMissing, procedureOffense, procedureTitle, procedureWhat, readProcedure, WEAPON_LEFT_WORDS, type ProcedureEntry, type ProcedureOverview, type ProcedureSaved } from '../../shared/procedures';
import type { DisciplineGuide } from '../../shared/types';
import { Db, db, migrate } from '../src/db';
import { notificationsOf, setup, type Ctx } from './helpers';

let c: Ctx;
beforeEach(async () => {
  c = await setup();
});

/** a cadet in team 1, whose commander is the first staff member */
async function cadetOfTeam1(): Promise<number> {
  const teams = (await c.cmd.post('/api/teams', { name: 'צוות 1', commanderId: c.ids.s1 })).body;
  return (await c.cmd.post('/api/cadets', { firstName: 'עומר', lastName: 'שלו', teamId: teams[0].id })).body.cadet.id;
}

/** two teams: team 1 (the first staff member commands it) with two cadets, team 2 (the second) with one */
async function twoTeams(): Promise<{ a: number; b: number; x: number }> {
  const t1 = (await c.cmd.post('/api/teams', { name: 'צוות 1', commanderId: c.ids.s1 })).body[0].id;
  const teams = (await c.cmd.post('/api/teams', { name: 'צוות 2', commanderId: c.ids.s2 })).body;
  const t2 = teams.find((t: { name: string }) => t.name === 'צוות 2').id;
  const add = async (firstName: string, lastName: string, teamId: number) => (await c.cmd.post('/api/cadets', { firstName, lastName, teamId })).body.cadet.id as number;
  return { a: await add('עומר', 'שלו', t1), b: await add('נגה', 'אלון', t1), x: await add('רון', 'דגן', t2) };
}

const records = async (agent: Ctx['cmd'], cadetId: number) =>
  ((await agent.get(`/api/cadets/${cadetId}`)).body.records as { id: number; kind: string; title: string; body: string; offense: string; occurrence: number | null; formal: boolean }[]).filter((r) => r.kind === 'discipline');

describe('a report of not keeping to procedures', () => {
  it('reads each kind in words, and says what it still lacks', () => {
    expect(procedureMissing({})).toEqual(['שם הצוער', 'מה קרה']);
    expect(procedureMissing({ cadetId: 3, kind: 'other', other: '  ' })).toEqual(['מה לא נשמר']);
    expect(procedureMissing({ cadetId: 3, kind: 'dress', dress: [] })).toEqual(['מה בדיגום']);
    expect(procedureMissing({ cadetId: 3, kind: 'phone' })).toEqual([]);
    expect(procedureWhat({ kind: 'dress', dress: ['תג שם', 'כומתה'] })).toBe('דיגום - כומתה, תג שם');
    expect(procedureTitle({ kind: 'weapon_left' })).toBe('אי עמידה בנהלים: הפקרת נשק');
    expect(procedureTitle({ kind: 'other', other: ' גילוח  חלקי ' })).toBe('אי עמידה בנהלים: גילוח חלקי');
    expect(procedureOffense({ kind: 'phone' })).toBe('אי עמידה בנהלים · טלפון');
    expect(procedureOffense({ kind: 'other', other: 'גילוח' })).toBe('אי עמידה בנהלים · גילוח');
    // a phone's situation goes first; the situation of anything else is not kept
    expect(procedureBody({ kind: 'phone', situation: 'בשיעור', details: 'הודעות' })).toBe('הסיטואציה: בשיעור\nהודעות');
    expect(procedureBody({ kind: 'weapon_back', situation: 'בשיעור', details: '' })).toBe('');
  });

  it("goes into the cadet's discipline: any staff member reports, the team commander hears, and only they see it", async () => {
    const cadet = await cadetOfTeam1();
    const res = await c.s2.post('/api/procedures', { cadetId: cadet, kind: 'phone', situation: 'במסדר בוקר', details: 'שיחה בטלפון בזמן המסדר' });
    expect(res.status).toBe(200);
    expect(res.body.occurrence).toBe(1);
    // the writer sees it in the file, as discipline
    const mine = await records(c.s2, cadet);
    expect(mine).toEqual([
      expect.objectContaining({ title: 'אי עמידה בנהלים: טלפון', body: 'הסיטואציה: במסדר בוקר\nשיחה בטלפון בזמן המסדר', offense: 'אי עמידה בנהלים · טלפון', occurrence: 1, formal: false }),
    ]);
    // the team commander hears, and sees it; the course commander sees it
    expect(notificationsOf(c.ids.s1).map((n) => n.title)).toContain('מפק"צ 2 הוסיף רישום אי עמידה בנהלים (טלפון) על עומר שלו');
    expect(await records(c.s1, cadet)).toHaveLength(1);
    expect(await records(c.cmd, cadet)).toHaveLength(1);
    // discipline is seen by the whole staff
    expect(await records(c.s3, cadet)).toHaveLength(1);
  });

  it('counts each kind on its own, and the dress by its items', async () => {
    const cadet = await cadetOfTeam1();
    const send = (body: object) => c.s3.post('/api/procedures', { cadetId: cadet, ...body });
    expect((await send({ kind: 'dress', dress: ['תג שם'] })).body.occurrence).toBe(1);
    // "שרוך" is no longer one of the dress items
    expect((await send({ kind: 'dress', dress: ['שרוך'] })).status).toBe(400);
    expect((await send({ kind: 'weapon_left' })).body.occurrence).toBe(1);
    const again = await send({ kind: 'dress', dress: ['כומתה', 'גומיות'], details: 'במסדר' });
    expect(again.body.occurrence).toBe(2);
    const file = await records(c.cmd, cadet);
    expect(file.map((r) => r.title)).toEqual(['אי עמידה בנהלים: דיגום - כומתה, גומיות', 'אי עמידה בנהלים: הפקרת נשק', 'אי עמידה בנהלים: דיגום - תג שם']);
    expect(file[0]).toMatchObject({ occurrence: 2, body: 'במסדר' });
    // "אחר" is counted by its words
    expect((await send({ kind: 'other', other: 'גילוח' })).body.occurrence).toBe(1);
    expect((await send({ kind: 'other', other: ' גילוח ' })).body.occurrence).toBe(2);
    // the discipline report groups them under the subject
    const log = (await c.cmd.get('/api/discipline/log')).body as { category: string; offense: string }[];
    expect(log.map((e) => `${e.category}: ${e.offense}`)).toEqual([
      'אי עמידה בנהלים: דיגום',
      'אי עמידה בנהלים: הפקרת נשק',
      'אי עמידה בנהלים: דיגום',
      'אי עמידה בנהלים: גילוח',
      'אי עמידה בנהלים: גילוח',
    ]);
  });

  it('takes only what the form offers, and nothing missing', async () => {
    const cadet = await cadetOfTeam1();
    const send = (body: object) => c.s2.post('/api/procedures', body);
    expect((await send({ kind: 'phone' })).status).toBe(400);
    expect((await send({ cadetId: cadet, kind: 'shoes' })).status).toBe(400);
    const noItems = await send({ cadetId: cadet, kind: 'dress', dress: [] });
    expect(noItems.status).toBe(400);
    expect(noItems.body.error).toBe('חסר: מה בדיגום');
    expect((await send({ cadetId: cadet, kind: 'dress', dress: ['חגורה'] })).status).toBe(400);
    const noWords = await send({ cadetId: cadet, kind: 'other', other: ' ' });
    expect(noWords.body.error).toBe('חסר: מה לא נשמר');
    expect((await send({ cadetId: cadet, kind: 'other', other: 'א'.repeat(81) })).status).toBe(400);
    expect((await send({ cadetId: 9999, kind: 'phone' })).status).toBe(404);
    expect(await records(c.cmd, cadet)).toHaveLength(0);
  });
});

describe('every report, by cadet', () => {
  it('reads a report back from its record, as it was written', () => {
    const back = (r: Parameters<typeof procedureTitle>[0]) => readProcedure(procedureOffense(r), procedureTitle(r));
    expect(back({ kind: 'weapon_back' })).toEqual({ kind: 'weapon_back', other: '', dress: [] });
    expect(back({ kind: 'dress', dress: ['תג שם', 'כומתה'] })).toEqual({ kind: 'dress', other: '', dress: ['כומתה', 'תג שם'] });
    // a report written while "שרוך" was offered reads as it was
    expect(readProcedure('אי עמידה בנהלים · דיגום', 'אי עמידה בנהלים: דיגום - שרוך, תג שם')).toEqual({ kind: 'dress', other: '', dress: ['שרוך', 'תג שם'] });
    expect(back({ kind: 'other', other: 'נעליים לא מצוחצחות' })).toEqual({ kind: 'other', other: 'נעליים לא מצוחצחות', dress: [] });
    // a record of the enforcement ladder, not of this form
    expect(readProcedure('טלפונים · שימוש בטלפון בשיעור', 'שימוש בטלפון בשיעור')).toBeNull();
  });

  it('groups the reports by cadet: the most first, each kind counted, the dress items and the other things', () => {
    let id = 0;
    const entry = (cadetId: number, cadetName: string, kind: ProcedureEntry['kind'], occurredOn: string, more: Partial<ProcedureEntry> = {}): ProcedureEntry => ({
      id: ++id,
      cadetId,
      cadetName,
      teamId: 1,
      teamName: 'צוות 1',
      cadetStatus: 'active',
      occurredOn,
      kind,
      other: '',
      dress: [],
      body: '',
      authorName: 'מפק"צ 1',
      occurrence: null,
      canDelete: false,
      ...more,
    });
    const cadets = byCadet([
      entry(1, 'עומר שלו', 'phone', '2026-10-02'),
      entry(2, 'נגה אלון', 'dress', '2026-10-03', { dress: ['כומתה', 'שרוך'] }),
      entry(2, 'נגה אלון', 'dress', '2026-10-05', { dress: ['כומתה'] }),
      entry(2, 'נגה אלון', 'other', '2026-10-04', { other: 'גילוח' }),
      entry(3, 'רון דגן', 'weapon_left', '2026-10-06'),
    ]);
    expect(cadets.map((c) => `${c.cadetName} ${c.total}`)).toEqual(['נגה אלון 3', 'רון דגן 1', 'עומר שלו 1']);
    const noga = cadets[0];
    expect(noga.byKind).toEqual({ weapon_left: 0, weapon_back: 0, phone: 0, dress: 2, other: 1 });
    expect(noga.dress).toEqual([
      { item: 'כומתה', count: 2 },
      { item: 'שרוך', count: 1 },
    ]);
    expect(noga.others).toEqual([{ text: 'גילוח', count: 1 }]);
    expect(noga.last).toBe('2026-10-05');
    expect(noga.entries.map((e) => e.occurredOn)).toEqual(['2026-10-05', '2026-10-04', '2026-10-03']);
    expect(kindsLine(noga)).toBe('דיגום 2 · אחר 1');
  });

  it('shows each one what discipline shows them: the commander every report, a team commander their teams and their own, others their own', async () => {
    const { a, b, x } = await twoTeams();
    await c.s3.post('/api/procedures', { cadetId: a, kind: 'phone', situation: 'בשיעור' });
    await c.s3.post('/api/procedures', { cadetId: a, kind: 'phone' });
    await c.s1.post('/api/procedures', { cadetId: b, kind: 'dress', dress: ['כומתה'] });
    await c.s1.post('/api/procedures', { cadetId: x, kind: 'weapon_left' });
    await c.s2.post('/api/procedures', { cadetId: x, kind: 'other', other: 'גילוח' });
    // a discipline record that is not of this form stays out
    await c.s1.post(`/api/cadets/${a}/records`, { kind: 'discipline', body: 'איחור למסדר' });
    const view = async (agent: Ctx['cmd']) => (await agent.get('/api/procedures')).body as ProcedureOverview;

    const all = await view(c.cmd);
    expect(all.scope).toBe('all');
    expect(all.entries).toHaveLength(5);
    // as many and as recent: by name
    expect(byCadet(all.entries).map((g) => `${g.cadetName} ${g.total}`)).toEqual(['עומר שלו 2', 'רון דגן 2', 'נגה אלון 1']);
    const phone = all.entries.filter((e) => e.cadetId === a);
    expect(phone.map((e) => [e.kind, e.occurrence])).toEqual([
      ['phone', 2],
      ['phone', 1],
    ]);
    expect(phone[1]).toMatchObject({ cadetName: 'עומר שלו', teamName: 'צוות 1', body: 'הסיטואציה: בשיעור', authorName: 'מפק"צ 3', canDelete: true });

    // the first staff member commands team 1: its reports, and the one they wrote on a cadet of team 2
    // discipline is seen by the whole staff: every report
    const lead = await view(c.s1);
    expect(lead.scope).toBe('all');
    const everyId = lead.entries.map((e) => e.id).sort();
    // only what they wrote may they delete
    expect(lead.entries.filter((e) => e.canDelete).map((e) => e.kind).sort()).toEqual(['dress', 'weapon_left']);

    // the third commands no team: their own reports only
    const other = await view(c.s3);
    expect(other.entries.map((e) => e.id).sort()).toEqual(everyId);
    expect(other.entries.filter((e) => e.canDelete).every((e) => e.cadetId === a)).toBe(true);
    expect((await view(c.s2)).entries.map((e) => e.id).sort()).toEqual(everyId);
  });
});

describe('by the course’s enforcement ladder', () => {
  // a made-up ladder, pasted as a document: by category and case, what is done each time - and a note's wording
  const ladder = `<table>
    <tr><td>קטג'</td><td>מקרה</td><td>פעם ראשונה</td><td>פעם שניה</td><td>פעם שלישית</td></tr>
    <tr><td rowspan="2">נשק</td><td>נשק מאחור</td><td>הערה במקום</td><td>הערה במקום</td><td>הערת משמעת</td></tr>
    <tr><td>הפקרת נשק</td><td>כתיבת תחקיר<br>שיחת מפק"צ</td><td>הערת משמעת</td><td>עולה לועדת הערכה</td></tr>
    <tr><td rowspan="2">טלפונים</td><td>כלל הנהלים</td><td>הערה במקום</td><td>הערת משמעת</td><td></td></tr>
    <tr><td>טלפונים בשבוע שטח</td><td>הערת משמעת</td><td></td><td></td></tr>
    <tr><td>זמנים</td><td>איחור לשיעור</td><td>הערה</td><td>הערה + שיחה</td><td></td></tr>
  </table>
  <h3>הפקרת נשק - פעם שנייה</h3><p>1. חומרת המעשה: נשק שהופקר מסכן חיים.</p><p>2. הציפייה להמשך: לשמור על הנשק.</p>
  <h3>הפקרת נשק - פעם ראשונה</h3><p>1. חומרת המעשה: גם בפעם הראשונה.</p>`;
  const paste = () => c.cmd.post('/api/discipline/guide/file').set('content-type', 'text/html').set('x-filename', 'ladder.html').send(ladder);

  it('a kind of the form finds its case - by name, or the general case of its category; any other case is “אחר” in its words', async () => {
    const g = (await paste()).body as DisciplineGuide;
    const key = (k: Parameters<typeof ladderCaseOf>[0]) => ladderCaseOf(k, g.offenses)?.key ?? null;
    expect([key('weapon_left'), key('weapon_back'), key('phone'), key('dress'), key('other')]).toEqual(['נשק · הפקרת נשק', 'נשק · נשק מאחור', 'טלפונים · כלל הנהלים', null, null]);
    const field = g.offenses.find((o) => o.name === 'טלפונים בשבוע שטח')!;
    expect(kindOfCase(field, g.offenses)).toBe('other');
    expect(caseWords(field)).toBe('טלפונים בשבוע שטח');
    expect(kindOfCase(g.offenses.find((o) => o.name === 'הפקרת נשק')!, g.offenses)).toBe('weapon_left');
    // past the last step: the last one
    const late = g.offenses.find((o) => o.name === 'איחור לשיעור')!;
    expect(ladderStep(late, 2)).toMatchObject({ step: { text: 'הערה + שיחה' }, beyond: false });
    expect(ladderStep(late, 5)).toMatchObject({ step: { text: 'הערה + שיחה' }, beyond: true });
  });

  it('saved: which time it is - with the case’s own records - and in the threshold week no punishment, the event counted', async () => {
    await paste();
    // the threshold week: not keeping to procedures is recorded and counted, not punished
    await c.cmd.post('/api/weeks', { name: 'שבוע סף', startDate: '2026-09-27', endDate: '2026-10-03' });
    const cadet = await cadetOfTeam1();
    const report = (extra: object, agent = c.s1) => agent.post('/api/procedures', { cadetId: cadet, kind: 'weapon_left', ladder: 'נשק · הפקרת נשק', ...extra });
    const first = (await report({ details: 'השאיר בחדר האוכל' })).body as ProcedureSaved;
    const why = 'שבוע סף: אי עמידה בנהלים ללא עונש - האירוע נרשם ונספר';
    expect(first).toMatchObject({ occurrence: 1, offense: 'נשק · הפקרת נשק', step: { text: 'ללא עונש - שבוע סף', note: false, committee: false }, beyond: false, why, formal: false, notes: 0, committee: false });
    const body = (await records(c.cmd, cadet)).find((r) => r.id === first.recordId)!.body;
    expect(body).toBe('השאיר בחדר האוכל\nלפי מדרג האכיפה (פעם ראשונה): ללא עונש - שבוע סף');
    const preview = (await c.s1.get(`/api/cadets/${cadet}/discipline-preview`).query({ offense: procedureOffense({ kind: 'weapon_left' }), ladder: 'נשק · הפקרת נשק' })).body;
    expect(preview).toMatchObject({ occurrence: 2, notes: 0, threshold: true, step: { note: false } });
    // the second time, the commander's own report asking for a note: still no note this week - and no recommendation
    const second = (await report({ formal: true }, c.cmd)).body as ProcedureSaved;
    expect(second).toMatchObject({ occurrence: 2, step: { note: false }, why, formal: false, notes: 0 });
    expect(notificationsOf(c.ids.cmd).some((n) => n.title.includes('ממליץ על הערת משמעת'))).toBe(false);
    // a report without the ladder: the same
    expect((await c.s1.post('/api/procedures', { cadetId: cadet, kind: 'phone' })).body).toMatchObject({ occurrence: 1, formal: false, step: null, why });
    expect((await c.s1.get(`/api/cadets/${cadet}/discipline-preview`).query({ offense: procedureOffense({ kind: 'phone' }) })).body).toMatchObject({ occurrence: 2, threshold: true, why });
    // the case written in the cadet's file by its name counts too
    await c.cmd.post(`/api/cadets/${cadet}/records`, { kind: 'discipline', offense: 'נשק · הפקרת נשק', body: 'נרשם בתיק' });
    expect(((await report({})).body as ProcedureSaved).occurrence).toBe(4);
  });

  it('the weekly: who gets a punishment, with the step the ladder gives - a report from the "+" or a record in the file', async () => {
    await paste();
    const cadet = await cadetOfTeam1();
    await c.s1.post('/api/procedures', { cadetId: cadet, kind: 'weapon_left', ladder: 'נשק · הפקרת נשק' });
    await c.s1.post('/api/procedures', { cadetId: cadet, kind: 'phone', ladder: 'טלפונים · כלל הנהלים' });
    await c.cmd.post(`/api/cadets/${cadet}/records`, { kind: 'discipline', offense: 'זמנים · איחור לשיעור', body: 'איחר' });
    await c.cmd.post(`/api/cadets/${cadet}/records`, { kind: 'discipline', offense: 'זמנים · איחור לשיעור', body: 'שוב איחר' });
    const get = (agent: Ctx['cmd']) => agent.get('/api/punishments').query({ since: '2026-09-25', until: '2026-10-01' });
    const res = await get(c.cmd);
    expect(res.status).toBe(200);
    const rows = res.body.rows as { what: string; occurrence: number | null; punishment: string; note: boolean; teamName: string }[];
    expect(rows.map((r) => [r.what, r.occurrence, r.punishment])).toEqual([
      ['הפקרת נשק', 1, 'כתיבת תחקיר · שיחת מפק"צ'],
      ['טלפון', 1, 'הערה במקום'],
      ['איחור לשיעור', 1, 'הערה'],
      ['איחור לשיעור', 2, 'הערה + שיחה'],
    ]);
    expect(rows.every((r) => r.teamName === 'צוות 1' && !r.note)).toBe(true);
    // the whole staff sees them
    expect((await get(c.s1)).body.rows).toHaveLength(4);
    expect((await get(c.s2)).body.rows).toHaveLength(4);
    // outside the days asked: none
    expect((await c.cmd.get('/api/punishments').query({ since: '2026-09-01', until: '2026-09-20' })).body.rows).toEqual([]);
    expect((await c.cmd.get('/api/punishments').query({ since: 'x', until: '2026-09-20' })).status).toBe(400);
    // a cadet's all so far, oldest first, and the bottom line
    const all = (await c.cmd.get(`/api/punishments/cadets/${cadet}`)).body;
    expect(all).toMatchObject({ cadetId: cadet, notes: 0, limit: 3, committeeOpen: false });
    expect(all.rows.map((r: { what: string }) => r.what)).toEqual(['הפקרת נשק', 'טלפון', 'איחור לשיעור', 'איחור לשיעור']);
    expect((await c.s2.get(`/api/punishments/cadets/${cadet}`)).body.rows).toHaveLength(4);
  });

  it('a weapon left: a discipline note the second time, not the first - whatever the table says', async () => {
    await paste();
    await c.cmd.post('/api/weeks', { name: 'שבוע סף', startDate: '2026-09-20', endDate: '2026-09-26' });
    await c.cmd.post('/api/weeks', { name: 'שבוע שטח', startDate: '2026-09-27', endDate: '2026-10-03' });
    const cadet = await cadetOfTeam1();
    const ask = (date?: string) =>
      c.s1.get(`/api/cadets/${cadet}/discipline-preview`).query({ offense: procedureOffense({ kind: 'weapon_left' }), ladder: 'נשק · הפקרת נשק', ...(date ? { date } : {}) });
    // today is in the field week: the first time is the table's, without a note
    expect((await ask()).body).toMatchObject({ occurrence: 1, step: { text: 'כתיבת תחקיר\nשיחת מפק"צ', note: false, letter: null }, why: null });
    // a day of the threshold week: no punishment at all
    expect((await ask('2026-09-22')).body).toMatchObject({ threshold: true, step: { text: 'ללא עונש - שבוע סף', note: false, letter: null }, why: 'שבוע סף: אי עמידה בנהלים ללא עונש - האירוע נרשם ונספר' });
    // the commander asking for a note the first time: none is given
    const saved = (await c.cmd.post('/api/procedures', { cadetId: cadet, kind: 'weapon_left', ladder: 'נשק · הפקרת נשק', formal: true })).body as ProcedureSaved;
    expect(saved).toMatchObject({ occurrence: 1, step: { note: false }, formal: false, notes: 0 });
    // the second time: a discipline note, in the document's wording for the second time
    expect((await ask()).body).toMatchObject({ occurrence: 2, step: { note: true, letter: 0 } });
    // a discipline note is the course commander's: the team commander's report is kept, and the commander asked
    const second = (await c.s1.post('/api/procedures', { cadetId: cadet, kind: 'weapon_left', ladder: 'נשק · הפקרת נשק', formal: true })).body as ProcedureSaved;
    expect(second).toMatchObject({ occurrence: 2, step: { note: true, letter: 0 }, formal: false, notes: 0 });
    expect(notificationsOf(c.ids.cmd).some((n) => n.title.includes('ממליץ על הערת משמעת'))).toBe(true);
    // another case the first time: the table's, in any week
    expect((await c.s1.get(`/api/cadets/${cadet}/discipline-preview`).query({ offense: procedureOffense({ kind: 'weapon_back' }), ladder: 'נשק · נשק מאחור' })).body).toMatchObject({ step: { text: 'הערה במקום', note: false }, why: null });
  });

  it('a weapon left twice, in different weeks and recorded different ways: the weekly gives the second a discipline note', async () => {
    await paste();
    const cadet = await cadetOfTeam1();
    // the first in the file by its words, a week ago; the second from the "+", its step written before the rule
    await c.cmd.post(`/api/cadets/${cadet}/records`, { kind: 'discipline', offense: '', title: 'הפקרת נשק', body: 'השאיר את הנשק', occurredOn: '2026-09-21' });
    const second = (await c.s1.post('/api/procedures', { cadetId: cadet, kind: 'weapon_left', ladder: 'נשק · הפקרת נשק' })).body as ProcedureSaved;
    // counted as the second, however the first was written
    expect(second).toMatchObject({ occurrence: 2, step: { note: true } });
    db().run("UPDATE cadet_records SET body = 'לפי מדרג האכיפה (פעם ראשונה): כתיבת תחקיר · שיחת מפקצ' WHERE id = ?", second.recordId);
    const day = db().get<{ d: string }>('SELECT occurred_on AS d FROM cadet_records WHERE id = ?', second.recordId)!.d;
    const rows = (await c.cmd.get('/api/punishments').query({ since: day, until: day })).body.rows as { recordId: number; note: boolean; punishment: string; occurrence: number }[];
    expect(rows.find((r) => r.recordId === second.recordId)).toMatchObject({ occurrence: 2, note: true, punishment: expect.stringContaining('הערת משמעת') });
  });

  it('a weapon left written in other words counts: the second, once marked as a first, gets its note in the weekly', async () => {
    await paste();
    const cadet = await cadetOfTeam1();
    await c.cmd.post(`/api/cadets/${cadet}/records`, { kind: 'discipline', offense: '', title: 'הפקיר את הנשק בחדר האוכל', body: '', occurredOn: '2026-09-21' });
    const second = (await c.s1.post('/api/procedures', { cadetId: cadet, kind: 'weapon_left', ladder: 'נשק · הפקרת נשק' })).body as ProcedureSaved;
    expect(second).toMatchObject({ occurrence: 2, step: { note: true } });
    // as an earlier pass left it: taken for the first time
    db().run("UPDATE cadet_records SET formal = 0, body = 'לפי מדרג האכיפה (פעם ראשונה): ללא עונש נוסף (הפקרת נשק ראשונה - ללא הערת משמעת)' WHERE id = ?", second.recordId);
    const day = db().get<{ d: string }>('SELECT occurred_on AS d FROM cadet_records WHERE id = ?', second.recordId)!.d;
    const rows = (await c.cmd.get('/api/punishments').query({ since: day, until: day })).body.rows as { recordId: number; note: boolean; none: boolean; punishment: string }[];
    expect(rows.find((r) => r.recordId === second.recordId)).toMatchObject({ note: true, none: false, punishment: 'הערת משמעת' });
    for (const w of ['הפקרת נשק', 'השאירה את הנשק', 'שכח נשק', 'נשק ללא השגחה']) expect(WEAPON_LEFT_WORDS.test(w)).toBe(true);
    for (const w of ['נשק מאחורה', 'טלפון', 'הפקר']) expect(WEAPON_LEFT_WORDS.test(w)).toBe(false);
  });

  it('a weapon left the first time: no discipline note however it is recorded - in the file, or turned into a note', async () => {
    await paste();
    const cadet = await cadetOfTeam1();
    const notes = () => db().get<{ n: number }>("SELECT count(*) AS n FROM cadet_records WHERE cadet_id = ? AND kind = 'discipline' AND formal = 1", cadet)!.n;
    // written in the cadet's file by its name, the commander asking for a note: none
    await c.cmd.post(`/api/cadets/${cadet}/records`, { kind: 'discipline', offense: '', title: 'הפקרת נשק בחדר האוכל', body: 'השאירה את הנשק', formal: true });
    expect(notes()).toBe(0);
    const first = db().get<{ id: number }>("SELECT id FROM cadet_records WHERE cadet_id = ? AND kind = 'discipline'", cadet)!.id;
    // turned into a note later: refused
    expect((await c.cmd.post(`/api/records/${first}/note`)).status).toBe(400);
    expect(notes()).toBe(0);
    // the second time: a note
    await c.cmd.post(`/api/cadets/${cadet}/records`, { kind: 'discipline', offense: 'נשק · הפקרת נשק', body: 'שוב', formal: true });
    expect(notes()).toBe(1);
    // the weekly reads "ללא הערת משמעת" as no note
    db().run("UPDATE cadet_records SET body = 'לפי מדרג האכיפה (פעם 1): כתיבת תחקיר (הפקרת נשק ראשונה - ללא הערת משמעת)' WHERE id = ?", first);
    const rows = (await c.cmd.get('/api/punishments').query({ since: '2026-01-01', until: '2026-12-31' })).body.rows as { recordId: number; note: boolean }[];
    expect(rows.find((r) => r.recordId === first)!.note).toBe(false);
  });

  it('a course from before: the first weapon left loses its note, however it was recorded', () => {
    const old = new Db(':memory:');
    migrate(old, 108);
    old.run("INSERT INTO cadets(id, first_name, last_name, status, created_at, updated_at) VALUES (1, 'נועה', 'לוי', 'active', '2026-10-01', '2026-10-01')");
    const user = old.run("INSERT INTO users(username, display_name, password_hash, role, created_at) VALUES ('u', 'u', 'x', 'commander', '2026-10-01')").id;
    const add = (title: string, day: string) =>
      old.run("INSERT INTO cadet_records(cadet_id, kind, title, body, author_id, occurred_on, created_at, offense, formal) VALUES (1, 'discipline', ?, '', ?, ?, '2026-10-01', '', 1)", title, user, day).id;
    const a = add('הפקרת נשק', '2026-10-02');
    const b = add('הפקרת נשק', '2026-10-05');
    migrate(old);
    expect(old.get('SELECT formal FROM cadet_records WHERE id = ?', a)).toEqual({ formal: 0 });
    expect(old.get('SELECT formal FROM cadet_records WHERE id = ?', b)).toEqual({ formal: 1 });
  });

  it('a weapon left: a table that gives a note the first time and none the second is read the commander’s way', async () => {
    await paste();
    const g = ((await c.cmd.get('/api/discipline/guide')).body as DisciplineGuide);
    const o = g.offenses.find((x) => x.name === 'הפקרת נשק')!;
    const { ladderStepOn, WEAPON_LEFT_WHY } = await import('../src/discipline');
    const flipped = { ...o, steps: [{ text: 'שיחה\nהערת משמעת', note: true, committee: false, letter: 1 }, { text: 'שיחת מ"פ', note: false, committee: false, letter: null }] };
    expect(ladderStepOn(flipped, g.letters, 1, '2026-10-01')).toMatchObject({ step: { text: 'שיחה', note: false, letter: null }, why: WEAPON_LEFT_WHY });
    expect(ladderStepOn(flipped, g.letters, 2, '2026-10-01')).toMatchObject({ step: { text: 'שיחת מ"פ\nהערת משמעת', note: true }, why: WEAPON_LEFT_WHY });
  });

  it('a case the commander does not enforce is not reported by it - and stays so when the document is imported again', async () => {
    await paste();
    const cadet = await cadetOfTeam1();
    expect((await c.s1.put('/api/discipline/guide/enforced', { key: 'זמנים · איחור לשיעור', enforced: false })).status).toBe(403);
    const g = (await c.cmd.put('/api/discipline/guide/enforced', { key: 'זמנים · איחור לשיעור', enforced: false })).body as DisciplineGuide;
    expect(g.unenforced).toEqual(['זמנים · איחור לשיעור']);
    await paste();
    expect(((await c.s1.get('/api/discipline/guide')).body as DisciplineGuide).unenforced).toEqual(['זמנים · איחור לשיעור']);
    // reported with it all the same (an old screen): kept, without the ladder's word
    expect((await c.s1.post('/api/procedures', { cadetId: cadet, kind: 'other', other: 'איחור לשיעור', ladder: 'זמנים · איחור לשיעור' })).body).toMatchObject({ occurrence: 1, offense: null, step: null });
    // enforced again
    expect(((await c.cmd.put('/api/discipline/guide/enforced', { key: 'זמנים · איחור לשיעור', enforced: true })).body as DisciplineGuide).unenforced).toEqual([]);
  });

  it('a case with no kind of its own is kept as “אחר” in its words - counted on its own, past the ladder’s end its last step', async () => {
    await paste();
    const cadet = await cadetOfTeam1();
    const late = () => c.s1.post('/api/procedures', { cadetId: cadet, kind: 'other', other: 'איחור לשיעור', ladder: 'זמנים · איחור לשיעור' });
    await late();
    await late();
    const third = (await late()).body as ProcedureSaved;
    expect(third).toMatchObject({ occurrence: 3, beyond: true, step: { text: 'הערה + שיחה' } });
    const v = (await c.cmd.get('/api/procedures')).body as ProcedureOverview;
    expect(v.entries.map((e) => [e.kind, e.other, e.occurrence])).toEqual([
      ['other', 'איחור לשיעור', 3],
      ['other', 'איחור לשיעור', 2],
      ['other', 'איחור לשיעור', 1],
    ]);
    // a case the ladder does not have: as before, without a step
    expect((await c.s1.post('/api/procedures', { cadetId: cadet, kind: 'phone', ladder: 'אין · כזה' })).body).toMatchObject({ occurrence: 1, offense: null, step: null });
  });
});

describe('the threshold week’s rule on the reports already kept', () => {
  it('a discipline note on a report of the threshold week is taken back - the report stays, counted - and the committee it opened is cancelled', () => {
    const old = new Db(':memory:');
    migrate(old, 96);
    old.run("INSERT INTO users(id, username, password_hash, display_name, role, created_at) VALUES (1, 'u', 'x', 'מפקד', 'commander', '2026-10-01')");
    old.run("INSERT INTO cadets(id, first_name, last_name, status, created_at, updated_at) VALUES (1, 'נועם', 'לוי', 'active', '2026-10-01', '2026-10-01')");
    old.run("INSERT INTO weeks(id, number, name, start_date, end_date, created_at) VALUES (1, 38, 'שבוע 38 - סף', '2026-09-13', '2026-09-19', '2026-09-01')");
    old.run("INSERT INTO weeks(id, number, name, start_date, end_date, created_at) VALUES (2, 39, 'שבוע 39 - לבנת היסוד', '2026-09-20', '2026-09-26', '2026-09-01')");
    const rec = (id: number, offense: string, body: string, formal: number, day: string) =>
      old.run("INSERT INTO cadet_records(id, cadet_id, kind, offense, body, formal, author_id, occurred_on, created_at) VALUES (?, 1, 'discipline', ?, ?, ?, 1, ?, ?)", id, offense, body, formal, day, `${day}T09:00:00.000Z`);
    rec(1, 'אי עמידה בנהלים · הפקרת נשק', 'בחדר האוכל\nלפי מדרג האכיפה (פעם ראשונה): כתיבת תחקיר · הערת משמעת', 1, '2026-09-15');
    rec(2, 'אי עמידה בנהלים · טלפון', '', 0, '2026-09-16');
    rec(3, 'אי עמידה בנהלים · הפקרת נשק', 'לפי מדרג האכיפה (פעם שנייה): הערת משמעת', 1, '2026-09-22');
    rec(4, 'זמנים · משהו אחר', 'נרשם ידנית', 0, '2026-09-17'); // not a report of procedures, nor the ladder's
    rec(5, 'אי עמידה בנהלים · דיגום', '', 1, '2026-09-18');
    rec(6, 'אי עמידה בנהלים · דיגום', '', 1, '2026-09-23');
    old.run("INSERT INTO committees(cadet_id, kind, referred_by, referred_at, snapshot, snapshot_at, from_record) VALUES (1, 'ועדת הערכה', 1, '2026-09-23', '{}', '2026-09-23', 6)");
    migrate(old);
    expect(old.all('SELECT id, formal, body FROM cadet_records ORDER BY id')).toEqual([
      { id: 1, formal: 0, body: 'בחדר האוכל\nלפי מדרג האכיפה (פעם ראשונה): ללא עונש - שבוע סף' },
      { id: 2, formal: 0, body: 'שבוע סף: ללא עונש' },
      { id: 3, formal: 1, body: 'לפי מדרג האכיפה (פעם שנייה): הערת משמעת' },
      { id: 4, formal: 0, body: 'נרשם ידנית' },
      { id: 5, formal: 0, body: 'שבוע סף: ללא עונש' },
      { id: 6, formal: 1, body: '' },
    ]);
    // four notes before, two now: the committee the third opened, undecided, is cancelled
    expect(old.all('SELECT from_record FROM committees')).toEqual([]);
    expect(old.all("SELECT text FROM activity WHERE action = 'discipline_guide'")).toEqual([{ text: 'כלל שבוע סף הוחל למפרע: הערת המשמעת של נועם לוי על אי עמידה בנהלים בשבוע סף בוטלה (האירוע נשאר רשום ונספר)' }]);
    old.close();
  });
});

describe('the weapon-left rule on the reports already kept', () => {
  it('each cadet’s first weapon left loses its discipline note - the report stays, counted - the second keeps it', () => {
    const old = new Db(':memory:');
    migrate(old, 101);
    old.run("INSERT INTO users(id, username, password_hash, display_name, role, created_at) VALUES (1, 'u', 'x', 'מפקד', 'commander', '2026-10-01')");
    old.run("INSERT INTO cadets(id, first_name, last_name, status, created_at, updated_at) VALUES (1, 'נועם', 'לוי', 'active', '2026-10-01', '2026-10-01')");
    old.run("INSERT INTO cadets(id, first_name, last_name, status, created_at, updated_at) VALUES (2, 'שירה', 'כהן', 'active', '2026-10-01', '2026-10-01')");
    old.run("INSERT INTO discipline_guide(id, offenses, letters, source, imported_at, imported_by) VALUES (1, ?, '[]', 'x', '2026-10-01', 1)", JSON.stringify([{ key: 'נשק · הפקרת נשק', category: 'נשק', name: 'הפקרת נשק', definition: [], steps: ['שיחה\nהערת משמעת', 'הערת משמעת'] }]));
    const rec = (id: number, cadet: number, offense: string, body: string, formal: number, day: string) =>
      old.run("INSERT INTO cadet_records(id, cadet_id, kind, offense, body, formal, author_id, occurred_on, created_at) VALUES (?, ?, 'discipline', ?, ?, ?, 1, ?, ?)", id, cadet, offense, body, formal, day, `${day}T09:00:00.000Z`);
    // the first by the ladder's case, the second by the form's kind: one count
    rec(1, 1, 'נשק · הפקרת נשק', 'בחדר האוכל\nלפי מדרג האכיפה (פעם ראשונה): שיחה · הערת משמעת', 1, '2026-10-05');
    rec(2, 1, 'אי עמידה בנהלים · הפקרת נשק', 'לפי מדרג האכיפה (פעם שנייה): הערת משמעת', 1, '2026-10-12');
    rec(3, 2, 'אי עמידה בנהלים · הפקרת נשק', '', 1, '2026-10-06');
    rec(4, 2, 'אי עמידה בנהלים · דיגום', '', 1, '2026-10-01');
    migrate(old);
    expect(old.all('SELECT id, formal, body FROM cadet_records ORDER BY id')).toEqual([
      { id: 1, formal: 0, body: 'בחדר האוכל\nלפי מדרג האכיפה (פעם ראשונה): שיחה (הפקרת נשק ראשונה - ללא הערת משמעת)' },
      { id: 2, formal: 1, body: 'לפי מדרג האכיפה (פעם שנייה): הערת משמעת' },
      { id: 3, formal: 0, body: '' },
      { id: 4, formal: 1, body: '' },
    ]);
    expect(old.all("SELECT text FROM activity WHERE action = 'discipline_guide' ORDER BY id")).toHaveLength(2);
    old.close();
  });

  it('a weapon left in other words counts too: a second once taken for the first gets its discipline note', () => {
    const old = new Db(':memory:');
    migrate(old, 112);
    old.run("INSERT INTO users(id, username, password_hash, display_name, role, created_at) VALUES (1, 'u', 'x', 'מפקד', 'commander', '2026-10-01')");
    old.run("INSERT INTO cadets(id, first_name, last_name, status, created_at, updated_at) VALUES (1, 'נועם', 'לוי', 'active', '2026-10-01', '2026-10-01')");
    const rec = (id: number, offense: string, title: string, body: string, formal: number, day: string) =>
      old.run("INSERT INTO cadet_records(id, cadet_id, kind, offense, title, body, formal, author_id, occurred_on, created_at) VALUES (?, 1, 'discipline', ?, ?, ?, ?, 1, ?, ?)", id, offense, title, body, formal, day, `${day}T09:00:00.000Z`);
    rec(1, '', 'הפקיר את הנשק', '', 0, '2026-10-05');
    rec(2, 'אי עמידה בנהלים · הפקרת נשק', '', 'לפי מדרג האכיפה (פעם ראשונה): ללא עונש נוסף (הפקרת נשק ראשונה - ללא הערת משמעת)', 0, '2026-10-12');
    migrate(old);
    expect(old.all('SELECT id, formal, body FROM cadet_records ORDER BY id')).toEqual([
      { id: 1, formal: 0, body: '' },
      { id: 2, formal: 1, body: 'לפי מדרג האכיפה (פעם ראשונה): הערת משמעת' },
    ]);
    old.close();
  });
});
