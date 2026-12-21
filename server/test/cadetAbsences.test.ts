// A cadet's absences (חיסורים): from the "+" - the cadet, from a day to a day - how many so far, and the
// evaluation file holding them.

import { beforeEach, describe, expect, it } from 'vitest';
import { absenceDays, absenceTotals, absenceWhat, type AbsenceSummary, type CadetAbsence, type CadetAbsenceListed } from '../../shared/absences';
import type { CadetDetail, EvaluationFile } from '../../shared/types';
import { setup, type Ctx } from './helpers';

let c: Ctx;
let cadet: number;

beforeEach(async () => {
  c = await setup();
  // s1 commands the team; s2 commands no one here
  const team = (await c.cmd.post('/api/teams', { name: 'צוות 1', commanderId: c.ids.s1 })).body[0].id;
  cadet = (await c.cmd.post('/api/cadets', { firstName: 'נועה', lastName: 'לוי', personalNumber: '9335581', teamId: team })).body.cadet.id;
});

const add = (agent: Ctx['cmd'], startDate: string, endDate: string, note = '') => agent.post('/api/cadet-absences', { cadetId: cadet, startDate, endDate, note });

describe('counting', () => {
  it('counts the days with both ends, each day once across absences', () => {
    expect(absenceDays('2026-10-01', '2026-10-01')).toBe(1);
    expect(absenceDays('2026-10-30', '2026-11-02')).toBe(4);
    expect(absenceDays('2026-10-02', '2026-10-01')).toBe(0);
    expect(absenceTotals([{ startDate: '2026-10-01', endDate: '2026-10-03' }, { startDate: '2026-10-03', endDate: '2026-10-04' }])).toEqual({ count: 2, days: 4 });
  });
});

describe('the absences', () => {
  it('anyone of the staff writes one; the answer and the summary tell how many so far', async () => {
    expect(((await c.s2.get(`/api/cadets/${cadet}/absences/summary`)).body as AbsenceSummary)).toMatchObject({ count: 0, days: 0, ranges: [] });
    const first = await add(c.s2, '2026-10-01', '2026-10-02', 'גימלים');
    expect(first.status).toBe(200);
    expect(first.body.absence.days).toBe(2);
    expect(first.body.totals).toMatchObject({ count: 1, days: 2 });
    const second = await add(c.cmd, '2026-10-05', '2026-10-05');
    expect(second.body.totals).toMatchObject({ count: 2, days: 3 });
    expect(((await c.s1.get(`/api/cadets/${cadet}/absences/summary`)).body as AbsenceSummary)).toMatchObject({ count: 2, days: 3 });
  });

  it('refuses an end before the start, or a wrong date', async () => {
    expect((await add(c.cmd, '2026-10-05', '2026-10-01')).status).toBe(400);
    expect((await add(c.cmd, '2026-13-05', '2026-10-01')).status).toBe(400);
    expect((await c.cmd.post('/api/cadet-absences', { cadetId: 99999, startDate: '2026-10-01', endDate: '2026-10-01' })).status).toBe(404);
  });

  it('shows in the evaluation file, the latest first - and is taken away there by its writer or the commander', async () => {
    await add(c.s1, '2026-10-01', '2026-10-01', 'מיון');
    await add(c.s2, '2026-10-08', '2026-10-09');
    const file = (await c.s1.get(`/api/evaluations/${cadet}`)).body as EvaluationFile;
    const list = file.absences as CadetAbsence[];
    expect(list.map((a) => a.startDate)).toEqual(['2026-10-08', '2026-10-01']);
    expect(list[1]).toMatchObject({ note: 'מיון', days: 1, canDelete: true });
    // the team commander did not write the second one
    expect(list[0].canDelete).toBe(false);
    expect((await c.s1.del(`/api/cadet-absences/${list[0].id}`)).status).toBe(403);
    // s2 wrote it, but cannot open this file
    expect((await c.s2.del(`/api/cadet-absences/${list[0].id}`)).status).toBe(403);
    const after = await c.cmd.del(`/api/cadet-absences/${list[0].id}`);
    expect(after.status).toBe(200);
    expect((after.body as EvaluationFile).absences).toHaveLength(1);
    expect((await c.s1.del(`/api/cadet-absences/${list[1].id}`)).status).toBe(200);
  });
});

describe('the kinds', () => {
  const addKind = (agent: Ctx['cmd'], startDate: string, endDate: string, kind: string, note = '') => agent.post('/api/cadet-absences', { cadetId: cadet, startDate, endDate, kind, note });

  it('takes ב׳, ג׳, הצ״ח or אחר - details for אחר alone', async () => {
    const g = await addKind(c.s2, '2026-10-01', '2026-10-02', 'g', 'not kept');
    expect(g.status).toBe(200);
    expect(g.body.absence).toMatchObject({ kind: 'g', note: '' });
    expect(absenceWhat(g.body.absence)).toBe('ג׳');
    const other = await addKind(c.s2, '2026-10-05', '2026-10-05', 'other', 'אירוע משפחתי');
    expect(other.body.absence).toMatchObject({ kind: 'other', note: 'אירוע משפחתי' });
    expect(absenceWhat(other.body.absence)).toBe('אחר - אירוע משפחתי');
    expect((await addKind(c.s2, '2026-10-05', '2026-10-05', 'x')).status).toBe(400);
    // one written before there were kinds: its reason alone
    const old = await add(c.s2, '2026-10-07', '2026-10-07', 'מיון');
    expect(old.body.absence).toMatchObject({ kind: null, note: 'מיון' });
    expect(absenceWhat(old.body.absence)).toBe('מיון');
  });

  it("shows in the cadet's file to the staff - taken away there only by who may open the evaluation file", async () => {
    await addKind(c.s2, '2026-10-01', '2026-10-01', 'b');
    await addKind(c.s1, '2026-10-03', '2026-10-04', 'hatzach');
    const seen = (await c.s2.get(`/api/cadets/${cadet}`)).body as CadetDetail;
    expect(seen.absences.map((a) => a.kind)).toEqual(['hatzach', 'b']);
    // s2 wrote the first, but does not manage this cadet's file
    expect(seen.absences.every((a) => !a.canDelete)).toBe(true);
    const own = (await c.s1.get(`/api/cadets/${cadet}`)).body as CadetDetail;
    expect(own.absences.map((a) => a.canDelete)).toEqual([true, false]);
  });

  it("lists the absences on a weekly's days, each with its cadet", async () => {
    await addKind(c.s1, '2026-10-01', '2026-10-03', 'g');
    await addKind(c.s1, '2026-10-10', '2026-10-10', 'other', 'הלוויה');
    await addKind(c.s1, '2026-09-20', '2026-09-21', 'b');
    const res = await c.s2.get('/api/cadet-absences?from=2026-10-03&to=2026-10-10');
    expect(res.status).toBe(200);
    const list = res.body as CadetAbsenceListed[];
    expect(list.map((a) => [a.startDate, a.kind])).toEqual([
      ['2026-10-01', 'g'],
      ['2026-10-10', 'other'],
    ]);
    expect(list[0]).toMatchObject({ cadetName: 'נועה לוי', teamName: 'צוות 1' });
    expect((await c.s2.get('/api/cadet-absences?from=2026-10-03')).status).toBe(400);
  });
});
