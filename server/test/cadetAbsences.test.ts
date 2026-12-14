// A cadet's absences (חיסורים): from the "+" - the cadet, from a day to a day - how many so far, and the
// evaluation file holding them.

import { beforeEach, describe, expect, it } from 'vitest';
import { absenceDays, absenceTotals, type AbsenceSummary, type CadetAbsence } from '../../shared/absences';
import type { EvaluationFile } from '../../shared/types';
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
