// Previous courses: ending a course keeps it whole, the next one starts clean with what carries
// over, and anyone on the staff reads an earlier course on every screen - read only.

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CourseArchive, CoursesOverview, PreviousCourseDebriefs, PreviousCycleDebrief, PreviousCycleWeek, PreviousTrackDebriefs, PreviousWeekDebriefs, SnapshotInfo, TrackDetail } from '../../shared/types';
import { config } from '../src/core';
import { Db, db, migrate } from '../src/db';
import { setSnapshotProvider, toPrune } from '../src/snapshots';
import { newTask, setup, staffMay, type Ctx } from './helpers';

let c: Ctx;
beforeEach(async () => {
  config.dataDir = mkdtempSync(join(tmpdir(), 'kks-courses-'));
  setSnapshotProvider(null);
  c = await setup();
});
afterEach(() => setSnapshotProvider(null));

const count = (table: string) => db().get<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)!.n;

/** a course with a bit of everything */
async function fillCourse() {
  await c.cmd.patch('/api/settings', { courseName: 'קורס קק"ס - מחזור 52' });
  const team = (await c.cmd.post('/api/teams', { name: 'צוות אלון', commanderId: c.ids.s1 })).body[0].id;
  await c.cmd.post('/api/cadets', { firstName: 'נועה', lastName: 'כהן', teamId: team });
  const week = (await c.cmd.post('/api/weeks', { name: 'שבוע שטח', startDate: '2026-09-27', endDate: '2026-10-01', leadId: c.ids.s1 })).body;
  const weekId = week.week?.id ?? week.id;
  await c.cmd.post('/api/events', { date: '2026-10-01', startTime: '08:00', title: 'מסדר בוקר' });
  await newTask(c.cmd, { title: 'הזמנת תחמושת', ownerIds: [c.ids.s1], weekId });
  await c.cmd.post('/api/recurring', { title: 'דוח בוקר', frequency: 'daily', time: '08:00', assignee: 'all' });
  // a debrief with a lesson for the next cycle, and one without
  const kept = (await c.s1.post('/api/debriefs', { kind: 'weekly', weekId, title: 'תחקיר שבועי - שבוע שטח', occurredOn: '2026-10-01' })).body.debrief.id;
  await c.s1.post(`/api/debriefs/${kept}/items`, { kind: 'lesson', horizon: 'next', body: 'להקדים את תרגיל ההגנה ליום שני' });
  await c.s1.post(`/api/debriefs/${kept}/items`, { kind: 'lesson', horizon: 'now', body: 'תדריך בטיחות יום לפני' });
  await c.s2.post('/api/debriefs', { title: 'תחקיר מטווח', occurredOn: '2026-09-30' });
  // the staff's absences: one over, one ahead
  await c.s2.post('/api/absences', { startDate: '2026-10-05', endDate: '2026-10-07' });
  db().run("INSERT INTO absences(user_id, start_date, end_date, created_at) VALUES (?, '2026-09-01', '2026-09-03', '2026-08-30T10:00:00Z')", c.ids.s3);
  return { weekId, team };
}

const startNew = (body: object = {}) => c.cmd.post('/api/courses/new', { archiveName: 'מחזור 52', name: 'קורס קק"ס - מחזור 53', startDate: '2027-03-07', endDate: '2027-08-26', ...body });

