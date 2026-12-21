// Plan approval: a document for every week, drafted from the schedule and the course's state,
// rewritten by the commander, approved by the commander above - and what changed since.

import { beforeEach, describe, expect, it } from 'vitest';
import type { PlanDocument, PlanEvent, PlansOverview, ThreeWeekPlan, TrackPlanDocument } from '../../shared/types';
import { classify, isMainEvent, joinHe, readEvents } from '../src/plans';
import { calendarReadsSettled, forgetCalendarCopies, setCalendarFetcher, setCalendarWaits } from '../src/calendar';
import { db } from '../src/db';
import { at, newTask, setup, staffMay, type Ctx } from './helpers';

let c: Ctx;
const weekIds: number[] = [];
const eventIds: Record<string, number> = {};

async function week(name: string, startDate: string, endDate: string, extra: Record<string, unknown> = {}) {
  const res = await c.cmd.post('/api/weeks', { name, startDate, endDate, ...extra });
  expect(res.status).toBe(200);
  weekIds.push(res.body.id);
}

async function event(title: string, date: string, startTime: string, endTime: string | null, ownerId: number | null = null) {
  const res = await c.cmd.post('/api/events', { title, date, startTime, endTime, ownerId, location: 'שטח אימונים' });
  expect(res.status).toBe(200);
  eventIds[title] = res.body.event.id;
}

beforeEach(async () => {
  c = await setup();
  weekIds.length = 0;
  await week('שבוע התקפה', '2026-10-04', '2026-10-08', { topic: 'התקפה בשטח פתוח', leadId: c.ids.s1 });
  await week('שבוע הגנה', '2026-10-11', '2026-10-15');
  await week('שבוע שטח', '2026-10-18', '2026-10-22');
  await week('שבוע מבחנים', '2026-10-25', '2026-10-29');
  await week('שבוע סיום', '2026-11-01', '2026-11-05');
  for (const d of ['2026-10-04', '2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08']) {
    await event('אימון גופני', d, '06:30', '07:30', c.ids.s1);
    await event('ארוחת צהריים', d, '13:00', '13:45');
  }
  await event('שיעור: עקרונות התקפה', '2026-10-04', '09:00', '11:00', c.ids.s1);
  await event('ניווט לילה', '2026-10-05', '20:00', '02:00', c.ids.s1);
  await event('מטווח הפעלת כוח', '2026-10-06', '10:00', '15:00', c.ids.s2);
  await event('תרגיל התקפה', '2026-10-07', '06:00', '22:00', c.ids.s3);
  await event('מבחן עקרונות', '2026-10-08', '09:00', '10:00');
  await event('טקס אמצע קורס', '2026-10-20', '18:00', '20:00', c.ids.s2);
  await event('מבחן מסכם', '2026-10-27', '09:00', '12:00', c.ids.s1);
  // the owner of the exercise is away that day, and the range is not ready
  await c.s3.post('/api/absences', { startDate: '2026-10-07', endDate: '2026-10-07', reason: 'leave' });
  await newTask(c.cmd, { title: 'תיאום רפואה למטווח', ownerIds: [c.ids.s2], eventId: eventIds['מטווח הפעלת כוח'], deadline: at('2026-10-05') });
});

const doc = async (i = 0) => (await c.cmd.get(`/api/plans/${weekIds[i]}`)).body as PlanDocument;

describe('reading the schedule', () => {
  it('tells activities apart by their names, and leaves the routine out', () => {
    expect(classify('שיעור: קרב בשטח בנוי')).toBe('learning');
    expect(classify('תרגיל כיתה בשטח')).toBe('field');
    expect(classify('מסדר בוקר ופתיחת יום')).toBe('routine');
    expect(classify('מסדר סיום הקורס')).toBe('ceremony');
    expect(classify('תחקיר תרגיל התקפה')).toBe('staff');
    expect(classify("ח' ערכים")).toBe('values');
    expect(joinHe(['מטווח', 'תרגיל התקפה'])).toBe('מטווח ותרגיל התקפה');
    expect(joinHe(['א', 'ב', '"ג"'])).toBe('א, ב ו-"ג"');
    // the same title on consecutive days is one activity
    const raw = (date: string) => ({ date, startTime: '06:00', endTime: '20:00', title: 'שבוע שטח מסכם', location: '', ownerName: null, notes: '', prep: null, source: 'course' as const });
    const [one] = readEvents([raw('2026-10-18'), raw('2026-10-19'), raw('2026-10-20')]);
    expect(one).toMatchObject({ date: '2026-10-18', endDate: '2026-10-20', kind: 'field', weight: 5 });
  });
});

