// Following the experiences (the tracking table): a mark on each experience, by the cadet's team commander,
// its mentor, the commander or whoever the commander chose to follow every team; and the roles cadets hold
// in the schedule's events move with their event.

import { beforeEach, describe, expect, it } from 'vitest';
import type { Experience } from '../../shared/types';
import { db } from '../src/db';
import { setup, type Agent, type Ctx } from './helpers';

let c: Ctx;
let cadet = 0;
beforeEach(async () => {
  c = await setup(); // the clock stands on 2026-10-01
  const team = (await c.cmd.post('/api/teams', { name: 'צוות 1', commanderId: c.ids.s1 })).body[0].id;
  cadet = (await c.cmd.post('/api/cadets', { firstName: 'נועם', lastName: 'לוי', teamId: team })).body.cadet.id;
});

const one = async (agent: Agent, id: number) => ((await agent.get('/api/experiences')).body as Experience[]).find((x) => x.id === id)!;

describe('the tracking table', () => {
  it('marks: the team commander, the mentor and the commander - not another staff member', async () => {
    const x = (await c.s1.post('/api/experiences', { cadetId: cadet, role: 'סמל תורן', startDate: '2026-10-04', endDate: '2026-10-05', mentorId: c.ids.s2 })).body as Experience;
    expect(x).toMatchObject({ markedAt: null, canMark: true });
    expect((await one(c.s3, x.id)).canMark).toBe(false);
    expect((await c.s3.post(`/api/experiences/${x.id}/mark`, { marked: true })).status).toBe(403);
    // the mentor marks; everyone sees by whom
    expect((await c.s2.post(`/api/experiences/${x.id}/mark`, { marked: true })).status).toBe(200);
    expect(await one(c.s3, x.id)).toMatchObject({ markedByName: 'מפק"צ 2' });
    expect((await one(c.s3, x.id)).markedAt).toBeTruthy();
    // the team commander takes it off, the commander puts it back
    await c.s1.post(`/api/experiences/${x.id}/mark`, { marked: false });
    expect((await one(c.cmd, x.id)).markedAt).toBeNull();
    await c.cmd.post(`/api/experiences/${x.id}/mark`, { marked: true });
    expect(await one(c.cmd, x.id)).toMatchObject({ markedByName: 'מפקד הקורס' });
  });

  it('whoever the commander chooses follows every team: sees the feedback and marks', async () => {
    const x = (await c.s1.post('/api/experiences', { cadetId: cadet, role: 'מ"מ בתרגיל', startDate: '2026-09-28', endDate: '2026-09-30', mentorId: c.ids.s2 })).body as Experience;
    const feedback = {
      general: 'הוביל את המחלקה בביטחון',
      keep: [
        { title: 'תשדורת סמכותית', axis: 'המקצוע הצבאי - להוביל', text: '' },
        { title: 'מיקום המפקד', axis: 'המקצוע הצבאי - להוביל', text: '' },
      ],
      improve: [
        { title: 'ניהול זמנים', axis: 'המקצוע הצבאי - לבצע', text: '' },
        { title: 'מיקוד במסרים', axis: 'המקצוע הצבאי - להוביל', text: '' },
      ],
      score: 85,
    };
    expect((await c.s2.post(`/api/experiences/${x.id}/feedback`, feedback)).status).toBe(200);
    expect(await one(c.s3, x.id)).toMatchObject({ canSeeFeedback: false, score: null, canMark: false });
    // only the commander chooses
    expect((await c.s1.patch('/api/settings', { experienceTrackers: [c.ids.s3] })).status).toBe(403);
    expect((await c.cmd.patch('/api/settings', { experienceTrackers: [c.ids.s3] })).status).toBe(200);
    expect(await one(c.s3, x.id)).toMatchObject({ canSeeFeedback: true, score: 85, canMark: true, canGiveFeedback: false });
    expect((await c.s3.post(`/api/experiences/${x.id}/mark`, { marked: true })).status).toBe(200);
  });

  it('feedback saved can be edited later: the same record in the cadet file, not another', async () => {
    const made = await c.s1.post('/api/experiences', { cadetId: cadet, kind: 'broad', span: 'first_half', role: 'שטח', startDate: '2026-09-20', endDate: '2026-09-30', mentorId: c.ids.s2 });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    const x = made.body as Experience;
    const point = (title: string, axis = 'המקצוע הצבאי - להוביל') => ({ title, axis, text: '' });
    const fb = { general: 'התחלה טובה', keep: [point('תשדורת סמכותית'), point('מיקום המפקד')], improve: [point('ניהול זמנים', 'המקצוע הצבאי - לבצע'), point('מיקוד במסרים')], score: 80 };
    expect((await c.s2.post(`/api/experiences/${x.id}/feedback`, fb)).status).toBe(200);
    const records = () => db().all<{ id: number; body: string }>("SELECT id, body FROM cadet_records WHERE cadet_id = ? AND kind = 'evaluation'", cadet);
    const first = records();
    expect(first).toHaveLength(1);
    const given = await one(c.s2, x.id);
    // another staff member does not edit it
    expect((await c.s3.post(`/api/experiences/${x.id}/feedback`, { ...fb, general: 'אחר' })).status).toBe(403);
    // the mentor adds to it over time
    expect((await c.s2.post(`/api/experiences/${x.id}/feedback`, { ...fb, general: 'התחלה טובה. בהמשך השבוע שיפר את ניהול הזמנים', score: 88 })).status).toBe(200);
    const after = records();
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(first[0].id);
    expect(after[0].body).toContain('שיפר את ניהול הזמנים');
    expect(await one(c.s2, x.id)).toMatchObject({ status: 'done', score: 88, evaluatedAt: given.evaluatedAt });
  });

  it('feedback written before the form is edited into it, in its record of the cadet file', async () => {
    const x = (await c.s1.post('/api/experiences', { cadetId: cadet, role: 'סמל תורן', startDate: '2026-09-20', endDate: '2026-09-22', mentorId: c.ids.s2 })).body as Experience;
    // as feedback was kept before: its parts as text, a score out of 5, its record not linked
    db().run("UPDATE experiences SET status = 'done', strengths = 'יוזמה', improvements = 'סדר', feedback = 'טוב', score = 4, evaluated_by = ?, evaluated_at = '2026-09-23T10:00:00.000Z' WHERE id = ?", c.ids.s2, x.id);
    db().run("INSERT INTO cadet_records(cadet_id, kind, title, body, category, private, author_id, occurred_on, created_at) VALUES (?, 'evaluation', 'משוב התנסות: סמל תורן', 'ישן', 'התנסות', 1, ?, '2026-09-22', '2026-09-23T10:00:01.000Z')", cadet, c.ids.s2);
    const point = (title: string, axis = 'המקצוע הצבאי - להוביל') => ({ title, axis, text: '' });
    const fb = { general: 'יוזמה, צריך סדר', keep: [point('תשדורת סמכותית'), point('מיקום המפקד')], improve: [point('ניהול זמנים', 'המקצוע הצבאי - לבצע'), point('מיקוד במסרים')], score: 82 };
    expect((await c.s2.post(`/api/experiences/${x.id}/feedback`, fb)).status).toBe(200);
    const records = db().all<{ body: string }>("SELECT body FROM cadet_records WHERE cadet_id = ? AND kind = 'evaluation'", cadet);
    expect(records).toHaveLength(1);
    expect(records[0].body).toContain('יוזמה, צריך סדר');
    expect((await one(c.s2, x.id)).feedbackForm).toBeTruthy();
  });

  it('a role in an event moves with the event to its new day - its feedback task too', async () => {
    const ev = (await c.cmd.post('/api/events', { date: '2026-10-04', startTime: '08:00', title: 'תרגיל התקפה' })).body.event.id;
    const x = (await c.s1.post('/api/experiences', { cadetId: cadet, role: 'מ"כ בתרגיל', startDate: '2026-10-04', endDate: '2026-10-04', mentorId: c.ids.s2, eventId: ev })).body as Experience;
    // ends within a week: its feedback task is open already
    const deadline = () => db().get<{ deadline: string }>('SELECT deadline FROM tasks WHERE experience_id = ?', x.id)?.deadline ?? '';
    expect(deadline().startsWith('2026-10-04')).toBe(true);
    expect((await c.cmd.patch(`/api/events/${ev}`, { date: '2026-10-07' })).status).toBe(200);
    expect(await one(c.cmd, x.id)).toMatchObject({ startDate: '2026-10-07', endDate: '2026-10-07' });
    expect(deadline().startsWith('2026-10-07')).toBe(true);
    // given its feedback, it stays on the day it was held
    db().run("UPDATE experiences SET status = 'done' WHERE id = ?", x.id);
    await c.cmd.patch(`/api/events/${ev}`, { date: '2026-10-09' });
    expect((await one(c.cmd, x.id)).startDate).toBe('2026-10-07');
  });
});
