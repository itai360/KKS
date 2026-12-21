// The company commander marks the stages of ס' מ"פ and קב"ט (each half) on their experiences: the same marks the
// takpatz's tracking shows, either way - by the experience's placement in the plan, or a row kept for it.

import { beforeEach, describe, expect, it } from 'vitest';
import type { Experience } from '../../shared/types';
import type { TakpatzTrackRow } from '../../shared/takpatz';
import { setup, type Ctx } from './helpers';

let c: Ctx;
let team = 0;
let cadet = 0;
beforeEach(async () => {
  c = await setup();
  team = (await c.cmd.post('/api/teams', { name: 'צוות אלון', commanderId: c.ids.s1 })).body[0].id;
  cadet = (await c.cmd.post('/api/cadets', { firstName: 'אביב', lastName: 'כהן', personalNumber: '', teamId: team })).body.cadet.id;
});

type Page = { experiences: Experience[]; tracking: TakpatzTrackRow[] };
const page = async () => (await c.cmd.get('/api/company-roles')).body as Page;
const stagesOf = async () => Object.fromEntries((await page()).experiences.map((x) => [x.id, x.track])) as Record<number, TakpatzTrackRow>;
const teamTracking = async () => (await c.cmd.get(`/api/takpatz/teams/${team}`)).body.tracking as TakpatzTrackRow[];
const experience = async (role: string, span: 'first_half' | 'second_half', dates: [string, string]) => {
  const r = await c.s1.post('/api/experiences', { cadetId: cadet, kind: 'broad', role, span, startDate: dates[0], endDate: dates[1] });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return (r.body as Experience).id;
};
const mark = (body: Record<string, unknown>) => c.cmd.put('/api/takpatz/stages', body);

describe('the stages of ס\' מ"פ and קב"ט on the company commander\'s page', () => {
  it('an experience with no placement: its marks are kept in a takpatz row of its own, seen from both sides', async () => {
    const x = await experience('קב"ט', 'second_half', ['2026-11-01', '2026-12-20']);
    expect((await stagesOf())[x].stages.download.status).toBeNull();
    expect((await mark({ experienceId: x, stage: 'download', status: 'done', date: '2026-11-02' })).status).toBe(200);
    expect((await mark({ experienceId: x, stage: 'at', status: 'set' })).status).toBe(200);
    const row = (await stagesOf())[x];
    expect(row.stages.download).toMatchObject({ status: 'done', date: '2026-11-02' });
    expect(row.stages.at.status).toBe('set');
    expect(row.weekFrom).toBe(5);
    // the takpatz has the same row (one, not one for each mark)
    const kept = (await teamTracking()).filter((r) => r.trackingId === row.trackingId);
    expect(kept).toHaveLength(1);
    expect(kept[0].stages.download.status).toBe('done');
    // marked in the takpatz - on the card too
    expect((await mark({ trackingId: row.trackingId, stage: 'exec', status: 'done' })).status).toBe(200);
    expect((await stagesOf())[x].stages.exec.status).toBe('done');
  });

  it('each half its own: ס\' מ"פ of the first half is "סמפ א" in the plan, of the second "סמפ ב"', async () => {
    const first = await experience('ס\' מ"פ', 'first_half', ['2026-09-01', '2026-10-30']);
    const second = await experience('ס\' מ"פ', 'second_half', ['2026-11-01', '2026-12-20']);
    const a = (await c.s1.post('/api/takpatz/placements', { cadetId: cadet, board: 'main', category: 'broad_company', label: 'סמפ א', weekFrom: 1, weekTo: 4 })).body.id as number;
    const b = (await c.s1.post('/api/takpatz/placements', { cadetId: cadet, board: 'main', category: 'broad_company', label: 'סמפ ב', weekFrom: 5, weekTo: 8 })).body.id as number;
    let p = await stagesOf();
    expect(p[first].placementId).toBe(a);
    expect(p[second].placementId).toBe(b);
    // marked on the card: in the plan's row of its half
    expect((await mark({ experienceId: second, stage: 'write', status: 'done' })).status).toBe(200);
    const rows = await teamTracking();
    expect(rows.find((r) => r.placementId === b)!.stages.write.status).toBe('done');
    expect(rows.find((r) => r.placementId === a)!.stages.write.status).toBeNull();
    // marked in the takpatz: on the card of its half
    expect((await mark({ placementId: a, stage: 'deliver', status: 'set' })).status).toBe(200);
    p = await stagesOf();
    expect(p[first].stages.deliver.status).toBe('set');
    expect(p[second].stages.deliver.status).toBeNull();
  });

  it('marks kept before the placement go with the experience to its placement', async () => {
    const x = await experience('קב"ט', 'first_half', ['2026-09-01', '2026-10-30']);
    await mark({ experienceId: x, stage: 'download', status: 'done' });
    const kept = (await stagesOf())[x].trackingId;
    const pid = (await c.s1.post('/api/takpatz/placements', { cadetId: cadet, board: 'main', category: 'broad_company', label: 'קבט א', weekFrom: 1, weekTo: 4 })).body.id as number;
    // seen by the placement at once, and moved to it at the next mark
    expect((await stagesOf())[x]).toMatchObject({ placementId: pid, trackingId: kept });
    await mark({ experienceId: x, stage: 'at', status: 'done' });
    const row = (await teamTracking()).find((r) => r.placementId === pid)!;
    expect(row.trackingId).toBe(kept);
    expect(row.stages.download.status).toBe('done');
    expect(row.stages.at.status).toBe('done');
    expect((await teamTracking()).filter((r) => r.trackingId === kept)).toHaveLength(1);
  });

  it('a placement of another half is not the experience\'s', async () => {
    const x = await experience('קב"ט', 'second_half', ['2026-11-01', '2026-12-20']);
    await c.s1.post('/api/takpatz/placements', { cadetId: cadet, board: 'main', category: 'broad_company', label: 'קבט א', weekFrom: 1, weekTo: 4 });
    expect((await stagesOf())[x].placementId).toBeNull();
  });
});

