// The company commander's page: the instruction observations of the staff (תצפית הדרכה), and the company roles
// (ס' מ"פ, קב"ט) the company commander follows directly instead of the team.

import { beforeEach, describe, expect, it } from 'vitest';
import { emptyObservation, isCompanyRole, ITEM_KEYS, OBSERVATION_PARTS, scoreAverage, type StaffObservation } from '../../shared/observation';
import { emptyStaffFeedback, FEEDBACK_AXES, FEEDBACK_ITEM_KEYS, overLimit, type StaffFeedbackForm } from '../../shared/staffFeedback';
import { setup, type Ctx } from './helpers';

let c: Ctx;

beforeEach(async () => {
  c = await setup();
});

const form = (over: Partial<ReturnType<typeof emptyObservation>> = {}) => ({ ...emptyObservation(), date: '2026-10-01', lessonType: 'שיעור ניווט', ...over });

describe('the form', () => {
  it('holds the document’s six parts, 23 statements', () => {
    expect(OBSERVATION_PARTS.map((p) => p.items.length)).toEqual([6, 4, 4, 3, 4, 2]);
    expect(ITEM_KEYS).toHaveLength(23);
    expect(OBSERVATION_PARTS[0].title).toBe('חלק א׳ — מבנה השיעור');
  });

  it('speaks of the team, not of the staff - as the feedback does', async () => {
    expect(JSON.stringify(await import('../../shared/observation'))).not.toContain('סגל');
  });

  it('averages the scores given 1-5, leaving out 0 (not relevant)', () => {
    expect(scoreAverage({ 'a.1': 5, 'a.2': 4, 'a.3': 0 })).toBe(4.5);
    expect(scoreAverage({ 'a.1': 0 })).toBeNull();
    expect(scoreAverage({ 'a.1': 5, 'b.1': 2 }, ['a.1'])).toBe(5);
  });

  it('knows the company roles however written', () => {
    for (const r of ['ס\' מ"פ', 'ס׳ מ״פ', 'סמ"פ', 'סמפ א', 'קב"ט', 'קבט ב', 'רוחב - קב"ט (קורס שלם)']) expect(isCompanyRole(r), r).toBe(true);
    for (const r of ['קה"ד', 'קל"ג', 'ממ"ש שטח', 'מ"כ ניווטים', 'קבטים', 'סמפור']) expect(isCompanyRole(r), r).toBe(false);
  });
});

describe('the observations', () => {
  it('the company commander writes, edits and deletes them - each with its average', async () => {
    const made = await c.cmd.post('/api/observations', { staffId: c.ids.s1, form: form({ scores: { 'a.1': 5, 'a.2': 3, 'f.2': 0 }, notes: { 'a.1': 'פתיחה חזקה' } }) });
    expect(made.status).toBe(200);
    const o = made.body as StaffObservation;
    expect(o).toMatchObject({ staffId: c.ids.s1, average: 4 });
    expect(o.form.notes['a.1']).toBe('פתיחה חזקה');

    const edited = await c.cmd.put(`/api/observations/${o.id}`, { staffId: c.ids.s1, form: form({ scores: { 'a.1': 5 }, free: 'סיכום', strengths: [{ phenomenon: 'אסרטיביות', examples: 'בכניסה לכיתה' }, { phenomenon: '', examples: '' }] }) });
    expect(edited.body).toMatchObject({ average: 5, form: { free: 'סיכום', strengths: [{ phenomenon: 'אסרטיביות' }, {}] } });

    expect((await c.cmd.get('/api/observations')).body).toHaveLength(1);
    expect((await c.cmd.del(`/api/observations/${o.id}`)).status).toBe(200);
    expect((await c.cmd.get('/api/observations')).body).toHaveLength(0);
  });

  it('are the company commander’s alone', async () => {
    const o = (await c.cmd.post('/api/observations', { staffId: c.ids.s1, form: form() })).body as StaffObservation;
    expect((await c.s1.get('/api/observations')).status).toBe(403);
    expect((await c.s1.post('/api/observations', { staffId: c.ids.s2, form: form() })).status).toBe(403);
    expect((await c.s2.put(`/api/observations/${o.id}`, { staffId: c.ids.s1, form: form() })).status).toBe(403);
    expect((await c.s2.del(`/api/observations/${o.id}`)).status).toBe(403);
  });

  it('refuses a score out of the scale, a statement not on the form, or a staff member that is not there', async () => {
    expect((await c.cmd.post('/api/observations', { staffId: c.ids.s1, form: { ...form(), scores: { 'a.1': 6 } } })).status).toBe(400);
    expect((await c.cmd.post('/api/observations', { staffId: c.ids.s1, form: { ...form(), scores: { 'z.9': 3 } } })).status).toBe(400);
    expect((await c.cmd.post('/api/observations', { staffId: 99999, form: form() })).status).toBe(404);
  });
});

