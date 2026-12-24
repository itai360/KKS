// "בוצע אישור תוכניות עם המ"פ" on every week and track: marked by the commander, whoever holds the plan approvals
// and the one in charge - and marked by itself once the commander approves the plan.

import { beforeEach, describe, expect, it } from 'vitest';
import type { Notification, Track, Week } from '../../shared/types';
import { setup, staffMay, type Ctx } from './helpers';

let c: Ctx;
beforeEach(async () => {
  c = await setup();
});

const weekOf = async (id: number) => (await c.cmd.get(`/api/weeks/${id}`)).body.week as Week;
const trackOf = async (id: number) => ((await c.cmd.get('/api/tracks')).body as Track[]).find((t) => t.id === id)!;

describe('the plans gone over with the company commander', () => {
  it('is marked and unmarked on a week, by whom and when', async () => {
    const id = (await c.cmd.post('/api/weeks', { name: 'שבוע שטח', startDate: '2026-10-04', endDate: '2026-10-08', leadId: c.ids.s2 })).body.id as number;
    expect((await weekOf(id)).plansReviewed).toBeNull();
    expect(((await c.cmd.get('/api/weeks')).body as Week[])[0].plansReviewed).toBeNull();

    // the week's lead marks it
    const r = await c.s2.put(`/api/weeks/${id}/plans-reviewed`, { done: true });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await weekOf(id)).plansReviewed).toMatchObject({ byName: expect.any(String), at: expect.any(String) });
    expect(((await c.cmd.get('/api/weeks')).body as Week[])[0].plansReviewed).not.toBeNull();
    // and the commander takes it back
    expect((await c.cmd.put(`/api/weeks/${id}/plans-reviewed`, { done: false })).status).toBe(200);
    expect((await weekOf(id)).plansReviewed).toBeNull();

    expect((await c.cmd.put(`/api/weeks/${id}/plans-reviewed`, { done: 'yes' })).status).toBe(400);
    expect((await c.cmd.put('/api/weeks/9999/plans-reviewed', { done: true })).status).toBe(404);
  });

  it('is not for anyone on the staff - only the commander, the plans holder and the one in charge', async () => {
    await staffMay(c, { plans: false });
    const week = (await c.cmd.post('/api/weeks', { name: 'שבוע הגנה', startDate: '2026-10-11', endDate: '2026-10-15', leadId: c.ids.s2 })).body.id as number;
    const track = (await c.cmd.post('/api/tracks', { name: 'ציר בדיקה', leadId: c.ids.s1 })).body.id as number;
    expect((await c.s3.put(`/api/weeks/${week}/plans-reviewed`, { done: true })).status).toBe(403);
    expect((await c.s3.put(`/api/tracks/${track}/plans-reviewed`, { done: true })).status).toBe(403);
    expect((await c.s2.put(`/api/tracks/${track}/plans-reviewed`, { done: true })).status).toBe(403);

    // the track's lead marks the track
    expect((await c.s1.put(`/api/tracks/${track}/plans-reviewed`, { done: true })).status).toBe(200);
    expect((await trackOf(track)).plansReviewed).toMatchObject({ at: expect.any(String) });
    expect(((await c.cmd.get(`/api/tracks/${track}`)).body as { track: Track }).track.plansReviewed).not.toBeNull();

    // where the staff hold the plan approvals, any of them may
    await staffMay(c, { plans: true });
    expect((await c.s3.put(`/api/weeks/${week}/plans-reviewed`, { done: true })).status).toBe(200);
  });

  it('is marked by itself when the commander approves the plan, and kept as it was after', async () => {
    const week = (await c.cmd.post('/api/weeks', { name: 'שבוע התקפה', startDate: '2026-10-04', endDate: '2026-10-08', leadId: c.ids.s1 })).body.id as number;
    await c.cmd.post('/api/events', { title: 'תרגיל התקפה', date: '2026-10-06', startTime: '06:00', endTime: '20:00', ownerId: c.ids.s1, location: 'שטח' });
    const ok = await c.cmd.post(`/api/plans/${week}/approve`, { by: 'מח"ט', on: '2026-10-01' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const marked = (await weekOf(week)).plansReviewed;
    expect(marked).not.toBeNull();
    // approved again: the first mark stays
    expect((await c.cmd.post(`/api/plans/${week}/approve`, { by: 'מח"ט', on: '2026-10-02' })).status).toBe(200);
    expect((await weekOf(week)).plansReviewed).toEqual(marked);

    const track = (await c.cmd.post('/api/tracks', { name: 'תרגיל', leadId: c.ids.s2 })).body.id as number;
    const t = await c.cmd.post(`/api/plans/tracks/${track}/approve`, { by: 'מח"ט', on: '2026-10-01' });
    expect(t.status, JSON.stringify(t.body)).toBe(200);
    expect((await trackOf(track)).plansReviewed).not.toBeNull();
  });
});