describe('plan approval', () => {
  it('is prepared by the staff where the commander lets them - and approved by the commander only', async () => {
    expect((await c.s1.get('/api/plans')).status).toBe(200);
    expect((await c.s1.patch(`/api/plans/${weekIds[0]}`, { goals: ['x'] })).status).toBe(200);
    // approving, and taking an approval back, are the commander's
    expect((await c.s1.post(`/api/plans/${weekIds[0]}/approve`, { by: 'מח"ט', on: '2026-10-01' })).status).toBe(403);
    expect((await c.cmd.post(`/api/plans/${weekIds[0]}/approve`, { by: 'מח"ט', on: '2026-10-01' })).status).toBe(200);
    expect((await c.s1.patch(`/api/plans/${weekIds[0]}`, { status: 'ready' })).status).toBe(403);
    await staffMay(c, { plans: false });
    expect((await c.s1.get('/api/plans')).status).toBe(403);
    expect((await c.s1.get(`/api/plans/${weekIds[0]}`)).status).toBe(403);
    expect((await c.s1.patch(`/api/plans/${weekIds[0]}`, { goals: ['x'] })).status).toBe(403);
  });

  it('drafts the week from the schedule: key activities, the three weeks after, goals, achievements, emphases, risks', async () => {
    const d = await doc();
    expect(d.position).toMatchObject({ index: 1, total: 5, phase: 'opening' });
    const titles = d.horizon[0].events.map((e) => e.title);
    expect(titles).toEqual(['ניווט לילה', 'מטווח הפעלת כוח', 'תרגיל התקפה', 'מבחן עקרונות']);
    // the daily א"ג (the schedule says "אימון גופני"): the routine, not a key activity of the week
    expect(titles).not.toContain('א"ג');
    expect(d.horizon.map((w) => w.name)).toEqual(['שבוע התקפה', 'שבוע הגנה', 'שבוע שטח', 'שבוע מבחנים']);
    expect(d.horizon[2].events.map((e) => e.title)).toEqual(['טקס אמצע קורס']);
    expect(d.horizon[0].events.find((e) => e.title === 'מטווח הפעלת כוח')?.prep).toEqual({ done: 0, total: 1 });

    const all = (k: keyof PlanDocument['sections']) => d.sections[k].items.join('\n');
    expect(all('goals')).toContain('להקנות ולתרגל: התקפה בשטח פתוח');
    expect(all('goals')).toContain('תרגיל התקפה');
    expect(all('goals')).toContain('עקרונות התקפה');
    expect(all('achievements')).toContain('כל הצוערים נבחנו במבחן עקרונות');
    expect(all('emphases')).toContain('בטיחות');
    expect(all('emphases')).toContain('פעילות לילה (ניווט לילה)');
    expect(all('emphases')).toContain('להתחיל כבר השבוע את ההכנות לטקס אמצע קורס');
    expect(all('emphases')).toContain('קליטה ותיאום ציפיות');
    expect(all('requests')).toContain('אישור תוכניות האימון');
    expect(all('requests')).toContain('הזמנה לטקס אמצע קורס');

    const risks = d.risks.map((r) => `${r.level}: ${r.text}`);
    expect(risks).toContain('high: מפק"צ 3, האחראי על תרגיל התקפה, בהיעדרות ב-7.10');
    expect(risks).toContain('medium: למבחן עקרונות אין אחראי');
    expect(risks).toContain('high: מוכנות מטווח הפעלת כוח: 0/1 משימות הכנה');
    expect(d.visit?.title).toBe('תרגיל התקפה');
    expect(d.bluf.text).toContain('שבוע התקפה - שבוע 1 מתוך 5 בקורס.');
    expect(d.bluf.text).toContain('בהמשך: טקס אמצע קורס (20.10).');
    expect(d.status).toBe('draft');
  });

  it('the commander rewrites any part, and can go back to the draft', async () => {
    let d = (await c.cmd.patch(`/api/plans/${weekIds[0]}`, { goals: ['מטרה שלי', 'עוד מטרה'], bluf: 'שורה תחתונה שלי' })).body as PlanDocument;
    expect(d.sections.goals).toMatchObject({ items: ['מטרה שלי', 'עוד מטרה'], edited: true });
    expect(d.sections.goals.auto.length).toBeGreaterThan(0);
    expect(d.bluf).toMatchObject({ text: 'שורה תחתונה שלי', edited: true });
    d = (await c.cmd.patch(`/api/plans/${weekIds[0]}`, { goals: null, bluf: null })).body as PlanDocument;
    expect(d.sections.goals.edited).toBe(false);
    expect(d.bluf.edited).toBe(false);
    expect((await c.cmd.patch(`/api/plans/${weekIds[0]}`, { goals: ['x'.repeat(501)] })).status).toBe(400);
  });

  it('the good time to visit is written in the plan and the four weeks, and goes back to the one from the schedule', async () => {
    const words = 'תרגיל ההתקפה, יום ד׳ 7.10, 08:00-12:00';
    let d = (await c.cmd.patch(`/api/plans/${weekIds[0]}`, { visit: words })).body as PlanDocument;
    expect(d.visitNote).toBe(words);
    d = (await c.cmd.patch(`/api/plans/${weekIds[0]}`, { visit: null })).body as PlanDocument;
    expect(d.visitNote).toBeNull();
    expect((await c.cmd.patch(`/api/plans/${weekIds[0]}`, { visit: 'x'.repeat(401) })).status).toBe(400);
    let t = (await c.cmd.patch(`/api/three-week/${weekIds[0]}`, { visit: words })).body as ThreeWeekPlan;
    expect(t.visitNote).toBe(words);
    expect(t.visit).not.toBeNull();
    t = (await c.cmd.patch(`/api/three-week/${weekIds[0]}`, { visit: null })).body as ThreeWeekPlan;
    expect(t.visitNote).toBeNull();
  });

  it('the lines for the approval are written before it - on the week, the track and the four weeks - and kept', async () => {
    const signoff = { by: 'אל"ם ישראלי, מפקד בה"ד', on: '2026-10-02', notes: 'להציג את תוכנית המטווח' };
    let d = (await c.s1.patch(`/api/plans/${weekIds[0]}`, { signoff })).body as PlanDocument;
    expect(d).toMatchObject({ status: 'draft', approval: null, signoff });
    // going to "ready" keeps them; a bad date is refused; all empty is none
    d = (await c.cmd.patch(`/api/plans/${weekIds[0]}`, { status: 'ready' })).body as PlanDocument;
    expect(d.signoff).toEqual(signoff);
    expect((await c.cmd.patch(`/api/plans/${weekIds[0]}`, { signoff: { ...signoff, on: '2.10' } })).status).toBe(400);
    d = (await c.cmd.patch(`/api/plans/${weekIds[0]}`, { signoff: { by: ' ', on: '', notes: '' } })).body as PlanDocument;
    expect(d.signoff).toBeNull();
    d = (await c.cmd.patch(`/api/plans/${weekIds[0]}`, { signoff: { by: 'מח"ט' } })).body as PlanDocument;
    expect(d.signoff).toEqual({ by: 'מח"ט', on: '', notes: '' });
    expect(((await c.cmd.patch(`/api/plans/${weekIds[0]}`, { signoff: null })).body as PlanDocument).signoff).toBeNull();

    const track = (await c.cmd.get('/api/tracks')).body[0].id as number;
    expect(((await c.cmd.patch(`/api/plans/tracks/${track}`, { signoff })).body as TrackPlanDocument).signoff).toEqual(signoff);
    expect(((await c.cmd.get(`/api/plans/tracks/${track}`)).body as TrackPlanDocument).signoff).toEqual(signoff);
    expect(((await c.cmd.patch(`/api/three-week/${weekIds[0]}`, { signoff })).body as ThreeWeekPlan).signoff).toEqual(signoff);
    expect(((await c.cmd.get(`/api/three-week/${weekIds[0]}`)).body as ThreeWeekPlan).signoff).toEqual(signoff);
  });

  it('records the approval, and shows what changed in the week since', async () => {
    expect((await c.cmd.post(`/api/plans/${weekIds[0]}/approve`, { by: 'מח"ט', on: '2026-10-09' })).status).toBe(400); // not yet
    const res = await c.cmd.post(`/api/plans/${weekIds[0]}/approve`, { by: 'אל"ם ישראלי, מפקד בה"ד', on: '2026-10-01', notes: 'לחזק את הבטיחות במטווח' });
    expect(res.body).toMatchObject({ status: 'approved', approval: { by: 'אל"ם ישראלי, מפקד בה"ד', on: '2026-10-01', notes: 'לחזק את הבטיחות במטווח' }, changes: [] });

    expect((await c.cmd.patch(`/api/events/${eventIds['מטווח הפעלת כוח']}`, { date: '2026-10-08' })).status).toBe(200);
    await event('מבחן ירי', '2026-10-06', '16:00', '17:00', c.ids.s2);
    expect((await c.cmd.post(`/api/events/${eventIds['מבחן עקרונות']}/cancel`, { taskAction: 'keep' })).status).toBe(200);
    const d = await doc();
    expect(d.changes).toEqual(['הוזז: מטווח הפעלת כוח - משלישי 6.10 10:00 לחמישי 8.10 10:00', 'ירד מהתוכנית: מבחן עקרונות (חמישי 8.10 09:00)', 'נוסף: מבחן ירי (שלישי 6.10 16:00)']);
    const list = (await c.cmd.get('/api/plans')).body as PlansOverview;
    expect(list.weeks[0]).toMatchObject({ status: 'approved', changed: true, approval: { by: 'אל"ם ישראלי, מפקד בה"ד' } });
    expect(list.weeks[1]).toMatchObject({ status: 'draft', changed: false });
    expect(list.currentWeekId).toBe(weekIds[0]);

    // back to ready: the approval no longer stands
    const back = (await c.cmd.patch(`/api/plans/${weekIds[0]}`, { status: 'ready' })).body as PlanDocument;
    expect(back).toMatchObject({ status: 'ready', approval: null, changes: [] });
  });
});