describe('the stages of every experience of a cadet', () => {
  const list = async (agent = c.s1) => (await agent.get('/api/experiences')).body as Experience[];

  it('a role in an event: marked on its card, its row in the team\'s takpatz tracking - and back', async () => {
    const x = (await c.s1.post('/api/experiences', { cadetId: cadet, role: 'מ"כ בתרגיל', startDate: '2026-10-04', endDate: '2026-10-05', mentorId: c.ids.s2 })).body as Experience;
    expect(x.id).toBeTruthy();
    expect((await list()).find((e) => e.id === x.id)!.track!.stages.download.status).toBeNull();
    expect((await c.s1.put('/api/takpatz/stages', { experienceId: x.id, stage: 'download', status: 'done' })).status).toBe(200);
    const track = (await list()).find((e) => e.id === x.id)!.track!;
    expect(track.stages.download.status).toBe('done');
    const row = (await teamTracking()).find((r) => r.trackingId === track.trackingId)!;
    expect(row).toMatchObject({ label: 'מ"כ בתרגיל' });
    expect((await c.s1.put('/api/takpatz/stages', { trackingId: row.trackingId, stage: 'exec', status: 'set' })).status).toBe(200);
    expect((await list()).find((e) => e.id === x.id)!.track!.stages.exec.status).toBe('set');
    // the cadet's file shows the same
    const file = (await c.s1.get(`/api/cadets/${cadet}`)).body as { experiences: Experience[] };
    expect(file.experiences.find((e) => e.id === x.id)!.track!.stages.exec.status).toBe('set');
  });

  it('an experience of the takpatz\'s plan is marked in its placement\'s row', async () => {
    const pid = (await c.s1.post('/api/takpatz/placements', { cadetId: cadet, board: 'main', category: 'command_team', label: 'ממ"ש שטח', weekFrom: 3, weekTo: 3 })).body.id as number;
    const x = (await c.s1.post('/api/experiences', { cadetId: cadet, role: 'ממ"ש שטח', startDate: '2026-10-04', endDate: '2026-10-08' })).body as Experience;
    expect((await list()).find((e) => e.id === x.id)!.track!.placementId).toBe(pid);
    await c.s1.put('/api/takpatz/stages', { experienceId: x.id, stage: 'at', status: 'done' });
    expect((await teamTracking()).find((r) => r.placementId === pid)!.stages.at.status).toBe('done');
  });

  it('only whoever keeps the cadet\'s team sees and marks the stages', async () => {
    const x = (await c.s1.post('/api/experiences', { cadetId: cadet, role: 'סמל תורן', startDate: '2026-10-04', endDate: '2026-10-05', mentorId: c.ids.s2 })).body as Experience;
    expect((await list(c.s2)).find((e) => e.id === x.id)?.track ?? null).toBeNull();
    expect((await c.s2.put('/api/takpatz/stages', { experienceId: x.id, stage: 'download', status: 'done' })).status).toBe(403);
    expect((await list(c.cmd)).find((e) => e.id === x.id)!.track).toBeTruthy();
  });
});