describe('previous courses', () => {
  it('only the commander manages them and ends a course - anyone opens one to read', async () => {
    expect((await c.s1.get('/api/courses')).status).toBe(403);
    expect((await c.s1.post('/api/courses/new', { archiveName: 'א', name: 'ב' })).status).toBe(403);
    expect((await c.s1.post('/api/courses/view', { id: 1 })).status).toBe(404);
    expect((await c.s1.get('/api/courses/archives')).body).toEqual([]);
    const o = (await c.cmd.get('/api/courses')).body as CoursesOverview;
    expect(o.archives).toEqual([]);
    expect(o.viewing).toBeNull();
  });

  it('ending a course keeps it whole and starts the next one with what carries over', async () => {
    await fillCourse();
    const before = (await c.cmd.get('/api/courses')).body as CoursesOverview;
    expect(before.current).toMatchObject({ name: 'קורס קק"ס - מחזור 52', startDate: '2026-09-27', endDate: '2026-10-01' });
    expect(before.current.stats).toMatchObject({ tasks: 1, weeks: 1, events: 1, cadets: 1, debriefs: 2, lessons: 1 });

    const res = await startNew();
    expect(res.status).toBe(200);
    const archive = res.body as CourseArchive;
    expect(archive).toMatchObject({ name: 'מחזור 52', startDate: '2026-09-27', endDate: '2026-10-01', archivedByName: 'מפקד הקורס' });
    expect(archive.stats).toMatchObject({ tasks: 1, cadets: 1 });

    // dated unfinished work continues; the ended course stays in its archive
    for (const t of ['weeks', 'events', 'cadets', 'notifications', 'activity']) expect(count(t), t).toBe(0);
    const settings = (await c.cmd.get('/api/settings')).body;
    expect(settings).toMatchObject({ courseName: 'קורס קק"ס - מחזור 53', startDate: '2027-03-07', endDate: '2027-08-26' });
    // ...with the people, the teams, the recurring tasks - and everyone still signed in
    expect(count('users')).toBe(4);
    expect(count('teams')).toBe(1);
    expect(count('recurring_rules')).toBe(1);
    expect((await c.s1.get('/api/my')).status).toBe(200);
    // the lessons bank carries over, not tied to a week of the course that ended; the other debrief stays behind
    const bank = (await c.cmd.get('/api/lessons')).body as { body: string }[];
    expect(bank.map((l) => l.body)).toEqual(['להקדים את תרגיל ההגנה ליום שני']);
    expect(db().all('SELECT week_id, event_id FROM debriefs')).toEqual([{ week_id: null, event_id: null }]);
    expect(count('debrief_items')).toBe(1);
    // the absence still ahead stays
    expect(db().all<{ start_date: string }>('SELECT start_date FROM absences').map((a) => a.start_date)).toEqual(['2026-10-05']);
    expect(db().all('PRAGMA foreign_key_check')).toEqual([]);

    const after = (await c.cmd.get('/api/courses')).body as CoursesOverview;
    expect(after.archives.map((a) => a.name)).toEqual(['מחזור 52']);
    expect(after.current.stats.tasks).toBe(1);
    // the archive is not one of the backups, and is never pruned
    expect(((await c.cmd.get('/api/admin/snapshots')).body as SnapshotInfo[]).some((s) => s.label === 'archive')).toBe(false);
  });

  it('the commander reads a previous course on every screen, read only, then goes back', async () => {
    await fillCourse();
    const { id } = (await startNew()).body as CourseArchive;
    await newTask(c.cmd, { title: 'משימה בקורס החדש', ownerIds: [c.ids.s2] });

    expect((await c.cmd.post('/api/courses/view', { id: 999 })).status).toBe(404);
    const opened = await c.cmd.post('/api/courses/view', { id });
    expect(opened.status).toBe(200);
    expect(String(opened.headers['set-cookie'])).toContain('HttpOnly');

    const titles = async () => ((await c.cmd.get('/api/tasks')).body as { title: string }[]).map((t) => t.title);
    expect(await titles()).toEqual(['הזמנת תחמושת']);
    expect((await c.cmd.get('/api/settings')).body.courseName).toBe('קורס קק"ס - מחזור 52');
    expect(((await c.cmd.get('/api/cadets')).body as unknown[]).length).toBe(1);
    expect(((await c.cmd.get('/api/weeks')).body as { name: string }[]).map((w) => w.name)).toEqual(['שבוע שטח']);
    const me = (await c.cmd.get('/api/auth/me')).body;
    expect(me.course).toEqual({ id, name: 'מחזור 52' });
    expect((await c.cmd.get('/api/courses')).body.viewing).toBe(id);

    // nothing changes while it is open
    const write = await c.cmd.post('/api/tasks', { title: 'לא אמור להיווצר', ownerIds: [c.ids.s1], deadline: '2026-10-05T15:00:00.000Z' });
    expect(write.status).toBe(403);
    expect(write.body.error).toContain('לקריאה בלבד');
    // the staff keep working on the current course
    expect(((await c.s1.get('/api/settings')).body as { courseName: string }).courseName).toBe('קורס קק"ס - מחזור 53');

    expect((await c.cmd.post('/api/courses/view', { id: null })).status).toBe(200);
    expect(await titles()).toEqual(['הזמנת תחמושת', 'משימה בקורס החדש']);
    expect((await c.cmd.get('/api/auth/me')).body.course).toBeNull();
  });

  it('signing out closes the previous course', async () => {
    await fillCourse();
    const { id } = (await startNew()).body as CourseArchive;
    await c.cmd.post('/api/courses/view', { id });
    const out = await c.cmd.post('/api/auth/logout', {});
    expect(String(out.headers['set-cookie'])).toMatch(/kks_course=;/);
  });

  it('when the course cannot be kept, nothing is cleared', async () => {
    await fillCourse();
    setSnapshotProvider({
      list: async () => [],
      take: async () => {
        throw new Error('storage down');
      },
      fetch: async () => undefined,
    });
    const res = await startNew();
    expect(res.status).toBe(503);
    expect(res.body.error).toContain('לא נמחק דבר');
    expect(count('tasks')).toBe(1);
    expect(count('course_archives')).toBe(0);
    expect((await c.cmd.get('/api/settings')).body.courseName).toBe('קורס קק"ס - מחזור 52');
  });

  it('a restore from a backup keeps the list of previous courses', async () => {
    await c.cmd.post('/api/admin/snapshots', {});
    const [snap] = (await c.cmd.get('/api/admin/snapshots')).body as SnapshotInfo[];
    await fillCourse();
    await startNew();
    await c.cmd.post(`/api/admin/snapshots/${snap.id}/restore`, {});
    expect(((await c.cmd.get('/api/courses')).body as CoursesOverview).archives.map((a) => a.name)).toEqual(['מחזור 52']);
  });

  it('asks for both names and dates in order', async () => {
    expect((await c.cmd.post('/api/courses/new', { archiveName: '', name: 'ב' })).body.error).toContain('חסר שם לקורס שמסתיים');
    expect((await startNew({ startDate: '2027-09-01', endDate: '2027-03-01' })).body.error).toContain('תאריך הסיום לפני');
    expect(count('course_archives')).toBe(0);
  });
});

