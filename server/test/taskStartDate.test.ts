// A task's start date (optional, beside its deadline): entered ahead, it reaches its people on that day.
import { beforeEach, describe, expect, it } from 'vitest';
import { runAutomation } from '../src/automation';
import { clock } from '../src/core';
import { at, newTask, notificationsOf as allNotificationsOf, setup, type Ctx } from './helpers';

let c: Ctx;
beforeEach(async () => {
  c = await setup();
});

const ids = (list: { id: number }[]) => list.map((t) => t.id);
/** what was told of tasks - not the brief of the morning, which comes at seven too */
const notificationsOf = (userId: number) => allNotificationsOf(userId).filter((n) => n.type !== 'brief');

describe('a task entered ahead', () => {
  it('waits for its start date, then reaches its owner from 07:00 that day', async () => {
    const id = await newTask(c.cmd, { title: 'הכנת מסלול', ownerIds: [c.ids.s2], startDate: '2026-10-04', deadline: at('2026-10-06') });
    // the owner neither sees it nor hears of it yet
    expect((await c.s2.get(`/api/tasks/${id}`)).status).toBe(404);
    expect(ids((await c.s2.get('/api/tasks')).body)).not.toContain(id);
    expect(notificationsOf(c.ids.s2)).toEqual([]);
    // whoever opened it: apart, under "מתוזמנות" - not among the open ones
    const t = (await c.cmd.get(`/api/tasks/${id}`)).body.task;
    expect(t).toMatchObject({ startDate: '2026-10-04', scheduled: true });
    expect(ids((await c.cmd.get('/api/tasks?scope=scheduled')).body)).toEqual([id]);
    expect(ids((await c.cmd.get('/api/tasks?scope=open')).body)).not.toContain(id);
    expect(ids((await c.cmd.get('/api/my')).body.scheduled)).toEqual([id]);

    // the day before, and that morning before seven: still waiting
    clock.set(new Date(at('2026-10-03', '12:00')));
    expect(runAutomation().released).toBe(0);
    clock.set(new Date(at('2026-10-04', '06:30')));
    expect(runAutomation().released).toBe(0);
    expect((await c.s2.get(`/api/tasks/${id}`)).status).toBe(404);

    clock.set(new Date(at('2026-10-04', '07:05')));
    expect(runAutomation().released).toBe(1);
    const seen = (await c.s2.get(`/api/tasks/${id}`)).body.task;
    expect(seen.scheduled).toBe(false);
    expect(ids((await c.s2.get('/api/tasks?scope=open')).body)).toContain(id);
    expect(notificationsOf(c.ids.s2).map((n) => n.title)).toEqual(['נוספה לך משימה חדשה: "הכנת מסלול"']);
    // once
    expect(runAutomation().released).toBe(0);
    expect(notificationsOf(c.ids.s2)).toHaveLength(1);
    expect((await c.cmd.get('/api/my')).body.scheduled).toEqual([]);
  });

  it('its reminders wait for it - and one due by then is not sent on top of its announcement', async () => {
    const id = await newTask(c.cmd, { title: 'הגשת תיק', ownerIds: [c.ids.s2], startDate: '2026-10-04', deadline: at('2026-10-04', '18:00'), priority: 'high' });
    // in the 24 hours before its deadline, before it was released
    clock.set(new Date(at('2026-10-03', '20:00')));
    const r = runAutomation();
    expect(r.reminders24).toBe(0);
    expect(notificationsOf(c.ids.s2)).toEqual([]);
    clock.set(new Date(at('2026-10-04', '08:00')));
    expect(runAutomation()).toMatchObject({ released: 1, reminders24: 0 });
    expect(notificationsOf(c.ids.s2).map((n) => n.title)).toEqual(['נוספה לך משימה חדשה: "הגשת תיק"']);
    // the two-hour one still comes, in its time
    clock.set(new Date(at('2026-10-04', '16:30')));
    expect(runAutomation().reminders2).toBe(1);
    expect((await c.s2.get(`/api/tasks/${id}`)).status).toBe(200);
  });

  it('a start date of today is no different from none; one after the deadline is refused', async () => {
    const today = await newTask(c.cmd, { title: 'היום', ownerIds: [c.ids.s2], startDate: '2026-10-01' });
    expect((await c.s2.get(`/api/tasks/${today}`)).body.task.scheduled).toBe(false);
    expect(notificationsOf(c.ids.s2)).toHaveLength(1);
    const late = await c.cmd.post('/api/tasks', { title: 'אחרי', ownerIds: [c.ids.s2], startDate: '2026-10-07', deadline: at('2026-10-05') });
    expect(late.status).toBe(400);
    expect(late.body.error).toContain('תאריך ההתחלה אחרי הדד-ליין');
    expect((await c.cmd.post('/api/tasks', { title: 'לא תאריך', ownerIds: [c.ids.s2], startDate: '4.10', deadline: at('2026-10-05') })).status).toBe(400);
  });

  it('changes to it while it waits are not told to its owner; brought to today it reaches them now', async () => {
    const id = await newTask(c.cmd, { title: 'תיאום הסעות', ownerIds: [c.ids.s2], startDate: '2026-10-04', deadline: at('2026-10-06') });
    expect((await c.cmd.patch(`/api/tasks/${id}`, { deadline: at('2026-10-07'), title: 'תיאום הסעות לשטח' })).status).toBe(200);
    expect((await c.cmd.post(`/api/tasks/${id}/updates`, { body: 'לבדוק מול התחבורה' })).status).toBeLessThan(300);
    expect(notificationsOf(c.ids.s2)).toEqual([]);
    // the start date taken off: it is theirs from now, told once
    expect((await c.cmd.patch(`/api/tasks/${id}`, { startDate: null })).status).toBe(200);
    expect(notificationsOf(c.ids.s2).map((n) => n.title)).toEqual(['נוספה לך משימה חדשה: "תיאום הסעות לשטח"']);
    expect((await c.s2.get(`/api/tasks/${id}`)).body.task).toMatchObject({ scheduled: false, startDate: null });
    // given a start date ahead again: back with whoever opened it till then
    expect((await c.cmd.patch(`/api/tasks/${id}`, { startDate: '2026-10-03' })).status).toBe(200);
    expect((await c.s2.get(`/api/tasks/${id}`)).status).toBe(404);
    expect((await c.cmd.patch(`/api/tasks/${id}`, { startDate: '2026-10-09' })).status).toBe(400);
  });

  it('only whoever opened it (or the commander) sets it; a staff member sees their own entered ahead', async () => {
    const own = await newTask(c.s1, { title: 'לעצמי', ownerIds: [c.ids.s1], startDate: '2026-10-03', visibility: 'team' });
    expect((await c.s1.get(`/api/tasks/${own}`)).body.task.scheduled).toBe(true);
    expect(ids((await c.s1.get('/api/my')).body.scheduled)).toEqual([own]);
    expect(ids((await c.s1.get('/api/tasks?scope=open')).body)).not.toContain(own);
    // the rest of the staff - not yet, even one for all to see
    expect((await c.s3.get(`/api/tasks/${own}`)).status).toBe(404);
    expect((await c.cmd.get(`/api/tasks/${own}`)).body.task.scheduled).toBe(true);

    const fromCmd = await newTask(c.cmd, { title: 'מהמפקד', ownerIds: [c.ids.s1] });
    expect((await c.s1.patch(`/api/tasks/${fromCmd}`, { startDate: '2026-10-03' })).status).toBe(403);
    // the morning it starts: a word to oneself
    clock.set(new Date(at('2026-10-03', '07:30')));
    runAutomation();
    expect(notificationsOf(c.ids.s1).map((n) => n.title)).toContain('מתחילה היום: "לעצמי"');
    expect((await c.s3.get(`/api/tasks/${own}`)).status).toBe(200);
  });

  it('a task given by a staff member waits to be taken on only from its start date', async () => {
    const id = await newTask(c.s1, { title: 'הזמנת ציוד', ownerIds: [c.ids.s2], startDate: '2026-10-02' });
    expect(notificationsOf(c.ids.s2)).toEqual([]);
    clock.set(new Date(at('2026-10-02', '09:00')));
    runAutomation();
    expect(notificationsOf(c.ids.s2).map((n) => n.title)).toEqual(['מפק"צ 1 מבקש/ת להטיל עליך משימה: "הזמנת ציוד"']);
    expect((await c.s2.get(`/api/tasks/${id}`)).body.task.awaitingAccept).toBe(true);
  });
});