describe('the CR before it - an experienced מפק"צ goes over the plans of the one running the week', () => {
  const bell = async (who: 'cmd' | 's1' | 's2' | 's3') =>
    ((await c[who].get('/api/notifications')).body as Notification[]).filter((n) => !n.finished && n.type.startsWith('plans_cr')).map((n) => n.type);
  const newWeek = async () => (await c.cmd.post('/api/weeks', { name: 'שבוע שטח', startDate: '2026-10-04', endDate: '2026-10-08', leadId: c.ids.s1 })).body.id as number;

  it('is chosen, noted, sent and marked done - each one hears their part, and it leaves the bell when done', async () => {
    const id = await newWeek();
    expect((await weekOf(id)).plansCr).toBeNull();
    // the week's lead chooses who; not themselves
    expect((await c.s1.put(`/api/weeks/${id}/plans-cr`, { reviewerId: c.ids.s1 })).status).toBe(400);
    const chosen = await c.s1.put(`/api/weeks/${id}/plans-cr`, { reviewerId: c.ids.s2 });
    expect(chosen.status, JSON.stringify(chosen.body)).toBe(200);
    expect(chosen.body.plansCr).toEqual({ reviewerId: c.ids.s2, reviewerName: 'מפק"צ 2', at: null, notes: '' });
    expect(await bell('s2')).toEqual(['plans_cr']);

    // the notes are kept quietly, and go to the lead when sent
    await c.s2.put(`/api/weeks/${id}/plans-cr`, { notes: 'חסר מתאר גיבוי לגשם' });
    expect(await bell('s1')).toEqual([]);
    expect((await c.s2.put(`/api/weeks/${id}/plans-cr`, { notes: 'חסר מתאר גיבוי לגשם', send: true })).status).toBe(200);
    await c.s2.put(`/api/weeks/${id}/plans-cr`, { notes: 'חסר מתאר גיבוי לגשם ולחום', send: true });
    expect(await bell('s1')).toEqual(['plans_cr_notes']);

    const done = await c.s2.put(`/api/weeks/${id}/plans-cr`, { done: true });
    expect(done.body.plansCr).toMatchObject({ at: expect.any(String), notes: 'חסר מתאר גיבוי לגשם ולחום' });
    expect(await bell('s2')).toEqual([]);
    expect(await bell('s1')).toEqual(['plans_cr_done']);
    expect(await bell('cmd')).toEqual(['plans_cr_done']);
    // done: another is chosen only after the mark is taken off
    expect((await c.cmd.put(`/api/weeks/${id}/plans-cr`, { reviewerId: c.ids.s3 })).status).toBe(400);

    // the company commander's approval comes after it
    await c.cmd.put(`/api/weeks/${id}/plans-reviewed`, { done: true });
    expect(await bell('cmd')).toEqual([]);
    expect(await bell('s1')).toEqual([]);
  });

  it('is filled in by the one chosen and the commander alone', async () => {
    const id = await newWeek();
    expect((await c.cmd.put(`/api/weeks/${id}/plans-cr`, { done: true })).status).toBe(400);
    await c.cmd.put(`/api/weeks/${id}/plans-cr`, { reviewerId: c.ids.s2 });
    // the lead does not pass their own plans, nor does anyone else
    expect((await c.s1.put(`/api/weeks/${id}/plans-cr`, { done: true })).status).toBe(403);
    expect((await c.s3.put(`/api/weeks/${id}/plans-cr`, { notes: 'x' })).status).toBe(403);
    expect((await c.cmd.put(`/api/weeks/${id}/plans-cr`, { reviewerId: c.ids.cmd })).status).toBe(400);
    expect((await c.cmd.put(`/api/weeks/${id}/plans-cr`, { send: true })).status).toBe(400);
    expect((await c.cmd.put('/api/weeks/9999/plans-cr', { reviewerId: c.ids.s2 })).status).toBe(404);
    expect((await c.cmd.put(`/api/weeks/${id}/plans-cr`, { done: true })).status).toBe(200);
    expect((await c.s2.put(`/api/weeks/${id}/plans-cr`, { done: false })).body.plansCr.at).toBeNull();

    // where the plans are not the staff's, only the commander and the week's lead choose
    await staffMay(c, { plans: false });
    expect((await c.s3.put(`/api/weeks/${id}/plans-cr`, { reviewerId: c.ids.s3 })).status).toBe(403);
    expect((await c.s1.put(`/api/weeks/${id}/plans-cr`, { reviewerId: c.ids.s3 })).status).toBe(200);
  });

  it('is nobody’s once the one chosen became the week’s lead', async () => {
    const id = await newWeek();
    await c.cmd.put(`/api/weeks/${id}/plans-cr`, { reviewerId: c.ids.s2 });
    await c.cmd.patch(`/api/weeks/${id}`, { leadId: c.ids.s2 });
    expect((await weekOf(id)).plansCr).toBeNull();
    expect(await bell('s2')).toEqual([]);
    expect((await c.s2.put(`/api/weeks/${id}/plans-cr`, { done: true })).status).toBe(403);
    expect((await c.s2.put(`/api/weeks/${id}/plans-cr`, { reviewerId: c.ids.s1 })).body.plansCr.reviewerId).toBe(c.ids.s1);
  });
});
