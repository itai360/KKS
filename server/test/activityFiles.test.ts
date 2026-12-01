// A week's activity file (תיק פעילות): opened by anyone on the staff, filled in by whoever opened it, the one looking
// after the activity files and the week's lead, and moved on - built, waiting for the company commander, sent on to
// headquarters, approved.

import { beforeEach, describe, expect, it } from 'vitest';
import type { ActivityFile, ActivityFilesWeek, Notification } from '../../shared/types';
import { notificationsOf, setup, type Ctx } from './helpers';

let c: Ctx;
beforeEach(async () => {
  c = await setup();
});

async function week(name: string, startDate: string, endDate: string, leadId: number | null): Promise<number> {
  const r = await c.cmd.post('/api/weeks', { name, startDate, endDate, leadId });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.week?.id ?? r.body.id;
}

describe('activity files', () => {
  it("opened for a week, filled in by the activity files' person and the week's lead, approved by the commander", async () => {
    const field = await week('שבוע שטח', '2026-10-04', '2026-10-08', c.ids.s2);
    const other = await week('שבוע מטווחים', '2026-10-11', '2026-10-15', c.ids.s3);
    // s1 looks after the activity files
    expect((await c.s1.patch('/api/settings', { activityFileOwners: [c.ids.s1] })).status).toBe(403);
    expect((await c.cmd.patch('/api/settings', { activityFileOwners: [c.ids.s1] })).status).toBe(200);

    // anyone on the staff opens one - and works on the one they opened, as its people do
    const mine = await c.s3.post('/api/activity-files', { weekId: field, title: 'תיק מסע' });
    expect(mine.status, JSON.stringify(mine.body)).toBe(200);
    expect(mine.body).toMatchObject({ canEdit: true });
    expect((mine.body as ActivityFile).owners.map((o) => o.id)).toEqual([c.ids.s1, c.ids.s2, c.ids.s3]);
    expect((await c.s3.patch(`/api/activity-files/${mine.body.id}`, { status: 'awaiting' })).status).toBe(200);
    expect((await c.cmd.patch(`/api/activity-files/${mine.body.id}`, { status: 'approved' })).status).toBe(200);
    expect(notificationsOf(c.ids.s3).at(-1)).toMatchObject({ title: 'תיק מסע של שבוע שטח אושר' });
    const made = await c.s2.post('/api/activity-files', { weekId: field, link: 'https://drive.example/file/1' });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    const file = made.body as ActivityFile;
    expect(file).toMatchObject({ title: 'תיק פעילות', status: 'building', link: 'https://drive.example/file/1', canEdit: true });
    expect(file.owners.map((o) => o.id)).toEqual([c.ids.s1, c.ids.s2]);
    // where it is, as the staff write it: a path, not only a link
    const path = 'תיקיית הקורס > שבוע שטח > תיק פעילות';
    const second = await c.s2.post('/api/activity-files', { weekId: field, title: 'תיק ניווט', link: path });
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(second.body).toMatchObject({ link: path });
    expect((await c.s2.patch(`/api/activity-files/${second.body.id}`, { link: '\\\\שרת\\תיקים\\שבוע 3' })).body).toMatchObject({ link: '\\\\שרת\\תיקים\\שבוע 3' });
    expect((await c.s2.post('/api/activity-files', { weekId: field, link: 'x'.repeat(1001) })).status).toBe(400);
    expect((await c.s2.del(`/api/activity-files/${second.body.id}`)).status).toBe(200);

    // every week, with its files - and anyone may open one, for any week
    const all = (await c.s3.get('/api/activity-files')).body as ActivityFilesWeek[];
    expect(all.map((w) => [w.name, w.files.length, w.canAdd])).toEqual([
      ['שבוע שטח', 2, true],
      ['שבוע מטווחים', 0, true],
    ]);
    // the one s3 opened is theirs to work on; the week's own is not
    expect(all[0].files.map((f) => [f.title, f.canEdit])).toEqual([['תיק מסע', true], ['תיק פעילות', false]]);
    expect(((await c.s1.get('/api/activity-files')).body as ActivityFilesWeek[]).every((w) => w.canAdd)).toBe(true);
    expect((await c.s1.get(`/api/activity-files?week=${other}`)).body).toHaveLength(1);

    // waiting for approval: the commander hears, and it leaves the bell once it moves on
    expect((await c.s1.patch(`/api/activity-files/${file.id}`, { status: 'awaiting', note: 'חסר נספח בטיחות' })).status).toBe(200);
    expect(notificationsOf(c.ids.cmd).at(-1)).toMatchObject({ type: 'activity_file', category: 'action', title: 'תיק פעילות של שבוע שטח ממתין לאישורך', link: '/requests' });
    const bell = async () => ((await c.cmd.get('/api/notifications')).body as Notification[]).filter((n) => n.type === 'activity_file' && !n.finished).length;
    expect(await bell()).toBe(1);
    // sent back: its people hear, with what is missing
    expect((await c.cmd.patch(`/api/activity-files/${file.id}`, { status: 'building' })).status).toBe(200);
    expect(notificationsOf(c.ids.s1).at(-1)).toMatchObject({ title: 'תיק פעילות של שבוע שטח הוחזר לבנייה' });
    expect(await bell()).toBe(0);
    // on: sent to headquarters, approved
    await c.s2.patch(`/api/activity-files/${file.id}`, { status: 'awaiting' });
    expect((await c.cmd.patch(`/api/activity-files/${file.id}`, { status: 'sent' })).body).toMatchObject({ status: 'sent', statusByName: 'מפקד הקורס' });
    expect((await c.cmd.patch(`/api/activity-files/${file.id}`, { status: 'approved' })).status).toBe(200);
    expect(notificationsOf(c.ids.s2).at(-1)).toMatchObject({ title: 'תיק פעילות של שבוע שטח אושר' });
    // someone not on it moves its status as anyone on the staff - not back from past the company commander's
    // approval, and not its name, path or note
    expect((await c.s3.patch(`/api/activity-files/${file.id}`, { status: 'building' })).status).toBe(403);
    expect((await c.s3.patch(`/api/activity-files/${file.id}`, { note: 'x' })).status).toBe(403);
    expect((await c.s3.del(`/api/activity-files/${file.id}`)).status).toBe(403);
    expect((await c.s2.del(`/api/activity-files/${file.id}`)).status).toBe(200);
    expect((await c.s3.del(`/api/activity-files/${mine.body.id}`)).status).toBe(200);
    expect(((await c.s2.get(`/api/activity-files?week=${field}`)).body as ActivityFilesWeek[])[0].files).toEqual([]);
  });
});