describe("a training track's plan", () => {
  const trackDoc = async (id: number) => (await c.cmd.get(`/api/plans/tracks/${id}`)).body as TrackPlanDocument;

  it('drafts the track from its activities in the schedule, its goals and tasks - rewritten, approved, and what changed since', async () => {
    const trackId = (await c.cmd.post('/api/tracks', { name: 'מופע עצים', leadId: c.ids.s2, goals: 'לתרגל פיקוד בשטח\nלבנות צוות' })).body.id as number;
    await event('מופע עצים - פתיחה', '2026-10-12', '08:00', '18:00', c.ids.s2);
    await event('מופע עצים - תרגיל לילה', '2026-10-13', '20:00', '02:00', c.ids.s2);
    await newTask(c.cmd, { title: 'הכנת שטח למופע', ownerIds: [c.ids.s2], trackId, deadline: at('2026-10-10') });

    let d = await trackDoc(trackId);
    expect(d.track).toMatchObject({ name: 'מופע עצים', leadName: 'מפק"צ 2' });
    expect(d.events.map((e) => e.title)).toEqual(['מופע עצים - פתיחה', 'מופע עצים - תרגיל לילה']);
    expect(d.sections.goals.items.slice(0, 2)).toEqual(['לתרגל פיקוד בשטח', 'לבנות צוות']);
    expect(d.sections.requests.items[0]).toBe('אישור תוכנית הציר: מופע עצים');
    expect(d.sections.achievements.items.some((a) => a.includes('0/1'))).toBe(true);
    expect(d.bluf.text).toContain('ציר מופע עצים - באחריות מפק"צ 2');
    expect(d.byWeek.map((w) => w.total)).toEqual([1]);
    expect(d).toMatchObject({ status: 'draft', approval: null, changes: [] });

    // the commander's wording, and back to the draft
    d = (await c.cmd.patch(`/api/plans/tracks/${trackId}`, { goals: ['מטרה שלי'], bluf: 'שורה תחתונה שלי' })).body as TrackPlanDocument;
    expect(d.sections.goals).toMatchObject({ items: ['מטרה שלי'], edited: true });
    expect(d.bluf).toMatchObject({ text: 'שורה תחתונה שלי', edited: true });
    d = (await c.cmd.patch(`/api/plans/tracks/${trackId}`, { bluf: null })).body as TrackPlanDocument;
    expect(d.bluf.edited).toBe(false);

    // prepared by the staff, approved by the commander alone
    expect((await c.s1.patch(`/api/plans/tracks/${trackId}`, { status: 'ready' })).body.status).toBe('ready');
    expect((await c.s1.post(`/api/plans/tracks/${trackId}/approve`, { by: 'מח"ט', on: '2026-10-01' })).status).toBe(403);
    expect((await c.cmd.post(`/api/plans/tracks/${trackId}/approve`, { by: 'מח"ט', on: '2026-10-09' })).status).toBe(400); // not yet
    const ok = await c.cmd.post(`/api/plans/tracks/${trackId}/approve`, { by: 'אל"ם ישראלי, מפקד בה"ד', on: '2026-10-01', notes: 'בטיחות בלילה' });
    expect(ok.body).toMatchObject({ status: 'approved', approval: { by: 'אל"ם ישראלי, מפקד בה"ד', on: '2026-10-01', notes: 'בטיחות בלילה' }, changes: [] });
    // the staff do not take an approval back
    expect((await c.s1.patch(`/api/plans/tracks/${trackId}`, { status: 'draft' })).status).toBe(403);

    // an activity moved after the approval
    expect((await c.cmd.patch(`/api/events/${eventIds['מופע עצים - פתיחה']}`, { date: '2026-10-14' })).status).toBe(200);
    d = await trackDoc(trackId);
    expect(d.changes).toEqual(['הוזז: מופע עצים - פתיחה - משני 12.10 08:00 לרביעי 14.10 08:00']);
    const list = (await c.cmd.get('/api/plans')).body as PlansOverview;
    expect(list.tracks.find((t) => t.track.id === trackId)).toMatchObject({ status: 'approved', changed: true, events: 2, approval: { by: 'אל"ם ישראלי, מפקד בה"ד' } });
    // the PT track: its mornings in the schedule are its activity
    expect(list.tracks.find((t) => t.track.name === 'א"ג')).toMatchObject({ status: 'draft', changed: false, events: 1 });

    // where the commander does not let the staff prepare plans: not theirs to read
    await staffMay(c, { plans: false });
    expect((await c.s1.get(`/api/plans/tracks/${trackId}`)).status).toBe(403);
    expect((await c.s1.patch(`/api/plans/tracks/${trackId}`, { bluf: 'x' })).status).toBe(403);
    expect((await c.cmd.get('/api/plans/tracks/999999')).status).toBe(404);
  });

  it('the PT track (א"ג) has its mornings - by the shorthand or the long name - and a short name is a word, not part of one', async () => {
    const all = (await c.cmd.get('/api/tracks')).body as { id: number; name: string }[];
    const idOf = (name: string) => all.find((t) => t.name === name)!.id;
    await event('שיחת מולדת', '2026-10-12', '10:00', '11:00');
    await event('ישיבת מאגר ציוד', '2026-10-13', '10:00', '11:00');
    await event('שיעור דת', '2026-10-14', '10:00', '11:00');
    await event('תרגיל כיתה בשטח', '2026-10-19', '08:00', '16:00');
    // the five mornings of "אימון גופני" in the schedule: one activity of the track, said א"ג
    let d = await trackDoc(idOf('א"ג'));
    expect(d.events.map((e) => [e.title, e.date, e.endDate, e.kind])).toEqual([['א"ג', '2026-10-04', '2026-10-08', 'physical']]);
    // דת: the lesson, not "מולדת"; and nothing of "מאגר" for א"ג
    expect((await trackDoc(idOf('דת'))).events.map((e) => e.title)).toEqual(['שיעור דת']);
    // שטח: a word with a letter before it is still the word
    expect((await trackDoc(idOf('שטח'))).events.map((e) => e.title)).toContain('תרגיל כיתה בשטח');

    // approved while it was "אימון גופני": the same activity now, nothing changed
    expect((await c.cmd.post(`/api/plans/tracks/${idOf('א"ג')}/approve`, { by: 'מח"ט', on: '2026-10-01' })).status).toBe(200);
    db().run('UPDATE track_plan_docs SET approved_events = REPLACE(approved_events, ?, ?)', 'א\\"ג', 'אימון גופני');
    expect(db().get<{ v: string }>('SELECT approved_events AS v FROM track_plan_docs')!.v).toContain('אימון גופני');
    d = await trackDoc(idOf('א"ג'));
    expect(d).toMatchObject({ status: 'approved', changes: [] });
  });

  it("a track's words bring its activities from the schedule - א\"ג by כש\"ג, קא\"ח, ריצה... - and its lead adds words", async () => {
    const all = (await c.cmd.get('/api/tracks')).body as { id: number; name: string; keywords: string[] }[];
    const pt = all.find((t) => t.name === 'א"ג')!;
    expect(pt.keywords).toEqual(['אימון גופני', 'כש"ג', 'שכיבות סמיכה', 'ריצה', 'קא"ח', 'מדא"ג']);
    expect(all.find((t) => t.name === 'ניווטים')!.keywords).toEqual(['ניווט']);
    await event('כש"ג פלוגתי', '2026-10-12', '06:30', '07:30');
    await event('קא״ח מתקדם', '2026-10-13', '16:00', '17:00');
    await event('ריצה בעלייה', '2026-10-14', '06:00', '07:00');
    await event('בוחן כושר', '2026-10-15', '08:00', '09:00');
    let d = await trackDoc(pt.id);
    expect(d.events.map((e) => e.title)).toEqual(['א"ג', 'כש"ג פלוגתי', 'קא״ח מתקדם', 'ריצה בעלייה']);
    expect(d.events.slice(1).every((e) => e.kind === 'physical')).toBe(true);
    // its lead adds "בוחן כושר" - once, and not its own name again
    expect((await c.cmd.patch(`/api/tracks/${pt.id}`, { leadId: c.ids.s2 })).status).toBe(200);
    expect((await c.s2.patch(`/api/tracks/${pt.id}`, { keywords: [...pt.keywords, 'בוחן כושר', 'ריצה', 'א״ג'] })).status).toBe(200);
    expect(((await c.cmd.get(`/api/tracks/${pt.id}`)).body as { track: { keywords: string[] } }).track.keywords).toEqual([...pt.keywords, 'בוחן כושר']);
    d = await trackDoc(pt.id);
    expect(d.events.map((e) => e.title)).toContain('בוחן כושר');
    // the navigation track finds "ניווט לילה" by its word
    expect((await trackDoc(all.find((t) => t.name === 'ניווטים')!.id)).events.map((e) => e.title)).toEqual(['ניווט לילה']);
  });

  it('knows the main events - exams, quizzes, כש"ג סף/אמצע/סוף, ועדות, מארס, exercises, navigations', () => {
    const main = (t: string) => isMainEvent(classify(t), t);
    for (const t of ['כש"ג סף', 'כש״ג אמצע', 'כש"ג - סוף', 'בוחן ניווט', 'בחמ"ס', 'בחנים בטופוגרפיה', 'מבחן מסכם']) {
      expect(classify(t), t).toBe('exam');
      expect(main(t), t).toBe(true);
    }
    expect(main('ועדות הערכה')).toBe(true);
    expect(main('ועדת אמצע')).toBe(true);
    expect(main('מארס טורקי')).toBe(true);
    expect(main('תרגיל מסכם')).toBe(true);
    expect(main('ניווט לילה')).toBe(true);
    expect(main('טקס אמצע קורס')).toBe(true);
    // training, a lesson and a debrief are not
    expect(classify('כש"ג פלוגתי')).toBe('physical');
    expect(main('כש"ג פלוגתי')).toBe(false);
    expect(main('שיעור ניווט')).toBe(false);
    expect(main('תחקיר תרגיל התקפה')).toBe(false);
    expect(main('ארוחת צהריים')).toBe(false);
  });

  it('a track without a lead or activities says so among its risks', async () => {
    const trackId = (await c.cmd.post('/api/tracks', { name: 'ציר בלי כלום' })).body.id as number;
    const d = await trackDoc(trackId);
    expect(d.events).toEqual([]);
    expect(d.risks.map((r) => r.text)).toEqual(expect.arrayContaining(['לציר אין אחראי', 'אין עדיין פעילויות בלו"ז ששמן כולל "ציר בלי כלום"']));
    expect(d.sections.requests.items).toContain('מינוי אחראי לציר');
  });
});

