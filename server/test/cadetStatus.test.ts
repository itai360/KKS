// A cadet's status (פעיל / הודח - פרש / סיים): every change is news to every staff member's phone, a cadet who
// left keeps why, and a change of many at once is one message. The names here are made up.

import { beforeEach, describe, expect, it } from 'vitest';
import { notificationsOf, setup, type Ctx } from './helpers';

let c: Ctx;
let a = 0;
let b = 0;

beforeEach(async () => {
  c = await setup();
  const team = (await c.cmd.post('/api/teams', { name: 'צוות 1', commanderId: c.ids.s1 })).body[0].id;
  a = (await c.cmd.post('/api/cadets', { firstName: 'נועה', lastName: 'כהן', teamId: team })).body.cadet.id;
  b = (await c.cmd.post('/api/cadets', { firstName: 'עידו', lastName: 'לוי', teamId: team })).body.cadet.id;
});

const news = (userId: number) => notificationsOf(userId).filter((n) => n.type === 'cadet_status');

describe('a cadet status change', () => {
  it('tells every staff member and the commander - not who changed it - with the reason', async () => {
    const r = await c.s1.patch(`/api/cadets/${a}`, { status: 'dropped', statusReason: 'פרש לבקשתו' });
    expect(r.status).toBe(200);
    expect(r.body.cadet).toMatchObject({ status: 'dropped', statusReason: 'פרש לבקשתו' });
    for (const u of [c.ids.cmd, c.ids.s2, c.ids.s3]) expect(news(u)).toEqual([expect.objectContaining({ title: 'נועה כהן - הודח / פרש', link: `/cadets/${a}` })]);
    expect(news(c.ids.s1)).toEqual([]);
    // the body says the team and why
    expect((await c.s2.get('/api/notifications')).body.find((n: { type: string }) => n.type === 'cadet_status').body).toBe('צוות 1 · פרש לבקשתו');
  });

  it('keeps the reason while he is out, and forgets it once he is back', async () => {
    await c.cmd.patch(`/api/cadets/${a}`, { status: 'dropped' });
    await c.cmd.patch(`/api/cadets/${a}`, { statusReason: 'הודח בוועדת הערכה' });
    expect(news(c.ids.s2)).toHaveLength(1); // the reason alone is no new message
    expect((await c.s3.get(`/api/cadets/${a}`)).body.cadet.statusReason).toBe('הודח בוועדת הערכה');
    await c.cmd.patch(`/api/cadets/${a}`, { status: 'active' });
    expect((await c.s3.get(`/api/cadets/${a}`)).body.cadet.statusReason).toBe('');
    expect(news(c.ids.s2).map((n) => n.title)).toEqual(['נועה כהן - הודח / פרש', 'נועה כהן חזר לסטטוס פעיל']);
  });

  it('can be said again', async () => {
    await c.cmd.patch(`/api/cadets/${a}`, { status: 'graduated' });
    expect((await c.s1.post(`/api/cadets/${a}/status-news`)).body).toEqual({ sent: 3 });
    expect(news(c.ids.s2).map((n) => n.title)).toEqual(['נועה כהן סיים את הקורס', 'נועה כהן סיים את הקורס']);
  });

  it('many at once are one message', async () => {
    await c.cmd.post('/api/bulk', { entity: 'cadets', action: 'status', ids: [a, b], value: 'graduated' });
    expect(news(c.ids.s2)).toEqual([expect.objectContaining({ title: '2 צוערים - סיימו את הקורס' })]);
    // nothing changed - nothing said
    await c.cmd.post('/api/bulk', { entity: 'cadets', action: 'status', ids: [a, b], value: 'graduated' });
    expect(news(c.ids.s2)).toHaveLength(1);
  });
});