describe('the status of an activity file', () => {
  it("is anyone's on the staff to move - the company commander's approval aside", async () => {
    const field = await week('שבוע שטח', '2026-10-04', '2026-10-08', c.ids.s2);
    const file = (await c.s2.post('/api/activity-files', { weekId: field, title: 'תיק מסע' })).body as ActivityFile;
    // s3 is not on it: its status they move, its name they do not
    const seen = ((await c.s3.get(`/api/activity-files?week=${field}`)).body as ActivityFilesWeek[])[0].files[0];
    expect(seen).toMatchObject({ canEdit: false, canSetStatus: true });
    expect((await c.s3.patch(`/api/activity-files/${file.id}`, { status: 'awaiting' })).body).toMatchObject({ status: 'awaiting', statusByName: expect.any(String) });
    expect((await c.s3.patch(`/api/activity-files/${file.id}`, { title: 'אחר' })).status).toBe(403);
    // the company commander's approval: the commander's
    const refused = await c.s3.patch(`/api/activity-files/${file.id}`, { status: 'company_approved' });
    expect(refused.status).toBe(403);
    expect(refused.body.error).toContain('מפקד הקורס');
    expect((await c.cmd.patch(`/api/activity-files/${file.id}`, { status: 'company_approved' })).status).toBe(200);
    // past it, on: sent, approved - but not back before it
    expect((await c.s3.patch(`/api/activity-files/${file.id}`, { status: 'awaiting' })).status).toBe(403);
    expect((await c.s3.patch(`/api/activity-files/${file.id}`, { status: 'sent' })).status).toBe(200);
    expect((await c.s1.patch(`/api/activity-files/${file.id}`, { status: 'approved' })).status).toBe(200);
    expect((await c.s1.patch(`/api/activity-files/${file.id}`, { status: 'building' })).status).toBe(403);
    expect((await c.cmd.patch(`/api/activity-files/${file.id}`, { status: 'building' })).status).toBe(200);
  });
});