describe('the same week in the previous course', () => {
  it('shows what was done in it and repeats it here, at the same point of the week', async () => {
    const { weekId } = await fillCourse();
    await newTask(c.cmd, { title: 'הכנת שטח האימונים', ownerIds: [c.ids.s1], weekId, deadline: '2026-09-29T09:00:00.000Z', priority: 'high' }); // Tuesday 12:00
    // a copy for each - one item; a recurring task's and a cadet's are not repeated
    await newTask(c.cmd, { title: 'קריאת נוהל בטיחות', ownerIds: [c.ids.s2, c.ids.s3], assignMode: 'copies', weekId, deadline: '2026-09-30T15:00:00.000Z' });
    const rule = (await c.cmd.post('/api/recurring', { title: 'דוח בוקר', frequency: 'daily', time: '08:00', assignee: 'all' })).body[0].id;
    const cadet = db().get<{ id: number }>('SELECT id FROM cadets LIMIT 1')!.id;
    const t1 = await newTask(c.cmd, { title: 'משימה של חוק חוזר', ownerIds: [c.ids.s1], weekId, deadline: '2026-09-30T05:00:00.000Z' });
    const t2 = await newTask(c.cmd, { title: 'שיחה עם הצוערת', ownerIds: [c.ids.s1], weekId, deadline: '2026-09-30T06:00:00.000Z' });
    db().run('UPDATE tasks SET recurring_rule_id = ? WHERE id = ?', rule, t1);
    db().run('UPDATE tasks SET cadet_id = ? WHERE id = ?', cadet, t2);
    expect((await c.cmd.get(`/api/weeks/${weekId}/previous-cycle`)).body).toBeNull(); // no previous course yet
    await startNew();
    const next = (await c.cmd.post('/api/weeks', { name: 'שבוע שטח', startDate: '2027-03-07', endDate: '2027-03-11', leadId: c.ids.s2 })).body;
    const nextId = next.week?.id ?? next.id;

    const prev = (await c.s2.get(`/api/weeks/${nextId}/previous-cycle`)).body as PreviousCycleWeek;
    expect(prev).toMatchObject({ archiveName: 'מחזור 52', week: { name: 'שבוע שטח', startDate: '2026-09-27' } });
    const field = prev.tasks.find((t) => t.title === 'הכנת שטח האימונים')!;
    expect(field).toMatchObject({ dayOffset: 2, time: '12:00', ownerName: 'מפק"צ 1', assigneeName: 'מפק"צ 1', priority: 'high', exists: false });
    // someone who left the staff: the week's lead gets it
    db().run('UPDATE users SET active = 0 WHERE id = ?', c.ids.s1);
    expect(((await c.s2.get(`/api/weeks/${nextId}/previous-cycle`)).body as PreviousCycleWeek).tasks.find((t) => t.id === field.id)!.assigneeName).toBe('מפק"צ 2');

    expect(prev.tasks.map((t) => t.title).sort()).toEqual(['הזמנת תחמושת', 'הכנת שטח האימונים', 'קריאת נוהל בטיחות'].sort());
    expect(prev.tasks.find((t) => t.title === 'קריאת נוהל בטיחות')).toMatchObject({ people: 2, assigneeName: null });
    const ids = prev.tasks.map((t) => t.id);
    // another week's lead copies too where the commander lets the staff manage the weeks; here he does not
    await staffMay(c, { weeks: false });
    expect((await c.s3.post(`/api/weeks/${nextId}/previous-cycle/copy`, { archiveId: prev.archiveId, taskIds: ids })).status).toBe(403);
    const copied = await c.s2.post(`/api/weeks/${nextId}/previous-cycle/copy`, { archiveId: prev.archiveId, taskIds: ids });
    expect(copied.body).toEqual({ created: ids.length, skipped: 0 });
    const made = db().get<{ deadline: string; owner_id: number; priority: string; week_id: number }>("SELECT deadline, owner_id, priority, week_id FROM tasks WHERE title = 'הכנת שטח האימונים'")!;
    expect(made).toEqual({ deadline: '2027-03-09T10:00:00.000Z', owner_id: c.ids.s2, priority: 'high', week_id: nextId }); // Tuesday 12:00 (winter time)
    // once is enough
    expect(db().all<{ owner_id: number }>("SELECT owner_id FROM tasks WHERE title = 'קריאת נוהל בטיחות' ORDER BY owner_id").map((t) => t.owner_id)).toEqual([c.ids.s2, c.ids.s3]);
    expect((await c.s2.post(`/api/weeks/${nextId}/previous-cycle/copy`, { archiveId: prev.archiveId, taskIds: ids })).body).toEqual({ created: 0, skipped: ids.length });
    expect(((await c.s2.get(`/api/weeks/${nextId}/previous-cycle`)).body as PreviousCycleWeek).tasks.every((t) => t.exists)).toBe(true);
  });

  it('links the week to its debrief then, with the lessons it kept for this cycle - to read, not to change', async () => {
    const { weekId } = await fillCourse();
    // a second weekly debrief of the week, earlier: shown too, after the week's latest
    const twice = await c.s1.post('/api/debriefs', { kind: 'weekly', weekId, title: 'תחקיר שבועי כפול', occurredOn: '2026-09-28' });
    // the week's own weekly debrief said which lesson plans to improve for the next cycle
    const own = db().get<{ id: number }>("SELECT id FROM debriefs WHERE title = 'תחקיר שבועי - שבוע שטח'")!.id;
    expect(
      (await c.s1.patch(`/api/debriefs/${own}`, { answers: { plans: [{ plan: 'ניהול מטווח', improvement: 'לקצר את התדריך', owner: { kind: 'user', id: c.ids.s1, name: 'מפק"צ 1' } }, { plan: '', improvement: 'בלי מערך' }] } })).status,
    ).toBe(200);
    await startNew();
    const next = (await c.cmd.post('/api/weeks', { name: 'שבוע שטח', startDate: '2027-03-07', endDate: '2027-03-11', leadId: c.ids.s2 })).body;
    const nextId = next.week?.id ?? next.id;
    const other = (await c.cmd.post('/api/weeks', { name: 'שבוע חדש לגמרי', startDate: '2027-03-14', endDate: '2027-03-18' })).body;
    const otherId = other.week?.id ?? other.id;

    // the lesson came over in the lessons bank: it is decided on in the week, and only counted here
    let prev = (await c.s3.get(`/api/weeks/${nextId}/previous-cycle`)).body as PreviousCycleWeek;
    // ...with every other debrief held in the week's days (the range's, given no week)
    expect(prev.debriefs).toMatchObject([
      { kind: 'weekly', title: 'תחקיר שבועי - שבוע שטח', occurredOn: '2026-10-01', lessons: [], inBank: 1 },
      { kind: 'weekly', title: 'תחקיר שבועי כפול' },
      { kind: 'general', title: 'תחקיר מטווח', occurredOn: '2026-09-30' },
    ]);
    // a course that did not take the bank: the lesson itself (the one for "now" is not for this cycle)
    db().run("DELETE FROM debrief_items WHERE kind = 'lesson' AND horizon = 'next'");
    prev = (await c.s3.get(`/api/weeks/${nextId}/previous-cycle`)).body as PreviousCycleWeek;
    expect(prev.debriefs[0]).toMatchObject({ lessons: [{ body: 'להקדים את תרגיל ההגנה ליום שני' }], inBank: 0 });
    // and the plans to improve before this cycle gives them (a row without a plan is not one)
    expect(prev.debriefs[0].plans).toEqual([{ plan: 'ניהול מטווח', improvement: 'לקצר את התדריך', ownerName: 'מפק"צ 1' }]);
    const debriefId = prev.debriefs[0].id;

    // the weeks list: each week with its debrief then - none for a week that was not there
    const list = (await c.s3.get('/api/weeks-previous-debriefs')).body as PreviousWeekDebriefs;
    expect(list.archiveName).toBe('מחזור 52');
    expect(list.weeks[nextId]).toEqual([
      { id: debriefId, kind: 'weekly', title: 'תחקיר שבועי - שבוע שטח', lessons: 1, plans: 1 },
      { id: twice.body.debrief.id, kind: 'weekly', title: 'תחקיר שבועי כפול', lessons: 0, plans: 0 },
      { id: prev.debriefs[2].id, kind: 'general', title: 'תחקיר מטווח', lessons: 0, plans: 0 },
    ]);
    expect(list.weeks[otherId]).toBeUndefined();

    // read by anyone on the staff: all of it, and nothing in it to change or to follow into this course
    const read = await c.s3.get(`/api/weeks/${nextId}/previous-cycle/debriefs/${debriefId}`);
    expect(read.status).toBe(200);
    const d = read.body as PreviousCycleDebrief;
    expect(d).toMatchObject({ courseName: 'מחזור 52', canAddTopic: false, tasks: [], debrief: { title: 'תחקיר שבועי - שבוע שטח', canEdit: false, canSumUp: false, canContribute: false } });
    expect(d.items.map((i) => i.body).sort()).toEqual(['להקדים את תרגיל ההגנה ליום שני', 'תדריך בטיחות יום לפני'].sort());
    expect(d.items.every((i) => i.taskId === null)).toBe(true);
    // only that week's debriefs, from the week that repeats it
    expect((await c.s3.get(`/api/weeks/${nextId}/previous-cycle/debriefs/999`)).status).toBe(404);
    expect((await c.s3.get(`/api/weeks/${otherId}/previous-cycle/debriefs/${debriefId}`)).status).toBe(404);
    expect((await c.s3.get(`/api/weeks/${nextId}/previous-cycle/debriefs/${twice.body.debrief.id}`)).status).toBe(200);
    expect((await c.s3.get(`/api/weeks/${nextId}/previous-cycle/debriefs/${prev.debriefs[2].id}`)).status).toBe(200);
  });

  it("links each track to its debriefs then - by its name, the long form too - to read, not to change", async () => {
    await fillCourse();
    const then = (await c.cmd.get('/api/tracks')).body as { id: number; name: string }[];
    const fieldThen = then.find((t) => t.name === 'שטח')!.id;
    const ptThen = then.find((t) => t.name === 'א"ג')!.id;
    const made = await c.s1.post('/api/debriefs', { kind: 'track', trackId: fieldThen, title: 'תחקיר ציר שטח', occurredOn: '2026-10-01' });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    const fieldDebrief = made.body.debrief.id as number;
    // the PT track was "אימון גופני" then
    db().run('UPDATE tracks SET name = ? WHERE id = ?', 'אימון גופני', ptThen);
    const ptDebrief = (await c.s1.post('/api/debriefs', { kind: 'track', trackId: ptThen, title: 'תחקיר אימון גופני', occurredOn: '2026-10-02' })).body.debrief.id as number;
    await startNew();

    // the new course took the tracks over - and this one calls it א"ג
    db().run('UPDATE tracks SET name = ? WHERE name = ?', 'א"ג', 'אימון גופני');
    const now = (await c.cmd.get('/api/tracks')).body as { id: number; name: string }[];
    const field = now.find((t) => t.name === 'שטח')!.id;
    const pt = now.find((t) => t.name === 'א"ג')!.id;
    const list = (await c.s3.get('/api/tracks-previous-debriefs')).body as PreviousTrackDebriefs;
    expect(list.archiveName).toBe('מחזור 52');
    expect(list.tracks[field]).toMatchObject([{ id: fieldDebrief, kind: 'track', title: 'תחקיר ציר שטח', status: 'draft', lessons: 0 }]);
    expect(list.tracks[pt]).toMatchObject([{ id: ptDebrief, title: 'תחקיר אימון גופני' }]);
    expect(Object.keys(list.tracks)).toHaveLength(2);
    // the track's page has them too
    expect(((await c.s3.get(`/api/tracks/${field}`)).body as TrackDetail).previous?.debriefs.map((d) => d.id)).toEqual([fieldDebrief]);

    // read by anyone on the staff, from the track of the same name only - nothing in it to change
    const read = await c.s3.get(`/api/tracks/${field}/previous-cycle/debriefs/${fieldDebrief}`);
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({ courseName: 'מחזור 52', canAddTopic: false, tasks: [], debrief: { title: 'תחקיר ציר שטח', canEdit: false, canSumUp: false } });
    expect((await c.s3.get(`/api/tracks/${pt}/previous-cycle/debriefs/${fieldDebrief}`)).status).toBe(404);
    expect((await c.s3.get(`/api/tracks/999/previous-cycle/debriefs/${fieldDebrief}`)).status).toBe(404);
  });

  it("gives each lesson of the previous cycle to one week: the week of its name, by number only when none has it", async () => {
    const { weekId } = await fillCourse();
    const ranges = (await c.cmd.post('/api/weeks', { name: 'שבוע מטווחים', startDate: '2026-10-04', endDate: '2026-10-08' })).body;
    const rangesId = ranges.week?.id ?? ranges.id;
    const d = (await c.s1.post('/api/debriefs', { kind: 'weekly', weekId: rangesId, title: 'תחקיר שבועי - מטווחים', occurredOn: '2026-10-08' })).body.debrief.id;
    await c.s1.post(`/api/debriefs/${d}/items`, { kind: 'lesson', horizon: 'next', body: 'לתאם את המטווח חודש מראש' });
    const numberOf = (id: number) => db().get<{ number: number }>('SELECT number FROM weeks WHERE id = ?', id)!.number;
    const fieldNo = numberOf(weekId);
    const rangesNo = numberOf(rangesId);
    await startNew();

    // the weeks were numbered otherwise this time: another week has the field week's number then
    const add = async (name: string, start: string, end: string) => {
      const r = (await c.cmd.post('/api/weeks', { name, startDate: start, endDate: end })).body;
      return (r.week?.id ?? r.id) as number;
    };
    const opening = await add('שבוע פתיחה', '2027-03-07', '2027-03-11');
    const field = await add('שבוע שטח', '2027-03-14', '2027-03-18');
    const nav = await add('שבוע ניווטים', '2027-03-21', '2027-03-25');
    for (const [id, n] of [[opening, fieldNo], [field, fieldNo + 10], [nav, rangesNo]]) db().run('UPDATE weeks SET number = ? WHERE id = ?', n, id);
    const bodies = async (id: number) => ((await c.s3.get(`/api/lessons?week=${id}`)).body as { body: string }[]).map((l) => l.body);
    expect(await bodies(field)).toEqual(['להקדים את תרגיל ההגנה ליום שני']);
    expect(await bodies(opening)).toEqual([]);
    // no week is named as the ranges week: its number says which
    expect(await bodies(nav)).toEqual(['לתאם את המטווח חודש מראש']);
  });

  it('finds the week by its number when the name changed', async () => {
    await fillCourse();
    await startNew();
    const next = (await c.cmd.post('/api/weeks', { name: 'שבוע 1 - שטח', startDate: '2027-03-07', endDate: '2027-03-11' })).body;
    const nextId = next.week?.id ?? next.id;
    const prev = (await c.cmd.get(`/api/weeks/${nextId}/previous-cycle`)).body as PreviousCycleWeek;
    expect(prev.week?.name).toBe('שבוע שטח');
  });
});