describe('the three-week plan', () => {
  const tw = async (path = '') => (await c.cmd.get(`/api/three-week${path}`)).body as ThreeWeekPlan;

  it('is prepared by the staff where the commander lets them - and approved by the commander only', async () => {
    expect((await c.s1.get('/api/three-week')).status).toBe(200);
    expect((await c.s1.patch(`/api/three-week/${weekIds[0]}`, { bluf: 'x' })).status).toBe(200);
    expect((await c.s1.post(`/api/three-week/${weekIds[0]}/approve`, { by: 'מח"ט', on: '2026-10-01' })).status).toBe(403);
    await staffMay(c, { plans: false });
    expect((await c.s1.get('/api/three-week')).status).toBe(403);
    expect((await c.s1.get(`/api/three-week/${weekIds[0]}`)).status).toBe(403);
    expect((await c.s1.patch(`/api/three-week/${weekIds[0]}`, { bluf: 'x' })).status).toBe(403);
  });

  it('takes activities of the schedule into the key schedule by hand - and out again', async () => {
    const candidates = async () => (await c.cmd.get(`/api/three-week/${weekIds[0]}/candidates`)).body as PlanEvent[];
    const lesson = (await candidates()).find((e) => e.title === 'שיעור: עקרונות התקפה');
    expect(lesson).toBeTruthy();
    // what is a key event already is not offered
    expect((await candidates()).map((e) => e.title)).not.toContain('ניווט לילה');
    expect((await c.cmd.post('/api/plan-key-events', { keys: [lesson!.key] })).status).toBe(200);
    let d = await tw();
    expect(d.weeks[0].key.find((e) => e.title === 'שיעור: עקרונות התקפה')).toMatchObject({ pinned: true });
    expect(d.weeks[0].key.find((e) => e.title === 'ניווט לילה')?.pinned).toBeFalsy();
    expect((await candidates()).map((e) => e.key)).not.toContain(lesson!.key);
    // the week's own plan counts it too
    expect((await doc(0)).horizon[0].events.map((e) => e.title)).toContain('שיעור: עקרונות התקפה');
    // out again
    expect((await c.cmd.post('/api/plan-key-events/remove', { key: lesson!.key })).status).toBe(200);
    d = await tw();
    expect(d.weeks[0].key.map((e) => e.title)).not.toContain('שיעור: עקרונות התקפה');
    expect((await candidates()).map((e) => e.key)).toContain(lesson!.key);
    expect((await c.cmd.post('/api/plan-key-events', { keys: [] })).status).toBe(400);
    expect((await c.cmd.post('/api/plan-key-events/remove', {})).status).toBe(400);
    // by the staff where the commander lets them prepare the plans - not otherwise
    expect((await c.s1.post('/api/plan-key-events', { keys: [lesson!.key] })).status).toBe(200);
    await staffMay(c, { plans: false });
    expect((await c.s1.post('/api/plan-key-events', { keys: [lesson!.key] })).status).toBe(403);
    expect((await c.s1.get(`/api/three-week/${weekIds[0]}/candidates`)).status).toBe(403);
  });

  it('takes a main block of the rules out of the key schedule by hand - and puts it back', async () => {
    const candidates = async () => (await c.cmd.get(`/api/three-week/${weekIds[0]}/candidates`)).body as PlanEvent[];
    const night = (await tw()).weeks[0].key.find((e) => e.title === 'ניווט לילה');
    expect(night).toBeTruthy();
    expect((await c.cmd.post('/api/plan-key-events/remove', { key: night!.key })).status).toBe(200);
    let d = await tw();
    expect(d.weeks[0].key.map((e) => e.title)).not.toContain('ניווט לילה');
    expect(d.milestones.map((e) => e.title)).not.toContain('ניווט לילה');
    // nor in the week's own plan
    expect((await doc(0)).horizon[0].events.map((e) => e.title)).not.toContain('ניווט לילה');
    // offered to add again, marked as taken out
    expect((await candidates()).find((e) => e.key === night!.key)).toMatchObject({ dropped: true });
    // back: a main block again, not marked as added by hand
    expect((await c.cmd.post('/api/plan-key-events', { keys: [night!.key] })).status).toBe(200);
    d = await tw();
    const back = d.weeks[0].key.find((e) => e.title === 'ניווט לילה');
    expect(back).toBeTruthy();
    expect(back?.pinned).toBeFalsy();
    expect(back?.dropped).toBeFalsy();
    expect((await candidates()).map((e) => e.key)).not.toContain(night!.key);
    // and out once more
    expect((await c.cmd.post('/api/plan-key-events/remove', { key: night!.key })).status).toBe(200);
    expect((await tw()).weeks[0].key.map((e) => e.title)).not.toContain('ניווט לילה');
  });

  it('shows the week now and the three after it: day by day, the milestones, readiness, the risks with their week', async () => {
    const d = await tw();
    // today is 1.10, before the course: the week to come is the week now
    expect(d).toMatchObject({ startWeekId: weekIds[0], current: true, position: { first: 1, last: 4, total: 5 } });
    expect(d.weeks.map((w) => w.week.name)).toEqual(['שבוע התקפה', 'שבוע הגנה', 'שבוע שטח', 'שבוע מבחנים']);
    expect(d.weeks[0].key.map((e) => e.title)).toEqual(['ניווט לילה', 'מטווח הפעלת כוח', 'תרגיל התקפה', 'מבחן עקרונות']);
    // the main blocks only: not the lesson that morning, nor the routine (the physical training every morning, lunch)
    expect(d.weeks[0].key.map((e) => e.title)).not.toContain('שיעור: עקרונות התקפה');
    expect(d).toMatchObject({ calendars: [], calendarsFrom: 'schedule' });
    expect(d.weeks[2].key.map((e) => e.title)).toEqual(['טקס אמצע קורס']);
    expect(d.milestones.map((e) => e.title)).toEqual(['ניווט לילה', 'מטווח הפעלת כוח', 'תרגיל התקפה', 'מבחן עקרונות', 'טקס אמצע קורס', 'מבחן מסכם']);
    expect(d.weeks[0].plan).toEqual({ status: 'draft', approval: null, changed: false });
    expect(d.weeks[0].goals.items.join('\n')).toContain('להקנות ולתרגל: התקפה בשטח פתוח');

    const risks = d.risks.map((r) => `${r.weekNumber ?? '-'} ${r.level}: ${r.text}`);
    expect(risks).toContain('1 high: מפק"צ 3, האחראי על תרגיל התקפה, בהיעדרות ב-7.10');
    expect(risks).toContain('1 medium: למבחן עקרונות אין אחראי');
    expect(risks).toContain('2 medium: אין עדיין אירועי מפתח בלו"ז השבוע');
    expect(d.risks[0].level).toBe('high');
    expect(d.absences.map((a) => a.userName)).toEqual(['מפק"צ 3']);

    expect(d.requests).toContain('אישור תוכניות האימון: ניווט לילה, מטווח הפעלת כוח ותרגיל התקפה');
    expect(d.requests.join('\n')).toContain('הזמנה לטקס אמצע קורס');
    expect(d.visit?.title).toBe('טקס אמצע קורס');
    expect(d.bluf.text).toContain('שבועות 1-4 מתוך 5 בקורס: שבוע התקפה, שבוע הגנה, שבוע שטח ושבוע מבחנים.');
    expect(d.bluf.text).toContain('בתקופה: 2 מבחנים, 3 פעילויות שטח, טקס אחד ופעילות לילה אחת.');
    expect(d.bluf.text).toContain('0 מתוך 4 התוכניות השבועיות אושרו.');
    expect(d.status).toBe('draft');
  });

  it('names the main events of each week - and puts them in the milestones, a committee too', async () => {
    await event('ועדות הערכה', '2026-10-13', '09:00', '12:00', c.ids.s1);
    await event('כש"ג סף', '2026-10-14', '06:00', '07:30', c.ids.s1);
    const d = await tw();
    const mainOf = (i: number) => d.weeks[i].key.filter((e) => e.main).map((e) => e.title);
    // the range is a key block, not a main event
    expect(mainOf(0)).toEqual(['ניווט לילה', 'תרגיל התקפה', 'מבחן עקרונות']);
    expect(mainOf(1)).toEqual(['ועדות הערכה', 'כש"ג סף']);
    expect(d.milestones.map((e) => e.title)).toEqual(expect.arrayContaining(['ועדות הערכה', 'כש"ג סף', 'מטווח הפעלת כוח']));
  });

  it("does not leave out a weekend between weeks: it is the week before's", async () => {
    await event('תרגיל סוף שבוע', '2026-10-10', '06:00', '20:00', c.ids.s3);
    const d = await tw();
    expect(d.weeks[0].key.map((e) => e.title)).toContain('תרגיל סוף שבוע');
    expect(d.weeks[1].key.map((e) => e.title)).not.toContain('תרגיל סוף שבוע');
    expect(d.milestones.map((e) => e.title)).toContain('תרגיל סוף שבוע');
  });

  it('reads the calendar chosen for the plans - only it, and only its main blocks', async () => {
    const company = 'https://calendar.google.com/calendar/ical/company%40group.calendar.google.com/private-x/basic.ics';
    const shown = 'https://calendar.google.com/calendar/ical/shown%40group.calendar.google.com/private-y/basic.ics';
    const weeksCal = 'https://calendar.google.com/calendar/ical/weeks%40group.calendar.google.com/private-z/basic.ics';
    const ics = (name: string, events: string[][]) =>
      ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Google Inc//Google Calendar 70.9054//EN', `X-WR-CALNAME:${name}`, ...events.flatMap((e, i) => ['BEGIN:VEVENT', `UID:${name}-${i}@google.com`, ...e, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');
    const calendars: Record<string, string> = {
      [company]: ics('יומן הפלוגה', [
        // a one-day marker naming the week is not an activity
        ['DTSTART;VALUE=DATE:20261011', 'DTEND;VALUE=DATE:20261012', 'SUMMARY:שבוע 2 - הגנה'],
        ['DTSTART:20261012T060000Z', 'DTEND:20261012T090000Z', 'SUMMARY:תרגיל הגנה בשטח', 'LOCATION:שטח צפוני'],
        // a block of whole days is one of the main blocks
        ['DTSTART;VALUE=DATE:20261014', 'DTEND;VALUE=DATE:20261017', 'SUMMARY:גיבוש פלוגתי'],
        // a lesson and the routine are not
        ['DTSTART:20261013T070000Z', 'DTEND:20261013T080000Z', 'SUMMARY:שיעור: עקרונות הגנה'],
        ['DTSTART:20261011T033000Z', 'DTEND:20261011T040000Z', 'RRULE:FREQ=DAILY;COUNT=5', 'SUMMARY:מסדר בוקר'],
      ]),
      [shown]: ics('יומן אחר', [['DTSTART:20261013T120000Z', 'DTEND:20261013T150000Z', 'SUMMARY:תרגיל מהיומן האחר']]),
      [weeksCal]: ics('יומן השבועות', [['DTSTART:20261012T120000Z', 'DTEND:20261012T150000Z', 'SUMMARY:מטווח מיומן השבועות']]),
    };
    setCalendarFetcher(async (url) => calendars[url] ?? '');
    const titles = (d: ThreeWeekPlan) => d.weeks.flatMap((w) => w.key.map((e) => e.title));
    try {
      // the calendar the weeks came from is not read; with no calendar chosen, the schedule's are
      db().run("INSERT INTO meta(key, value) VALUES ('weeks_calendar_url', ?)", weeksCal);
      expect((await c.cmd.post('/api/calendar/sources', { name: '', url: shown })).status).toBe(200);
      let d = await tw();
      expect(d).toMatchObject({ calendarsFrom: 'schedule', calendars: [{ name: 'יומן אחר', count: 1, error: null }] });
      expect(titles(d)).toContain('תרגיל מהיומן האחר');
      expect(titles(d)).not.toContain('מטווח מיומן השבועות');

      // the one the server was set up with: only it, by its Google name, its main blocks
      process.env.PLAN_CALENDAR_URL = company;
      d = await tw();
      expect(d).toMatchObject({ calendarsFrom: 'plan', calendars: [{ name: 'יומן הפלוגה', count: 2, error: null }] });
      expect(d.weeks[1].key.map((e) => e.title)).toEqual(['תרגיל הגנה בשטח', 'גיבוש פלוגתי']);
      expect(d.weeks[1].key[1]).toMatchObject({ date: '2026-10-14', endDate: '2026-10-16', startTime: null });
      expect(titles(d)).not.toContain('תרגיל מהיומן האחר');
      expect(titles(d)).not.toContain('שיעור: עקרונות הגנה');
      // the week's own document reads it too
      expect((await doc(1)).horizon[0].events.map((e) => e.title)).toEqual(['תרגיל הגנה בשטח', 'גיבוש פלוגתי']);

      // the commander's to see and change; the schedule's connected calendars offered by name
      const srcId = (await c.cmd.get('/api/calendar/sources')).body[0].id as number;
      const connected = [{ id: srcId, name: 'יומן אחר' }];
      expect((await c.s1.get('/api/plan-calendars')).status).toBe(403);
      expect((await c.cmd.get('/api/plan-calendars')).body).toEqual({ calendars: [{ index: 0, name: 'יומן הפלוגה', error: null, loading: false }], fromServer: true, connected });
      expect((await c.cmd.post('/api/plan-calendars', { url: company })).status).toBe(400); // already chosen
      // none chosen: back to the schedule's calendars
      expect((await c.cmd.del('/api/plan-calendars/0')).body).toEqual({ calendars: [], fromServer: false, connected });
      expect((await tw()).calendarsFrom).toBe('schedule');
      // chosen in the app, with no name: the one it has in Google
      expect((await c.cmd.post('/api/plan-calendars', { name: '', url: company })).body).toEqual({ calendars: [{ index: 0, name: 'יומן הפלוגה', error: null, loading: false }], fromServer: false, connected });
      expect((await tw()).calendars).toEqual([{ name: 'יומן הפלוגה', count: 2, error: null, loading: false }]);

      // a calendar connected to the schedule added in one tap: by its id, its address never sent out
      expect((await c.s1.post('/api/plan-calendars', { sourceId: srcId })).status).toBe(403);
      const both = await c.cmd.post('/api/plan-calendars', { sourceId: srcId });
      expect(both.status).toBe(200);
      expect(both.body.calendars.map((x: { name: string }) => x.name)).toEqual(['יומן הפלוגה', 'יומן אחר']);
      expect(both.body.connected).toEqual([]);
      expect(JSON.stringify(both.body)).not.toContain('private-');
      expect(JSON.stringify((await c.cmd.get('/api/plan-calendars')).body)).not.toContain('private-');
      // the plans read both
      d = await tw();
      expect(d.calendars.map((x) => x.name)).toEqual(['יומן הפלוגה', 'יומן אחר']);
      expect(titles(d)).toEqual(expect.arrayContaining(['תרגיל הגנה בשטח', 'גיבוש פלוגתי', 'תרגיל מהיומן האחר']));
      // once is enough
      expect((await c.cmd.post('/api/plan-calendars', { sourceId: srcId })).status).toBe(400);
      expect((await c.cmd.post('/api/plan-calendars', { sourceId: 99999 })).status).toBe(404);
    } finally {
      delete process.env.PLAN_CALENDAR_URL;
      setCalendarFetcher(async () => '');
    }
  });

  it('a big calendar Google is slow to send: chosen at once, loading meanwhile, then kept for every instance', async () => {
    const company = 'https://calendar.google.com/calendar/ical/big%40group.calendar.google.com/private-b/basic.ics';
    const text = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'X-WR-CALNAME:יומן גדול',
      ...['20261012', '20261013'].flatMap((d, i) => ['BEGIN:VEVENT', `UID:big-${i}@google.com`, `DTSTART:${d}T060000Z`, `DTEND:${d}T090000Z`, `SUMMARY:תרגיל ${i + 1}`, 'END:VEVENT']),
      'END:VCALENDAR',
    ].join('\r\n');
    let send: (t: string) => void = () => undefined;
    let mode: 'slow' | 'hang' | 'timeout' = 'slow';
    setCalendarFetcher((url) => {
      if (mode === 'timeout') return Promise.reject(Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }));
      if (mode === 'hang' || url !== company) return new Promise<string>(() => undefined);
      return new Promise<string>((r) => (send = r));
    });
    setCalendarWaits(20, 40);
    try {
      // Google has not sent it yet: chosen all the same, and said to be on its way
      const chosen = await c.cmd.post('/api/plan-calendars', { name: '', url: company });
      expect(chosen.status).toBe(200);
      expect(chosen.body.calendars).toEqual([{ index: 0, name: 'יומן Google', error: null, loading: true }]);
      expect((await tw()).calendars).toEqual([{ name: 'יומן Google', count: 0, error: null, loading: true }]);
      // it comes in: its name and its blocks
      send(text);
      await calendarReadsSettled();
      expect((await c.cmd.get('/api/plan-calendars')).body.calendars).toEqual([{ index: 0, name: 'יומן גדול', error: null, loading: false }]);
      expect((await tw()).calendars).toEqual([{ name: 'יומן גדול', count: 2, error: null, loading: false }]);
      // an instance starting cold has the shared copy at once, while Google would keep it waiting
      mode = 'hang';
      forgetCalendarCopies();
      expect((await tw()).calendars).toEqual([{ name: 'יומן גדול', count: 2, error: null, loading: false }]);
      // Google not sending a calendar in time: said in words
      mode = 'timeout';
      const late = await c.cmd.post('/api/plan-calendars', { name: '', url: 'https://calendar.google.com/calendar/ical/late%40group.calendar.google.com/private-l/basic.ics' });
      expect(late.status).toBe(400);
      expect(late.body.error).toContain('Google לא סיים לשלוח את היומן בזמן');
    } finally {
      setCalendarWaits(2_500, 5_000);
      setCalendarFetcher(async () => '');
      await c.cmd.del('/api/plan-calendars/0');
    }
  });

  it('starts at any week; at the end of the course it holds fewer weeks', async () => {
    const d = await tw(`/${weekIds[3]}`);
    expect(d).toMatchObject({ current: false, position: { first: 4, last: 5, total: 5 } });
    expect(d.weeks.map((w) => w.week.name)).toEqual(['שבוע מבחנים', 'שבוע סיום']);
    expect((await c.cmd.get('/api/three-week/9999')).status).toBe(404);
  });

  it("says where each week's own plan stands, and the commander rewrites the bottom line", async () => {
    await c.cmd.post(`/api/plans/${weekIds[1]}/approve`, { by: 'מח"ט', on: '2026-10-01' });
    let d = await tw();
    expect(d.weeks[1].plan).toMatchObject({ status: 'approved', approval: { by: 'מח"ט', on: '2026-10-01' } });
    expect(d.bluf.text).toContain('1 מתוך 4 התוכניות השבועיות אושרו.');
    d = (await c.cmd.patch(`/api/three-week/${weekIds[0]}`, { bluf: 'שורה תחתונה לארבעת השבועות' })).body as ThreeWeekPlan;
    expect(d.bluf).toMatchObject({ text: 'שורה תחתונה לארבעת השבועות', edited: true });
    d = (await c.cmd.patch(`/api/three-week/${weekIds[0]}`, { bluf: null })).body as ThreeWeekPlan;
    expect(d.bluf.edited).toBe(false);
    // a week's own wording of what it asks comes first
    await c.cmd.patch(`/api/plans/${weekIds[2]}`, { requests: ['רכב נוסף לטקס'] });
    expect((await tw()).requests[0]).toBe('רכב נוסף לטקס');
  });

  it('the requests of the commander above are written in their own words, and go back to the draft', async () => {
    const draft = (await tw()).requests;
    let d = (await c.cmd.patch(`/api/three-week/${weekIds[0]}`, { requests: ['תגבור שני מדריכים לניווט', 'אישור יציאה מוקדמת'] })).body as ThreeWeekPlan;
    expect(d).toMatchObject({ requests: ['תגבור שני מדריכים לניווט', 'אישור יציאה מוקדמת'], requestsEdited: true });
    // only the window's: the next four weeks keep their draft
    expect((await tw(`/${weekIds[1]}`)).requestsEdited).toBe(false);
    d = (await c.cmd.patch(`/api/three-week/${weekIds[0]}`, { requests: null })).body as ThreeWeekPlan;
    expect(d).toMatchObject({ requests: draft, requestsEdited: false });
    expect((await c.cmd.patch(`/api/three-week/${weekIds[0]}`, { requests: ['x'.repeat(501)] })).status).toBe(400);
  });

  it('records the approval of the four weeks, and shows what changed in them since', async () => {
    expect((await c.cmd.post(`/api/three-week/${weekIds[0]}/approve`, { by: 'מח"ט', on: '2026-10-09' })).status).toBe(400); // not yet
    let d = (await c.cmd.post(`/api/three-week/${weekIds[0]}/approve`, { by: 'אל"ם ישראלי', on: '2026-10-01', notes: 'לתאם את הטקס מול ההורים' })).body as ThreeWeekPlan;
    expect(d).toMatchObject({ status: 'approved', approval: { by: 'אל"ם ישראלי', on: '2026-10-01', notes: 'לתאם את הטקס מול ההורים' }, changes: [] });
    expect((await c.cmd.patch(`/api/events/${eventIds['טקס אמצע קורס']}`, { date: '2026-10-21' })).status).toBe(200);
    d = await tw();
    expect(d.changes).toEqual(['הוזז: טקס אמצע קורס - משלישי 20.10 18:00 לרביעי 21.10 18:00']);
    // the four weeks from the next week are a document of their own
    expect((await tw(`/${weekIds[1]}`)).status).toBe('draft');
    d = (await c.cmd.patch(`/api/three-week/${weekIds[0]}`, { status: 'ready' })).body as ThreeWeekPlan;
    expect(d).toMatchObject({ status: 'ready', approval: null, changes: [] });
  });
});

