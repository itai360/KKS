// The commander's control panel (server/src/panel.ts): each number is the number of the screen it leads to.

import { beforeEach, describe, expect, it } from 'vitest';
import { STAFF_CHECK_ITEMS } from '../../shared/staffChecks';
import type { AttentionItem, PanelAhead, PanelData } from '../../shared/types';
import { setup, type Ctx } from './helpers';

let c: Ctx;
let team: number;
let noa: number;
let dan: number;
const panel = async () => (await c.cmd.get('/api/panel')).body as PanelData;
const attention = async () => (await c.cmd.get('/api/dashboard')).body.attention as AttentionItem[];
const ok = async (r: PromiseLike<{ status: number; body: unknown }>) => {
  const res = await r;
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as Record<string, any>;
};

// today: Thursday 1.10.2026
beforeEach(async () => {
  c = await setup();
  const teams = (await ok(c.cmd.post('/api/teams', { name: 'צוות 1', commanderId: c.ids.s1 }))) as unknown as { id: number }[];
  team = teams[0].id;
  const cadet = async (firstName: string, teamId: number | null) => (await ok(c.cmd.post('/api/cadets', { firstName, lastName: 'ברק', personalNumber: '', teamId }))).cadet.id as number;
  noa = await cadet('נועה', team);
  dan = await cadet('דן', team);
  await cadet('גל', null);
  await ok(c.cmd.patch('/api/settings', { startDate: '2026-09-20', endDate: '2026-10-31' }));
});

describe('the control panel', () => {
  it("is the commander's alone", async () => {
    expect((await c.s1.get('/api/panel')).status).toBe(403);
    expect((await c.s1.get('/api/panel/ahead')).status).toBe(403);
  });

  it('a course with nothing in it yet has an empty panel, not an error', async () => {
    const empty = await setup();
    const p = (await ok(empty.cmd.get('/api/panel'))) as unknown as PanelData;
    expect(p.course).toEqual({ index: null, total: 0, daysLeft: null });
    expect(p.cadets).toMatchObject({ active: 0, away: [], committees: [], talks: { done: 0, total: 0 } });
    expect(p.teams).toEqual([]);
    expect(p.prep).toBeNull();
    expect(p.waiting).toEqual([]);
    expect((await ok(empty.cmd.get('/api/panel/ahead'))).events).toEqual([]);
  });

  it('the cadets: who is absent today (once each), exemptions, notes near the limit and talks not held', async () => {
    await ok(c.cmd.post('/api/cadet-absences', { cadetId: noa, startDate: '2026-09-30', endDate: '2026-10-02', kind: 'g' }));
    await ok(c.s1.post('/api/cadet-absences', { cadetId: noa, startDate: '2026-10-01', endDate: '2026-10-01', kind: 'other', note: 'תור' }));
    await ok(c.cmd.post('/api/cadet-absences', { cadetId: dan, startDate: '2026-10-02', endDate: '2026-10-03', kind: 'b' })); // from tomorrow
    await ok(c.cmd.post(`/api/cadets/${dan}/exemptions`, { subject: 'ריצה' }));
    for (const body of ['איחור למסדר', 'איחור שני']) await ok(c.cmd.post(`/api/cadets/${dan}/records`, { kind: 'discipline', body, formal: true }));

    let p = await panel();
    expect(p.cadets.active).toBe(3);
    expect(p.cadets.away.map((a) => a.name)).toEqual(['נועה ברק']);
    expect(p.cadets.exempt).toBe(1);
    expect(p.cadets.nearLimit).toEqual([{ cadetId: dan, name: 'דן ברק', notes: 2 }]);
    expect(p.cadets.noteTalks).toBe(2);
    expect(p.cadets.week).toEqual({ events: 2, notes: 2 });
    const mine = p.teams.find((t) => t.id === team)!;
    expect(mine).toMatchObject({ commanderId: c.ids.s1, cadets: 2, away: 1, notes: 2 });
    expect(p.teams.find((t) => t.id === null)).toMatchObject({ cadets: 1, commanderId: null });

    // one talk held: it is off the count
    const file = (await ok(c.s1.get(`/api/evaluations/${dan}`))) as { discipline?: { id: number }[] };
    await ok(c.s1.put(`/api/records/${file.discipline![0].id}/note-talk`, { done: true }));
    p = await panel();
    expect(p.cadets.noteTalks).toBe(1);
  });

  it("the team's tracking and the company commander's own talks are counted apart", async () => {
    await ok(c.s1.put(`/api/staff-checks/${noa}/opening_talk`, { done: true }));
    await ok(c.cmd.put(`/api/staff-checks/${noa}/company_talk`, { done: true }));
    const p = await panel();
    expect(p.cadets.talks).toEqual({ done: 1, total: 3 });
    expect(p.teams.find((t) => t.id === team)!.checks).toEqual({ done: 1, total: 2 * (STAFF_CHECK_ITEMS.length - 1) });
  });

  it('the experiences as their screens have them: running, starting soon, waiting for feedback - the company roles apart', async () => {
    const add = (role: string, startDate: string, endDate: string) => ok(c.cmd.post('/api/experiences', { cadetId: noa, role, startDate, endDate, mentorId: c.ids.s1 }));
    await add('מ"מ', '2026-09-30', '2026-10-02');
    await add('מ"מ', '2026-10-05', '2026-10-06');
    await add('מ"מ', '2026-10-20', '2026-10-21'); // further than a week
    await add('מ"מ', '2026-09-20', '2026-09-21');
    await add('קב"ט', '2026-09-20', '2026-09-22');
    const { experiences, company } = (await panel()).cadets;
    expect(experiences).toEqual({ active: 1, upcoming: 1, awaitingFeedback: 1 });
    expect(company).toEqual({ active: 0, awaitingFeedback: 1 });
  });

  it('where the course stands, the week being prepared and tomorrow', async () => {
    const week = async (name: string, startDate: string, endDate: string) => (await ok(c.cmd.post('/api/weeks', { name, startDate, endDate, leadId: c.ids.s1 }))).id as number;
    const now = await week('שבוע פרט', '2026-09-27', '2026-10-03');
    const next = await week('שבוע שטח', '2026-10-04', '2026-10-10');
    await ok(c.cmd.post('/api/events', { title: 'מסדר בוקר', date: '2026-10-02', startTime: '08:00', endTime: '08:30' }));
    const file = await ok(c.s2.post('/api/activity-files', { weekId: next, title: 'תיק ניווט' }));
    await ok(c.s2.post('/api/activity-files', { weekId: next, title: 'תיק מסע' }));
    await ok(c.cmd.patch(`/api/activity-files/${file.id}`, { status: 'company_approved' }));

    let p = await panel();
    expect(p.course).toEqual({ index: 1, total: 2, daysLeft: 30 });
    expect(p.tomorrow).toMatchObject({ date: '2026-10-02', events: [{ title: 'מסדר בוקר', startTime: '08:00' }] });
    expect(p.prep).toMatchObject({ weekId: next, windowWeekId: now, plan: 'draft', window: 'draft', reviewed: false, cr: { reviewerName: null, done: false }, files: { ready: 1, total: 2 } });

    await ok(c.cmd.put(`/api/weeks/${next}/plans-reviewed`, { done: true }));
    p = await panel();
    expect(p.prep!.reviewed).toBe(true);
  });

  it('the main events ahead, by date - without the routine, and without what is behind', async () => {
    const event = (title: string, date: string) => ok(c.cmd.post('/api/events', { title, date, startTime: '08:00', endTime: '12:00' }));
    await event('מבחן אמצע', '2026-10-08');
    await event('ועדת הערכה', '2026-10-05');
    await event('ארוחת צהריים', '2026-10-05');
    await event('מבחן פתיחה', '2026-09-28');
    await event('מבחן סוף', '2026-12-20'); // too far
    const ahead = (await ok(c.cmd.get('/api/panel/ahead'))) as unknown as PanelAhead;
    expect(ahead.loading).toBe(false);
    expect(ahead.events.map((e) => e.title)).toEqual(['ועדת הערכה', 'מבחן אמצע']);
  });

  it('what waits on other screens is there only while there is something in it', async () => {
    expect((await panel()).waiting).toEqual([]);
    await ok(c.cmd.post('/api/announcements', { title: 'שינוי בלו"ז', requireAck: true }));
    expect((await panel()).waiting).toEqual([{ key: 'announcements', label: expect.any(String), n: 1, link: '/announcements' }]);
  });
});