describe("the previous cycle, for the staff", () => {
  it('anyone on the staff opens a previous course to read, and comes back', async () => {
    await fillCourse();
    const { id } = (await startNew()).body as CourseArchive;
    await newTask(c.cmd, { title: 'משימה בקורס החדש', ownerIds: [c.ids.s1] });
    expect((await c.s1.get('/api/courses/archives')).body).toMatchObject([{ id, name: 'מחזור 52' }]);

    expect((await c.s1.post('/api/courses/view', { id })).status).toBe(200);
    expect((await c.s1.get('/api/auth/me')).body.course).toEqual({ id, name: 'מחזור 52' });
    expect(((await c.s1.get('/api/tasks')).body as { title: string }[]).map((t) => t.title)).toEqual(['הזמנת תחמושת']);
    expect(((await c.s1.get('/api/debriefs')).body as { title: string }[]).map((d) => d.title).sort()).toEqual(['תחקיר מטווח', 'תחקיר שבועי - שבוע שטח'].sort());
    // to read only: nothing changes, and the courses stay the commander's to manage
    expect((await c.s1.post('/api/tasks', { title: 'לא אמור להיווצר', ownerIds: [c.ids.s1], deadline: '2026-10-05T15:00:00.000Z' })).status).toBe(403);
    expect((await c.s1.get('/api/courses')).status).toBe(403);
    expect((await c.s1.post('/api/courses/new', { archiveName: 'א', name: 'ב' })).status).toBe(403);
    // the others keep working on the current course
    expect(((await c.s2.get('/api/settings')).body as { courseName: string }).courseName).toBe('קורס קק"ס - מחזור 53');

    expect((await c.s1.post('/api/courses/view', { id: null })).status).toBe(200);
    expect(((await c.s1.get('/api/tasks')).body as { title: string }[]).map((t) => t.title)).toContain('משימה בקורס החדש');
    expect((await c.s1.get('/api/auth/me')).body.course).toBeNull();
  });

  it('reads a previous course only as oneself there', async () => {
    await fillCourse();
    const { id } = (await startNew()).body as CourseArchive;
    // the same id was someone else then (a person removed, the number given again)
    db().run("UPDATE users SET created_at = '2027-03-08T09:00:00.000Z' WHERE id = ?", c.ids.s2);
    expect((await c.s2.post('/api/courses/view', { id })).status).toBe(200);
    const read = await c.s2.get('/api/tasks');
    expect(read.status).toBe(403);
    // and the course closes for them: back to the current one
    expect(String(read.headers['set-cookie'])).toMatch(/kks_course=;/);
  });

  it("the debriefs screen is this cycle's: those left for their lessons, or carried on, are not in it", async () => {
    await fillCourse();
    // held in the course that ends, with a lesson to do after its last day: carried on
    await c.cmd.patch('/api/settings', { endDate: '2026-10-04' });
    const open = (await c.cmd.post('/api/debriefs', { title: 'תחקיר שנמשך', occurredOn: '2026-10-02' })).body.debrief.id;
    await c.cmd.post(`/api/debriefs/${open}/items`, { kind: 'lesson', horizon: 'now', body: 'לשפר תיאום', ownerId: c.ids.s1, dueDate: '2026-10-20' });
    const titles = async (q = '') => ((await c.cmd.get(`/api/debriefs${q}`)).body as { title: string }[]).map((d) => d.title);
    expect((await titles()).sort()).toEqual(['תחקיר מטווח', 'תחקיר שבועי - שבוע שטח', 'תחקיר שנמשך'].sort());
    expect((await startNew({ startDate: '2026-10-05' })).status).toBe(200);
    expect(await titles()).toEqual([]);
    expect(((await c.cmd.get('/api/courses')).body as CoursesOverview).current.stats).toMatchObject({ debriefs: 0, lessons: 1 });
    // its lessons are still in the bank, and the one whose work goes on is still in reach
    expect(((await c.cmd.get('/api/lessons')).body as { debriefTitle: string }[]).map((l) => l.debriefTitle)).toEqual(['תחקיר שבועי - שבוע שטח']);
    expect(await titles('?earlier=open')).toEqual(['תחקיר שנמשך']);
    // a new one is this cycle's - and only this cycle's are the previous one's to the course after it
    await c.cmd.post('/api/debriefs', { title: 'תחקיר של המחזור הזה', occurredOn: '2026-10-06' });
    expect(await titles()).toEqual(['תחקיר של המחזור הזה']);
    await startNew({ archiveName: 'מחזור 53', name: 'מחזור 54', startDate: '2027-10-05', endDate: null });
    expect(((await c.cmd.get('/api/previous-debriefs')).body as PreviousCourseDebriefs).debriefs.map((d) => d.title)).toEqual(['תחקיר של המחזור הזה']);
  });

  it('one summed up in the cycle that ended is that cycle\'s, also when it was held after its last day', async () => {
    await fillCourse();
    await c.cmd.patch('/api/settings', { endDate: '2026-09-30' });
    // the last ones, held once the course was over; one of them only opened
    const late = async (title: string, final: boolean) => {
      const id = (await c.cmd.post('/api/debriefs', { title, occurredOn: '2026-10-01' })).body.debrief.id as number;
      expect((await c.cmd.post(`/api/debriefs/${id}/items`, { kind: 'lesson', horizon: 'now', body: 'לשפר תיאום', ownerId: c.ids.s1, dueDate: '2026-10-20' })).status).toBe(200);
      if (final) expect((await c.cmd.patch(`/api/debriefs/${id}`, { status: 'final' })).status).toBe(200);
    };
    await late('תחקיר מסכם', true);
    await late('תחקיר שנפתח', false);
    expect((await startNew({ startDate: '2026-10-01' })).status).toBe(200);
    const titles = async () => ((await c.cmd.get('/api/debriefs')).body as { title: string }[]).map((d) => d.title);
    expect(await titles()).toContain('תחקיר שנפתח');
    expect(await titles()).not.toContain('תחקיר מסכם');
    expect(db().get<{ week_id: number | null; earlier_cycle: number }>("SELECT week_id, earlier_cycle FROM debriefs WHERE title = 'תחקיר מסכם'")).toEqual({ week_id: null, earlier_cycle: 1 });
    // it is read with the previous cycle's
    expect(((await c.cmd.get('/api/previous-debriefs')).body as PreviousCourseDebriefs).debriefs.map((d) => d.title)).toContain('תחקיר מסכם');
  });

  it('those of earlier cycles already here are told by how they came', async () => {
    const old = new Db(':memory:');
    migrate(old, 118);
    old.exec('PRAGMA foreign_keys = OFF');
    old.run("INSERT INTO course_archives(snapshot_id, name, start_date, end_date, archived_at) VALUES ('s', 'קודם', '2026-03-01', '2026-08-27', '2026-08-30T10:00:00.000Z')");
    const add = (title: string, day: string, over: { status?: string; week?: number | null; next?: number; now?: number } = {}) => {
      const id = old.run("INSERT INTO debriefs(title, occurred_on, week_id, status, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)", title, day, over.week ?? null, over.status ?? 'final', `${day}T12:00:00.000Z`, `${day}T12:00:00.000Z`).id;
      for (const [horizon, n] of [['next', over.next ?? 0], ['now', over.now ?? 0]] as const)
        for (let i = 0; i < n; i++) old.run("INSERT INTO debrief_items(debrief_id, kind, body, horizon, created_at) VALUES (?, 'lesson', 'לקח', ?, '2026-08-01T00:00:00.000Z')", id, horizon);
      return id;
    };
    add('הושאר ללקחים', '2026-08-20', { next: 2 });
    add('נכתב אחרי יום הסיום', '2026-08-29', { next: 1 });
    const carry = (id: number) => old.run("INSERT INTO course_carryovers VALUES ('u', 'קודם', 'debriefs', ?, 't', ?, '2026-08-30T10:00:00.000Z')", id, id);
    carry(add('נמשך', '2026-08-10', { status: 'draft', now: 1 }));
    carry(add('תוכנן למחזור הזה', '2026-09-10', { status: 'draft' }));
    carry(add('סוכם אחרי יום הסיום', '2026-08-28', { now: 1, week: 5 }));
    add('של המחזור, עם לקח למחזור הבא', '2026-10-01', { next: 1 });
    add('של המחזור', '2026-10-02', { next: 1, now: 1, week: 3 });
    migrate(old);
    expect(old.all<{ title: string }>('SELECT title FROM debriefs WHERE earlier_cycle = 1 ORDER BY id').map((d) => d.title)).toEqual(['הושאר ללקחים', 'נכתב אחרי יום הסיום', 'נמשך', 'סוכם אחרי יום הסיום']);
    expect(old.get<{ week_id: number | null }>("SELECT week_id FROM debriefs WHERE title = 'סוכם אחרי יום הסיום'")!.week_id).toBeNull();
    expect(old.get<{ week_id: number | null }>("SELECT week_id FROM debriefs WHERE title = 'של המחזור'")!.week_id).toBe(3);
  });

  it('lists every debrief of the previous course, to read as it was', async () => {
    expect((await c.s3.get('/api/previous-debriefs')).body).toBeNull(); // no previous course yet
    const { weekId } = await fillCourse();
    const kept = db().get<{ id: number }>("SELECT id FROM debriefs WHERE week_id = ?", weekId)!.id;
    await startNew();

    const list = (await c.s3.get('/api/previous-debriefs')).body as PreviousCourseDebriefs;
    expect(list.archiveName).toBe('מחזור 52');
    expect(list.debriefs.map((d) => d.title).sort()).toEqual(['תחקיר מטווח', 'תחקיר שבועי - שבוע שטח'].sort());
    expect(list.debriefs.find((d) => d.id === kept)).toMatchObject({ kind: 'weekly', weekName: 'שבוע שטח', lessons: 1, status: 'draft' });

    const read = await c.s3.get(`/api/previous-debriefs/${kept}`);
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({ courseName: 'מחזור 52', canAddTopic: false, tasks: [], debrief: { title: 'תחקיר שבועי - שבוע שטח', canEdit: false, canSumUp: false } });
    expect((read.body as PreviousCycleDebrief).items.every((i) => i.taskId === null)).toBe(true);
    expect((await c.s3.get('/api/previous-debriefs/999')).status).toBe(404);
  });

  it("finds the week by its place in the course, and a track's activity debriefs by their names", async () => {
    await c.cmd.patch('/api/settings', { courseName: 'קורס קק"ס - מחזור 52' });
    const w1 = (await c.cmd.post('/api/weeks', { name: 'שבוע הכנה', startDate: '2026-09-20', endDate: '2026-09-24' })).body;
    const w2 = (await c.cmd.post('/api/weeks', { name: 'שבוע שטח', startDate: '2026-09-27', endDate: '2026-10-01' })).body;
    const secondThen = w2.week?.id ?? w2.id;
    expect(w1.week?.id ?? w1.id).toBeTruthy();
    await c.s1.post('/api/debriefs', { kind: 'weekly', weekId: secondThen, title: 'תחקיר שבועי', occurredOn: '2026-10-01' });
    // an activity's debrief in that week's days, given no week or track - and a week's own that says the track's word
    const run = (await c.s2.post('/api/debriefs', { title: 'תחקיר כש"ג', occurredOn: '2026-09-29' })).body.debrief.id as number;
    await c.s2.post(`/api/debriefs/${run}/items`, { kind: 'lesson', horizon: 'next', body: 'להביא מים לכש"ג' });
    await c.s2.post('/api/debriefs', { kind: 'company', weekId: secondThen, title: 'תחקש שבוע כש"ג', occurredOn: '2026-10-01' });
    await startNew();

    // the new course named its weeks otherwise: the second is the second
    await c.cmd.post('/api/weeks', { name: 'פתיחה', startDate: '2027-03-07', endDate: '2027-03-11' });
    const n2 = (await c.cmd.post('/api/weeks', { name: 'ניווטים', startDate: '2027-03-14', endDate: '2027-03-18' })).body;
    const second = n2.week?.id ?? n2.id;
    const prev = (await c.s3.get(`/api/weeks/${second}/previous-cycle`)).body as PreviousCycleWeek;
    expect(prev.week?.name).toBe('שבוע שטח');
    expect(prev.debriefs.map((d) => d.title)).toEqual(['תחקיר שבועי', 'תחקש שבוע כש"ג', 'תחקיר כש"ג']);
    // the activity's lesson is for the activity, not for the week
    expect(prev.debriefs.find((d) => d.id === run)).toMatchObject({ lessons: [], inBank: 0, plans: [] });
    expect(((await c.s3.get(`/api/lessons?week=${second}`)).body as { body: string }[]).map((l) => l.body)).toEqual([]);
    expect(((await c.s3.get('/api/weeks-previous-debriefs')).body as PreviousWeekDebriefs).weeks[second].find((d) => d.id === run)?.lessons).toBe(0);

    // the PT track says כש"ג among its words: the activity's debrief is its - not the week's own
    const pt = ((await c.cmd.get('/api/tracks')).body as { id: number; name: string }[]).find((t) => t.name === 'א"ג')!.id;
    const tracks = (await c.s3.get('/api/tracks-previous-debriefs')).body as PreviousTrackDebriefs;
    expect(tracks.tracks[pt]?.map((d) => d.id)).toEqual([run]);
    expect((await c.s3.get(`/api/tracks/${pt}/previous-cycle/debriefs/${run}`)).status).toBe(200);
  });
});

describe('archive snapshots', () => {
  it('are never pruned', () => {
    const now = new Date('2026-10-01T10:00:00Z');
    const old: SnapshotInfo[] = [
      { id: '20250101T100000000Z~archive', savedAt: '2025-01-01T10:00:00.000Z', label: 'archive', bytes: 1 },
      { id: '20250101T100000000Z~manual', savedAt: '2025-01-01T10:00:00.000Z', label: 'manual', bytes: 1 },
    ];
    expect(toPrune(old, now)).toEqual(['20250101T100000000Z~manual']);
  });
});
