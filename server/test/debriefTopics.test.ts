// Points for discussion in a debrief (נקודות לדיון), as the weekly's topics: anyone on the staff raises one while
// the debrief is a draft; whoever runs it marks it discussed with what was decided, and a task can follow.

import { beforeEach, describe, expect, it } from 'vitest';
import type { DebriefDetail } from '../../shared/types';
import { db } from '../src/db';
import { newTask, setup, type Ctx } from './helpers';

let c: Ctx;
beforeEach(async () => {
  c = await setup();
});

/** a general debrief s1 runs */
async function general(): Promise<number> {
  const res = await c.s1.post('/api/debriefs', { kind: 'general', title: 'תחקיר תרגיל לילה', occurredOn: '2026-10-08' });
  expect(res.status).toBe(200);
  return (res.body as DebriefDetail).debrief.id;
}

describe('points for discussion in a debrief', () => {
  it('anyone on the staff raises one; whoever runs the debrief settles it, with what was decided and a task', async () => {
    const id = await general();
    const empty = (await c.s2.get(`/api/debriefs/${id}`)).body as DebriefDetail;
    expect(empty.topics).toEqual([]);
    expect(empty.canAddTopic).toBe(true);

    const raised = await c.s2.post(`/api/debriefs/${id}/topics`, { title: 'עומס הציוד בהגעה לשטח', details: 'שלושה צוותים חיכו להעמסה' });
    expect(raised.status).toBe(200);
    const [topic] = (raised.body as DebriefDetail).topics;
    expect(topic).toMatchObject({ title: 'עומס הציוד בהגעה לשטח', details: 'שלושה צוותים חיכו להעמסה', done: false, outcome: '', createdBy: c.ids.s2, canEdit: true, canSettle: true });
    expect(topic.createdByName).toBeTruthy();

    // another staff member sees it, and may not change it
    const seen = ((await c.s3.get(`/api/debriefs/${id}`)).body as DebriefDetail).topics[0];
    expect(seen).toMatchObject({ id: topic.id, canEdit: false, canSettle: false });
    expect((await c.s3.patch(`/api/debrief-topics/${topic.id}`, { done: true })).status).toBe(403);
    expect((await c.s3.patch(`/api/debrief-topics/${topic.id}`, { title: 'אחר' })).status).toBe(403);
    expect((await c.s3.del(`/api/debrief-topics/${topic.id}`)).status).toBe(403);

    // its writer words it again; whoever runs the debrief marks it discussed and writes what was decided
    expect((await c.s2.patch(`/api/debrief-topics/${topic.id}`, { title: 'עומס הציוד בהעמסה' })).status).toBe(200);
    const settled = await c.s1.patch(`/api/debrief-topics/${topic.id}`, { done: true, outcome: 'העמסה יום לפני, באחריות צוות 2' });
    expect(settled.status).toBe(200);
    expect((settled.body as DebriefDetail).topics[0]).toMatchObject({ title: 'עומס הציוד בהעמסה', done: true, outcome: 'העמסה יום לפני, באחריות צוות 2' });

    // a task from it (opened as following the debrief): linked by its title, and among the debrief's tasks
    const task = await newTask(c.s1, { title: 'העמסת ציוד יום לפני כל תרגיל', ownerIds: [c.ids.s2], debriefId: id });
    const linked = await c.s1.patch(`/api/debrief-topics/${topic.id}`, { taskId: task });
    expect((linked.body as DebriefDetail).topics[0]).toMatchObject({ taskId: task, taskTitle: 'העמסת ציוד יום לפני כל תרגיל' });
    expect((linked.body as DebriefDetail).tasks.map((t) => t.id)).toContain(task);
    expect((await c.s1.patch(`/api/debrief-topics/${topic.id}`, { taskId: 999999 })).status).toBe(400);

    // the commander runs every debrief
    expect((await c.cmd.patch(`/api/debrief-topics/${topic.id}`, { done: false })).status).toBe(200);
  });

  it('a summed-up debrief is closed to the rest: only whoever runs it raises, changes or removes a point', async () => {
    const id = await general();
    const own = ((await c.s2.post(`/api/debriefs/${id}/topics`, { title: 'תיאום מול המטבח' })).body as DebriefDetail).topics[0];
    expect((await c.s1.patch(`/api/debriefs/${id}`, { status: 'final' })).status).toBe(200);

    const after = (await c.s2.get(`/api/debriefs/${id}`)).body as DebriefDetail;
    expect(after.canAddTopic).toBe(false);
    expect(after.topics[0]).toMatchObject({ canEdit: false, canSettle: false });
    expect((await c.s2.post(`/api/debriefs/${id}/topics`, { title: 'עוד נקודה' })).status).toBe(403);
    expect((await c.s2.patch(`/api/debrief-topics/${own.id}`, { title: 'שינוי' })).status).toBe(403);
    expect((await c.s2.del(`/api/debrief-topics/${own.id}`)).status).toBe(403);

    // whoever runs it still does
    expect(((await c.s1.get(`/api/debriefs/${id}`)).body as DebriefDetail).canAddTopic).toBe(true);
    expect((await c.s1.post(`/api/debriefs/${id}/topics`, { title: 'נקודה של המנחה' })).status).toBe(200);
    const removed = await c.s1.del(`/api/debrief-topics/${own.id}`);
    expect(removed.status).toBe(200);
    expect((removed.body as DebriefDetail).topics.map((t) => t.title)).toEqual(['נקודה של המנחה']);
  });

  it('in a weekly debrief the week\'s lead runs the points; a point needs words; deleting the debrief takes its points', async () => {
    const weekId = (await c.cmd.post('/api/weeks', { name: 'שבוע שטח', startDate: '2026-10-04', endDate: '2026-10-10', leadId: c.ids.s2 })).body.id as number;
    const created = await c.s2.post('/api/debriefs', { kind: 'weekly', weekId, title: 'תחקיר שבועי - שבוע שטח', occurredOn: '2026-10-11' });
    expect(created.status).toBe(200);
    const id = (created.body as DebriefDetail).debrief.id;

    const topic = ((await c.s3.post(`/api/debriefs/${id}/topics`, { title: 'שעות שינה בשבוע השטח' })).body as DebriefDetail).topics[0];
    expect((await c.s2.patch(`/api/debrief-topics/${topic.id}`, { done: true, outcome: 'נבדק מול הלו"ז' })).status).toBe(200);
    expect((await c.s1.patch(`/api/debrief-topics/${topic.id}`, { done: false })).status).toBe(403);

    expect((await c.s3.post(`/api/debriefs/${id}/topics`, { title: '   ' })).status).toBe(400);
    expect((await c.s3.post(`/api/debriefs/${id}/topics`, { title: 'x'.repeat(301) })).status).toBe(400);
    expect((await c.s3.post('/api/debriefs/999999/topics', { title: 'נקודה' })).status).toBe(404);

    expect((await c.cmd.del(`/api/debriefs/${id}`)).status).toBe(200);
    expect(db().get<{ n: number }>('SELECT count(*) AS n FROM debrief_topics')!.n).toBe(0);
  });
});