describe("a track's activity files", () => {
  it('are the files whose title says its name or words - the same files as in the weeks, changed in either', async () => {
    const threshold = await week('שבוע סף', '2026-10-04', '2026-10-08', null);
    const field = await week('שבוע שטח', '2026-10-11', '2026-10-15', null);
    const pt = await c.cmd.post('/api/activity-files', { weekId: threshold, title: 'כש"ג סף' });
    const fieldFile = await c.cmd.post('/api/activity-files', { weekId: field, title: 'שטח' });
    await c.cmd.post('/api/activity-files', { weekId: field, title: 'מטווח' });
    const tracks = (await c.cmd.get('/api/tracks')).body as { id: number; name: string }[];
    const ptTrack = tracks.find((t) => t.name === 'א"ג')!.id;
    const fieldTrack = tracks.find((t) => t.name === 'שטח')!.id;
    const of = async (track: number) => ((await c.s3.get(`/api/activity-files?track=${track}`)).body as ActivityFilesWeek[]).map((w) => [w.name, w.files.map((f) => f.title)]);
    // כש"ג is one of א"ג's words
    expect(await of(ptTrack)).toEqual([['שבוע סף', ['כש"ג סף']]]);
    expect(await of(fieldTrack)).toEqual([['שבוע שטח', ['שטח']]]);
    // one file: moved on from the track, it stands so in its week too
    expect((await c.cmd.patch(`/api/activity-files/${pt.body.id}`, { status: 'awaiting' })).status).toBe(200);
    const inWeek = ((await c.s3.get(`/api/activity-files?week=${threshold}`)).body as ActivityFilesWeek[])[0].files[0];
    expect(inWeek).toMatchObject({ id: pt.body.id, status: 'awaiting' });
    expect(fieldFile.status).toBe(200);
    expect((await c.s3.get('/api/activity-files?track=999')).status).toBe(404);
  });
});

describe('approved by the company commander (אושר ע"י המ"פ)', () => {
  it("comes after waiting for them: theirs to give, its people told - then sent on and approved", async () => {
    const w = await week('שבוע שטח', '2026-10-04', '2026-10-08', c.ids.s2);
    const f = (await c.s2.post('/api/activity-files', { weekId: w, title: 'תיק שטח' })).body as ActivityFile;
    expect((await c.s2.patch(`/api/activity-files/${f.id}`, { status: 'awaiting' })).status).toBe(200);
    // the week's lead does not approve for the company commander
    expect((await c.s2.patch(`/api/activity-files/${f.id}`, { status: 'company_approved' })).status).toBe(403);
    const ok = await c.cmd.patch(`/api/activity-files/${f.id}`, { status: 'company_approved' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'company_approved' });
    expect(notificationsOf(c.ids.s2).at(-1)).toMatchObject({ title: 'תיק שטח של שבוע שטח אושר ע"י המ"פ' });
    // its people take it on from there
    expect((await c.s2.patch(`/api/activity-files/${f.id}`, { status: 'sent' })).status).toBe(200);
    expect((await c.s2.patch(`/api/activity-files/${f.id}`, { status: 'approved' })).status).toBe(200);
  });
});