describe("what waits for the commander's approval is in the overview", () => {
  it('a debrief its lead sent and an activity file at its approval - until they are approved', async () => {
    const week = (await ok(c.cmd.post('/api/weeks', { name: 'שבוע פרט', startDate: '2026-09-27', endDate: '2026-10-03', leadId: c.ids.s1 }))).id as number;
    const file = await ok(c.s1.post('/api/activity-files', { weekId: week, title: 'תיק מסע' }));
    const approvals = async () => (await attention()).filter((a) => a.kind === 'approval');
    expect(await approvals()).toEqual([]);

    await ok(c.s1.patch(`/api/activity-files/${file.id}`, { status: 'awaiting' }));
    expect(await approvals()).toEqual([expect.objectContaining({ title: 'תיק פעילות: תיק מסע', link: '/activity-files' })]);
    // the staff's own overview is not asked to approve it
    const own = (await c.s2.get('/api/dashboard')).body.attention as AttentionItem[];
    expect(own.filter((a) => a.kind === 'approval')).toEqual([]);

    await ok(c.cmd.patch(`/api/activity-files/${file.id}`, { status: 'company_approved' }));
    expect(await approvals()).toEqual([]);

    const debrief = (await ok(c.s1.post('/api/debriefs', { kind: 'weekly', weekId: week, title: 'תחקיר שבועי', occurredOn: '2026-10-01' }))).debrief.id as number;
    expect(await approvals()).toEqual([]);
    // what the staff added to it waits on the debrief's own screen
    await ok(c.s2.post(`/api/debriefs/${debrief}/contributions`, { answers: { headline: 'תוספת' } }));
    expect((await panel()).waiting).toEqual([{ key: 'contributions', label: expect.any(String), n: 1, link: `/debriefs/${debrief}` }]);
    // gone over and filled in, its lead sends it: it waits for the commander
    const { contributions } = (await ok(c.s1.get(`/api/debriefs/${debrief}/contributions`))) as { contributions?: { points: { id: number }[] }[] };
    await ok(c.s1.post(`/api/debriefs/${debrief}/contributions/review`, { pointIds: contributions![0].points.map((p) => p.id), decision: 'rejected' }));
    expect((await panel()).waiting).toEqual([]);
    await ok(c.s1.patch(`/api/debriefs/${debrief}`, { answers: { goals: [{ goal: 'פרט', status: 'partial', note: 'חסר זמן' }], rating: 3 } }));
    await ok(c.s1.post(`/api/debriefs/${debrief}/items`, { kind: 'lesson', horizon: 'next', body: 'להקדים את התרגיל' }));
    await ok(c.s1.patch(`/api/debriefs/${debrief}`, { status: 'final' }));
    expect(await approvals()).toEqual([expect.objectContaining({ link: `/debriefs/${debrief}` })]);
  });
});
