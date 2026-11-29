// The weekly debrief's lesson plans to improve for the next cycle: a plan of the course's list or another by
// its name, what to improve, and who - if anyone (a staff member). Only in the weekly debrief.

import { beforeEach, describe, expect, it } from 'vitest';
import { answered, formFor, LESSON_PLANS } from '../../shared/debriefForms';
import type { DebriefDetail } from '../../shared/types';
import { setup, type Ctx } from './helpers';

let c: Ctx;
beforeEach(async () => {
  c = await setup();
});

describe('lesson plans to improve, in the weekly debrief', () => {
  it('is a part of the weekly form only, with the course\'s list of plans', () => {
    const plans = formFor('weekly').find((s) => s.id === 'plans');
    expect(plans?.title).toBe('שיפור מערכים למחזור הבא');
    expect(plans?.questions[0]).toMatchObject({ id: 'plans', type: 'plans' });
    expect(plans?.questions[0].required).toBeFalsy(); // not needed to sum up
    for (const kind of ['track', 'event', 'company', 'general'] as const) expect(formFor(kind).some((s) => s.id === 'plans')).toBe(false);
    expect(LESSON_PLANS).toContain('מבוא לפוש ומעגל הפוש');
    expect(LESSON_PLANS).toContain('מרחב בטוח');
    expect(LESSON_PLANS).toHaveLength(44);
    const q = plans!.questions[0];
    expect(answered(q, { plans: [{ plan: '', improvement: 'משהו' }] })).toBe(false);
    expect(answered(q, { plans: [{ plan: 'סקמים', improvement: '' }] })).toBe(true);
  });

  it('keeps each row in its shape: the owner a staff member or no one', async () => {
    const weekId = (await c.cmd.post('/api/weeks', { name: 'שבוע שטח', startDate: '2026-10-04', endDate: '2026-10-08', leadId: c.ids.s2 })).body.id as number;
    const id = (await c.s2.post('/api/debriefs', { kind: 'weekly', weekId, title: 'תחקיר שבוע שטח', occurredOn: '2026-10-08' })).body.debrief.id as number;
    const res = await c.s2.patch(`/api/debriefs/${id}`, {
      answers: {
        plans: [
          { plan: 'ניהול מטווח', improvement: 'לקצר את התדריך', owner: { kind: 'user', id: c.ids.s1, name: 'מפק"צ 1' } },
          { plan: 'מערך שלא ברשימה', improvement: 'להוסיף דוגמה', owner: { kind: 'cadet', id: 3, name: 'צוער' } },
          { plan: 'סקמים', owner: { kind: 'group', id: 1 } },
          'לא שורה',
        ],
      },
    });
    expect(res.status).toBe(200);
    const got = ((await c.s3.get(`/api/debriefs/${id}`)).body as DebriefDetail).debrief.answers.plans;
    expect(got).toEqual([
      { plan: 'ניהול מטווח', improvement: 'לקצר את התדריך', owner: { kind: 'user', id: c.ids.s1, name: 'מפק"צ 1' } },
      { plan: 'מערך שלא ברשימה', improvement: 'להוסיף דוגמה', owner: null },
      { plan: 'סקמים', improvement: '', owner: null },
    ]);
  });
});