describe("the plan's risks and lessons, written in", () => {
  it("risks: the writer's in place of the draft, in the four weeks too - and back to the draft", async () => {
    const mine = [
      { level: 'high', text: 'עומס בשבוע ההתקפה', answer: 'תגבור מפקדים' },
      { level: 'medium', text: 'מזג אוויר', answer: '' },
    ];
    let d = (await c.cmd.patch(`/api/plans/${weekIds[0]}`, { risks: mine })).body as PlanDocument;
    expect(d).toMatchObject({ risks: mine, risksEdited: true });
    // the four weeks take each week's as its plan has it
    let tw = (await c.cmd.get(`/api/three-week/${weekIds[0]}`)).body as ThreeWeekPlan;
    expect(tw.risksEdited).toBe(false);
    expect(tw.risks).toContainEqual({ ...mine[0], weekNumber: d.week.number });
    // ...or their own, written in
    tw = (await c.cmd.patch(`/api/three-week/${weekIds[0]}`, { risks: [{ level: 'medium', text: 'תקופה עמוסה', answer: 'פריסה מוקדמת' }] })).body as ThreeWeekPlan;
    expect(tw).toMatchObject({ risks: [{ level: 'medium', text: 'תקופה עמוסה', answer: 'פריסה מוקדמת', weekNumber: null }], risksEdited: true });
    expect((await c.cmd.patch(`/api/plans/${weekIds[0]}`, { risks: [{ level: 'urgent', text: 'x' }] })).status).toBe(400);
    d = (await c.cmd.patch(`/api/plans/${weekIds[0]}`, { risks: null })).body as PlanDocument;
    expect(d.risksEdited).toBe(false);
    expect(d.risks.length).toBeGreaterThan(0);
    // a track's too
    const track = ((await c.cmd.get('/api/tracks')).body as { id: number }[])[0].id;
    expect(((await c.cmd.patch(`/api/plans/tracks/${track}`, { risks: [] })).body as TrackPlanDocument)).toMatchObject({ risks: [], risksEdited: true });
  });

  it('lessons: done, not done or otherwise, with the words - kept for the week, the same in its four weeks', async () => {
    // a lesson for "שבוע הגנה" from an earlier week of that name
    const before = (await c.cmd.post('/api/weeks', { name: 'שבוע הגנה', startDate: '2026-09-20', endDate: '2026-09-24' })).body.id as number;
    const debrief = (await c.cmd.post('/api/debriefs', { kind: 'weekly', weekId: before, title: 'תחקיר שבועי', occurredOn: '2026-09-24' })).body.debrief.id;
    await c.cmd.post(`/api/debriefs/${debrief}/items`, { kind: 'lesson', horizon: 'next', body: 'להקדים את תרגיל ההגנה' });
    expect((await doc(1)).lessons.map((l) => [l.body, l.mark])).toEqual([['להקדים את תרגיל ההגנה', null]]);

    const marked = (await c.cmd.put(`/api/plans/${weekIds[1]}/lesson-mark`, { body: 'להקדים את תרגיל ההגנה', status: 'other', note: 'הוקדם ביום' })).body as PlanDocument;
    expect(marked.lessons[0].mark).toEqual({ status: 'other', note: 'הוקדם ביום' });
    const tw = (await c.cmd.get(`/api/three-week/${weekIds[0]}`)).body as ThreeWeekPlan;
    expect(tw.weeks.find((p) => p.week.id === weekIds[1])!.lessons.items).toEqual([{ body: 'להקדים את תרגיל ההגנה', mark: { status: 'other', note: 'הוקדם ביום' } }]);
    expect((await c.cmd.put(`/api/plans/${weekIds[1]}/lesson-mark`, { body: 'להקדים את תרגיל ההגנה', status: 'maybe' })).status).toBe(400);
    expect(((await c.cmd.put(`/api/plans/${weekIds[1]}/lesson-mark`, { body: 'להקדים את תרגיל ההגנה', status: null })).body as PlanDocument).lessons[0].mark).toBeNull();

    // a track's lesson, kept for the track
    const tracks = (await c.cmd.get('/api/tracks')).body as { id: number; name: string }[];
    const field = tracks.find((t) => t.name === 'שטח')!.id;
    const td = (await c.cmd.post('/api/debriefs', { kind: 'track', trackId: field, title: 'תחקיר ציר שטח', occurredOn: '2026-10-08' })).body.debrief.id;
    await c.cmd.post(`/api/debriefs/${td}/items`, { kind: 'lesson', horizon: 'next', body: 'מים בכל נקודה' });
    const t = (await c.cmd.put(`/api/plans/tracks/${field}/lesson-mark`, { body: 'מים בכל נקודה', status: 'done', note: '' })).body as TrackPlanDocument;
    expect(t.lessons.find((l) => l.body === 'מים בכל נקודה')!.mark).toEqual({ status: 'done', note: '' });
  });
});