describe('ס\' מ"פ and קב"ט on the company commander’s page', () => {
  it('their experiences and their takpatz rows go to the company commander; the team’s numbers leave them out', async () => {
    const team = (await c.cmd.post('/api/teams', { name: 'צוות אלון', commanderId: c.ids.s1 })).body[0].id;
    const add = async (first: string) => (await c.cmd.post('/api/cadets', { firstName: first, lastName: 'כהן', personalNumber: '', teamId: team })).body.cadet.id as number;
    const a = await add('אביב');
    const b = await add('גלעד');
    await c.s1.post('/api/experiences', { cadetId: a, kind: 'broad', role: 'ס\' מ"פ', span: 'first_half', startDate: '2026-09-01', endDate: '2026-10-30' });
    await c.s1.post('/api/experiences', { cadetId: b, kind: 'broad', role: 'קה"ד', span: 'full', startDate: '2026-09-01', endDate: '2026-12-31' });
    await c.s1.post('/api/takpatz/placements', { cadetId: b, board: 'main', category: 'broad_company', label: 'קבט א', weekFrom: 1, weekTo: 4 });
    await c.s1.post('/api/takpatz/placements', { cadetId: a, board: 'main', category: 'command_team', label: 'ממ"ש שטח', weekFrom: 2, weekTo: 2 });

    const page = (await c.cmd.get('/api/company-roles')).body as { experiences: { role: string; cadetId: number }[]; tracking: { label: string; teamName: string; cadetId: number }[] };
    expect(page.experiences.map((x) => x.role)).toEqual(['ס\' מ"פ']);
    expect(page.tracking.map((r) => [r.label, r.teamName, r.cadetId])).toEqual([['קבט א', 'צוות אלון', b]]);
    expect((await c.s1.get('/api/company-roles')).status).toBe(403);

    // the team's numbers count its own experiences only
    expect((await c.s1.get(`/api/takpatz/teams/${team}`)).body.metrics.planned).toBeGreaterThanOrEqual(1);
    const t = (await c.s1.get('/api/takpatz')).body.teams[0];
    expect(t.metrics.executed).toBe(0);
  });
});

describe('the feedback at the middle or end of the cycle', () => {
  const fb = (over: Partial<StaffFeedbackForm> = {}) => ({ ...emptyStaffFeedback(), date: '2026-10-01', course: 'קק"ס', ...over });
  const keys = FEEDBACK_ITEM_KEYS;

  it('holds the form’s four axes, 17 sub-measures, and is kept beside the observations with its own average', async () => {
    expect(FEEDBACK_AXES.map((a) => [a.title, a.items.length])).toEqual([
      ['מנהיגות', 6],
      ['מקצועיות — הדרכה ומקצוע יחידתי', 6],
      ['ערכים', 4],
      ['הערכה מסכמת', 1],
    ]);
    const made = await c.cmd.post('/api/observations', { kind: 'feedback', staffId: c.ids.s1, form: fb({ period: 'end', scores: { 'lead.1': 5, 'pro.2': 3, 'values.1': 0 }, summary: 'סיכום המ"פ' }) });
    expect(made.status).toBe(200);
    expect(made.body).toMatchObject({ kind: 'feedback', average: 4, form: { period: 'end', summary: 'סיכום המ"פ', staff: { branch: '' } } });
    await c.cmd.post('/api/observations', { kind: 'observation', staffId: c.ids.s1, form: form() });
    const all = (await c.cmd.get('/api/observations')).body as StaffObservation[];
    expect(all.map((o) => o.kind).sort()).toEqual(['feedback', 'observation']);
    // a form stays its kind
    expect((await c.cmd.put(`/api/observations/${made.body.id}`, { kind: 'observation', staffId: c.ids.s1, form: form() })).status).toBe(400);
    expect((await c.s1.post('/api/observations', { kind: 'feedback', staffId: c.ids.s2, form: fb() })).status).toBe(403);
  });

  it('speaks of the מפק"צ’s team throughout, not of the staff', async () => {
    const form = await import('../../shared/staffFeedback');
    const words = JSON.stringify([form.FEEDBACK_TITLE, form.FEEDBACK_INSTRUCTIONS, form.FEEDBACK_SCALE, form.FEEDBACK_RULES, form.DETAILS_HEADING, form.FEEDBACK_STAFF_FIELDS, form.FEEDBACK_AXES, form.TALK_FIELDS]);
    expect(words).not.toContain('סגל');
    expect(FEEDBACK_AXES[0].items).toContain('מעורר מוטיבציה בקרב צוותו.');
    expect(FEEDBACK_AXES[0].items).toContain('מהווה דוגמה אישית לצוות שתחתיו.');
    expect(FEEDBACK_AXES[1].items).toContain('חונך את צוותו על משימותיהם באופן מלא.');
  });

  it('gives 5 to five criteria at most and 4 to ten at most', async () => {
    const five = Object.fromEntries(keys.slice(0, 6).map((k) => [k, 5]));
    expect((await c.cmd.post('/api/observations', { kind: 'feedback', staffId: c.ids.s1, form: fb({ scores: five }) })).status).toBe(400);
    const fours = Object.fromEntries(keys.slice(0, 11).map((k) => [k, 4]));
    expect((await c.cmd.post('/api/observations', { kind: 'feedback', staffId: c.ids.s1, form: fb({ scores: fours }) })).status).toBe(400);
    const ok = Object.fromEntries([...keys.slice(0, 5).map((k) => [k, 5]), ...keys.slice(5, 15).map((k) => [k, 4]), [keys[15], 3]]);
    expect((await c.cmd.post('/api/observations', { kind: 'feedback', staffId: c.ids.s1, form: fb({ scores: ok }) })).status).toBe(200);
    expect(overLimit({ a: 5, b: 5 })).toBeNull();
  });
});
