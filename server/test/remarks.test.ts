// Remarks (התייחסויות) on a week or a track: free text anyone on the staff writes, the writer changes their own,
// the commander may take any out, the lead hears of one by someone else - and they go with what they are on.

import { beforeEach, describe, expect, it } from 'vitest';
import type { Remark } from '../../shared/types';
import { db } from '../src/db';
import { notificationsOf, setup, type Ctx } from './helpers';

let c: Ctx;
beforeEach(async () => {
  c = await setup();
});

describe('remarks', () => {
  it('on a week: anyone writes, the writer changes their own, the commander takes any out, the lead hears', async () => {
    const made = (await c.cmd.post('/api/weeks', { name: 'שבוע שטח', startDate: '2026-10-04', endDate: '2026-10-08', leadId: c.ids.s1 })).body;
    const weekId = (made.week?.id ?? made.id) as number;
    const list = async (who = c.s2) => (await who.get(`/api/remarks?subject=week&id=${weekId}`)).body as Remark[];
    expect(await list()).toEqual([]);

    let res = await c.s2.post('/api/remarks', { subject: 'week', subjectId: weekId, body: '  לבדוק מוקדם את זמינות השטח  ' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject([{ body: 'לבדוק מוקדם את זמינות השטח', createdByName: 'מפק"צ 2', canEdit: true, canDelete: true, edited: false }]);
    // the week's lead hears; the one who wrote does not
    expect(notificationsOf(c.ids.s1).at(-1)).toMatchObject({ type: 'remark', title: 'מפק"צ 2 כתב התייחסות בשבוע שטח', link: `/weeks/${weekId}#remarks` });
    const id = (res.body as Remark[])[0].id;
    // the lead's own: no notice to themselves
    const before = notificationsOf(c.ids.s1).length;
    await c.s1.post('/api/remarks', { subject: 'week', subjectId: weekId, body: 'מסכים' });
    expect(notificationsOf(c.ids.s1)).toHaveLength(before);

    // someone else sees it, may not change or remove it
    expect((await list(c.s3)).map((r) => [r.body, r.canEdit, r.canDelete])).toEqual([
      ['לבדוק מוקדם את זמינות השטח', false, false],
      ['מסכים', false, false],
    ]);
    expect((await c.s3.patch(`/api/remarks/${id}`, { body: 'x' })).status).toBe(403);
    expect((await c.s3.del(`/api/remarks/${id}`)).status).toBe(403);
    // the writer changes it
    res = await c.s2.patch(`/api/remarks/${id}`, { body: 'לבדוק את זמינות השטח עד יום ראשון' });
    expect(res.body[0]).toMatchObject({ body: 'לבדוק את זמינות השטח עד יום ראשון' });
    // nothing to say is not a remark
    expect((await c.s2.post('/api/remarks', { subject: 'week', subjectId: weekId, body: '   ' })).status).toBe(400);
    expect((await c.s2.post('/api/remarks', { subject: 'week', subjectId: 99999, body: 'x' })).status).toBe(404);
    expect((await c.s2.get('/api/remarks?subject=other&id=1')).status).toBe(400);
    // the commander may not change it, but may take it out
    expect((await c.cmd.patch(`/api/remarks/${id}`, { body: 'x' })).status).toBe(403);
    expect((await c.cmd.del(`/api/remarks/${id}`)).body).toHaveLength(1);

    // the week goes: its remarks with it
    expect((await c.cmd.del(`/api/weeks/${weekId}`)).status).toBe(200);
    expect(db().get<{ n: number }>("SELECT count(*) AS n FROM remarks WHERE subject = 'week'")!.n).toBe(0);
  });

  it('on a track: the same, and its lead hears', async () => {
    const trackId = (await c.cmd.post('/api/tracks', { name: 'מופע עצים', leadId: c.ids.s3 })).body.id as number;
    const res = await c.s1.post('/api/remarks', { subject: 'track', subjectId: trackId, body: 'לתאם את המופע עם המטבח' });
    expect(res.status).toBe(200);
    expect(notificationsOf(c.ids.s3).at(-1)).toMatchObject({ type: 'remark', title: 'מפק"צ 1 כתב התייחסות בציר מופע עצים', link: `/tracks/${trackId}#remarks` });
    expect(((await c.s2.get(`/api/remarks?subject=track&id=${trackId}`)).body as Remark[]).map((r) => r.body)).toEqual(['לתאם את המופע עם המטבח']);
    expect((await c.cmd.del(`/api/tracks/${trackId}`)).status).toBe(200);
    expect(db().get<{ n: number }>("SELECT count(*) AS n FROM remarks WHERE subject = 'track'")!.n).toBe(0);
  });
});
