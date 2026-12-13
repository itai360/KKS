// The course's debrief by subject (תחקור קורס) - logistics: one document of the events the debriefs told of,
// the points raised for the weekly and the lessons, by week and date and by training track.

import { beforeEach, describe, expect, it } from 'vitest';
import { tellsOf, type CourseDebriefDoc } from '../../shared/courseDebrief';
import { setup, type Ctx } from './helpers';

let c: Ctx;
let w1 = 0;
let w2 = 0;

beforeEach(async () => {
  c = await setup();
  w1 = (await c.cmd.post('/api/weeks', { name: 'שבוע שטח', startDate: '2026-09-27', endDate: '2026-10-03' })).body.id;
  w2 = (await c.cmd.post('/api/weeks', { name: 'שבוע ניווטים', startDate: '2026-10-04', endDate: '2026-10-10' })).body.id;
});

describe('the logistics words', () => {
  it('tell of logistics - and not what only looks like it', () => {
    for (const t of ['ההסעה איחרה בשעה', 'חסרו מים בנקודה', 'לא הגיעו מנות קרב', 'שקי שינה רטובים', 'ציוד הקשר לא נבדק', 'ברכב הפינוי', 'חלוקת ג׳ריקנים', 'המחסנים סגורים', 'אין אוכל חם בלילה', 'הלינה בשטח'])
      expect(tellsOf('logistics', t), t).toBe(true);
    for (const t of ['הרכב הצוות השתנה', 'שיחה עם הצוער', 'מימוש התוכנית', 'שתיים בלילה', 'תיאור המקרה'])
      expect(tellsOf('logistics', t), t).toBe(false);
  });
});

describe('the course debrief - logistics', () => {
  it('gathers the debriefs’ events and lessons, the weekly’s points and the lessons, each with its date, week and track', async () => {
    // an event debrief: its logistics question is the subject's whatever it says; its lists by their words
    const ev = (
      await c.s1.post('/api/debriefs', {
        kind: 'event',
        title: 'תחקיר מארס',
        occurredOn: '2026-10-06',
        answers: { logistics: 'נקודת המים השנייה לא נפתחה בזמן', improve: ['להקדים את ההסעה חזרה', 'לחדד את התדריך'], sustain: ['חלוקת המנות עבדה'] },
      })
    ).body.debrief;
    await c.s1.post(`/api/debriefs/${ev.id}/items`, { kind: 'finding', body: 'ציוד הקשר לא נבדק לפני היציאה' });
    await c.s1.post(`/api/debriefs/${ev.id}/items`, { kind: 'finding', body: 'הצוערים היו עייפים' });
    await c.s1.post(`/api/debriefs/${ev.id}/topics`, { title: 'חלוקת ג׳ריקנים בנקודות' });
    // the weekly: a topic and a closure on it; the commander's points stay out
    await c.s1.post('/api/weekly/items', { weekId: w1, kind: 'topic', title: 'אוכל חם לשטח', details: 'שני לילות בלי ארוחה חמה' });
    await c.s1.post('/api/weekly/items', { weekId: w1, kind: 'topic', title: 'עומס הש"ג על הצוערים' });
    await c.cmd.post('/api/weekly/items', { weekId: w1, kind: 'point', title: 'ציוד אישי - לבדוק' });

    const doc = (await c.s2.get('/api/course-debrief/logistics')).body as CourseDebriefDoc;
    expect(doc.weeks.map((w) => w.id)).toEqual([w1, w2]);
    const got = doc.entries.map((e) => [e.type, e.text, e.weekId, e.source]);
    expect(got).toEqual([
      ['discussion', 'אוכל חם לשטח - שני לילות בלי ארוחה חמה', w1, 'שבועי - נקודה לשיח'],
      ['event', 'ציוד הקשר לא נבדק לפני היציאה', w2, 'תחקיר מארס'],
      ['event', 'נקודת המים השנייה לא נפתחה בזמן', w2, 'תחקיר מארס'],
      ['lesson', 'חלוקת המנות עבדה', w2, 'תחקיר מארס'],
      ['lesson', 'להקדים את ההסעה חזרה', w2, 'תחקיר מארס'],
      ['discussion', 'חלוקת ג׳ריקנים בנקודות', w2, 'תחקיר מארס - נקודה לדיון'],
    ]);
    // the question it answered, said with it
    expect(doc.entries.find((e) => e.text.startsWith('נקודת המים'))).toMatchObject({ detail: 'ציוד, מים ומזון, הסעות, קשר וכוח אדם (סגל, מדריכים, חובשים) - מה חסר ומה היה מיותר', link: `/debriefs/${ev.id}` });
    expect((await c.s2.get('/api/course-debrief/other')).status).toBe(400);
  });

  it('a track: the debrief’s, else the one its words name', async () => {
    // the course's tracks: ניווטים among them, named by "ניווט" too
    const track = ((await c.cmd.get('/api/tracks')).body as { id: number; name: string }[]).find((t) => t.name === 'ניווטים')!.id;
    const d = (await c.s1.post('/api/debriefs', { kind: 'track', trackId: track, title: 'תחקיר ציר', occurredOn: '2026-09-29', answers: { improve: ['מנות קרב לכל צוער'] } })).body.debrief;
    await c.s1.post('/api/weekly/items', { weekId: w1, kind: 'closure', title: 'הסעה לניווט הלילה' });
    const doc = (await c.s2.get('/api/course-debrief/logistics')).body as CourseDebriefDoc;
    expect(doc.entries.map((e) => [e.text, e.trackName])).toEqual([
      ['מנות קרב לכל צוער', 'ניווטים'],
      ['הסעה לניווט הלילה', 'ניווטים'],
    ]);
    expect(doc.entries[0]).toMatchObject({ type: 'lesson', link: `/debriefs/${d.id}` });
    // a track's name inside another word is not it: "דת" in "נקודת"
    await c.s1.post('/api/weekly/items', { weekId: w1, kind: 'topic', title: 'נקודת המים נפתחה באיחור' });
    expect(((await c.s2.get('/api/course-debrief/logistics')).body as CourseDebriefDoc).entries.find((e) => e.text.startsWith('נקודת'))).toMatchObject({ trackName: null });
  });
});
