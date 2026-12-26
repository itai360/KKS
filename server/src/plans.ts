// Plan approval (אישור תוכניות): a document for every course week that the commander presents to
// the commander above them - the week's key activities and the three weeks after it, the goals,
// the achievements expected, what to emphasise, the risks and how they are met, and what the
// commander needs from them. Everything starts as a draft written from the course's own data
// (the schedule and connected calendars, preparation tasks, the previous cycle's lessons, the
// staff's absences, the cadets' standing); the commander rewrites any part, then records the
// approval. When the week's key activities change after that, the document says what changed.

import { z } from 'zod';
import { addDays, diffDays, isDateKey, localDateKey, shortDate, weekdayName } from '../../shared/dates';
import { goalsFromText } from '../../shared/debriefForms';
import type { Absence, BankLesson, ExternalEvent, PlanDocument, PlanEvent, PlanEventKind, PlanHorizonWeek, PlanListItem, PlanRisk, PlanSection, PlanLessonMark, PlanSectionKey, PlanSignoff, PlansOverview, PlanStatus, ScheduleEvent, ThreeWeekPlan, Track, TrackPlanDocument, TrackPlanLesson, TrackPlanListItem, Week } from '../../shared/types';
import type { UserRow } from './auth';
import { badRequest, clock, forbidden, getSettings, notFound, nowIso, tz } from './core';
import { db } from './db';
import { listAbsences } from './absences';
import { readPlanCalendars, type CalendarRead } from './calendar';
import { lessonBank } from './debriefs';
import { changed } from './journal';
import { listEvents } from './schedule';
import { getCourseWeek, listCourseWeeks } from './weeks';
import { getTrack, listTracks, trackDetail, trackWithPrevious } from './tracks';
import { searchKey, shorthand, titleSays } from '../../shared/search';
import { isCommander } from './taskRepo';
import { markPlansReviewed } from './plansReviewed';
import type { WeeklyBrief } from '../../shared/weekly';

const SECTIONS: PlanSectionKey[] = ['goals', 'achievements', 'emphases', 'requests'];
/** from this weight an activity is a key one */
const KEY_WEIGHT = 3;

// ---------------- reading the schedule ----------------

type Kind = PlanEventKind | 'routine';

// The first rule that matches decides. Plain Hebrew words of the trade, nothing of any course's own.
const RULES: [Kind, RegExp][] = [
  ['routine', /ארוחת|ארוחה|מסדר בוקר|מסדר ערב|מסדר נוכחות|סיכום יום|ת"ש|ת״ש|כיבוי אורות|השכמה|ניקיון|זמן אישי|זמן מפקד|שעת מפקד|הפסקה|התארגנות|מקלחות/],
  // a fitness test (כש"ג סף / אמצע / סוף) is an exam, not a training session; בחמ"ס too
  ['exam', /מבחן|מבחני|בוחן|בוחנים|בחנים|בחינה|מבדק|בחמ["״]?ס|כש["״]?ג\s*(?:-\s*)?(?:סף|אמצע|סוף|פתיחה|מסכם|מסכמ)|\btest\b|\bquiz\b/i],
  ['ceremony', /טקס|השבעה|הענקת|מסדר סיום|יום הורים|ערב הורים|ביקור משפחות|כנס/],
  ['learning', /^\s*(שיעור|הרצאה|סדנה|הדרכה|לימוד|סמינר)/],
  ['staff', /^\s*(תחקיר|ישיבת|ישיבה|הכנה|תדריך)/],
  ['range', /מטווח|ירי|קליעה/],
  ['navigation', /ניווט|מסע/],
  ['field', /תרגיל|מארס|שטח|לילה|ביוואק|לינת|פשיטה|מארב|התקפה|הגנה/],
  ['visit', /ביקור|סיור|מפגש עם|אורח|יום חשיפה/],
  ['evaluation', /שיחות|שיחה אישית|משוב|הערכה|ועדה|ועדת|ועדות|ראיון|ראיונות|סוציומטרי|חוות דעת/],
  ['values', /ערכים|מורשת|גיבוש|זהות|שיח|ערב צוות|ערב פלוגה/],
  ['physical', /אימון גופני|א["״]ג|כש["״]ג|קא["״]ח|מדא["״]ג|שכיבות סמיכה|כושר|ספורט|ריצה|קרב מגע|שחייה/],
  ['staff', /סגל|ישיבת|ישיבה|תחקיר|פתיחת שבוע|סגירת שבוע|תדריך|הערכת מצב/],
  ['leave', /חופשה|יציאה|פסח|סוכות|ראש השנה|יום כיפור|חנוכה/],
  ['learning', /שיעור|הרצאה|סדנה|הדרכה|לימוד|סמינר|מצגת|למידה/],
];

const BASE_WEIGHT: Record<PlanEventKind, number> = {
  exam: 5,
  ceremony: 5,
  field: 4,
  navigation: 4,
  range: 4,
  visit: 3,
  evaluation: 3,
  learning: 2,
  values: 2,
  leave: 2,
  other: 2,
  physical: 1,
  staff: 1,
};

/** the course's main events - what a glance at the weeks names: exams and quizzes (כש"ג, בחמ"ס), ceremonies,
 * committees, exercises (מארס טורקי, תרגיל מסכם), navigations and marches */
const MAIN_WORDS = /ועד(?:ה|ת|ות)|מארס|תרגיל|ניווט|מסע|סוציומטרי/;
export const isMainEvent = (kind: Kind, title: string): boolean =>
  kind === 'exam' || kind === 'ceremony' || ((kind === 'field' || kind === 'navigation' || kind === 'evaluation') && MAIN_WORDS.test(title));

export function classify(title: string, notes = ''): Kind {
  for (const [kind, re] of RULES) if (re.test(title)) return kind;
  for (const [kind, re] of RULES) if (kind !== 'routine' && re.test(notes)) return kind;
  return 'other';
}

interface RawEvent {
  date: string;
  startTime: string | null;
  endTime: string | null;
  title: string;
  location: string;
  ownerName: string | null;
  notes: string;
  prep: { done: number; total: number } | null;
  source: 'course' | 'calendar';
}

// in the course's words: a calendar's "אימון גופני" is א"ג like the rest of the app
const norm = (s: string) => shorthand(s.replace(/\s+/g, ' ').trim());
/** a one-day calendar marker that names a course week ("שבוע 3 - התקפה"), not an activity */
const WEEK_MARKER = /^\s*שבוע(?![֐-׿])/;

function fromCourse(e: ScheduleEvent): RawEvent {
  return { date: e.date, startTime: e.startTime, endTime: e.endTime, title: norm(e.title), location: e.location, ownerName: e.ownerName, notes: e.notes, prep: { done: e.taskDone, total: e.taskTotal }, source: 'course' };
}

function fromCalendar(e: ExternalEvent): RawEvent | null {
  if (!e.startTime && WEEK_MARKER.test(e.title)) return null;
  return { date: e.date, startTime: e.startTime, endTime: e.endTime, title: norm(e.title), location: e.location, ownerName: null, notes: '', prep: null, source: 'calendar' };
}

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/**
 * The activities of some days: the same title on consecutive days is one activity (a field
 * week), and what comes back every day with little weight is the routine, left out - unless `keepRuns`:
 * a track's own document keeps them (א"ג every morning is what the track is), as one activity a run.
 */
export function readEvents(raw: RawEvent[], { keepRuns = false }: { keepRuns?: boolean } = {}): PlanEvent[] {
  // a connected calendar may hold the course's own schedule too
  const seen = new Set(raw.filter((e) => e.source === 'course').map((e) => `${e.date}|${e.title}`));
  const list = raw.filter((e) => e.source === 'course' || !seen.has(`${e.date}|${e.title}`));
  const byTitle = new Map<string, RawEvent[]>();
  for (const e of list) byTitle.set(e.title, [...(byTitle.get(e.title) ?? []), e]);

  const out: PlanEvent[] = [];
  for (const [title, all] of byTitle) {
    const sorted = [...all].sort((a, b) => a.date.localeCompare(b.date) || (a.startTime ?? '').localeCompare(b.startTime ?? ''));
    const runs: RawEvent[][] = [];
    for (const e of sorted) {
      const run = runs[runs.length - 1];
      const last = run?.[run.length - 1];
      if (last && (e.date === last.date || e.date === addDays(last.date, 1))) run.push(e);
      else runs.push([e]);
    }
    for (const run of runs) {
      const first = run[0];
      const last = run[run.length - 1];
      const kind = classify(title, first.notes);
      if (kind === 'routine') continue;
      const days = diffDays(last.date, first.date) + 1;
      // at the same hour every day of the week: routine, unless it carries weight. A block of whole days
      // (a calendar's all-day event over several days) is one of the main blocks, not the routine
      if (!keepRuns && days >= 3 && BASE_WEIGHT[kind] <= 2 && first.startTime) continue;
      const crosses = !!(first.startTime && first.endTime && first.endTime < first.startTime);
      // hours a day: a long day carries weight; the same short slot two days running does not
      const daily = first.startTime && first.endTime ? (minutes(first.endTime) - minutes(first.startTime) + (crosses ? 1440 : 0)) / 60 : first.startTime ? 0 : 24;
      const prep = run.some((e) => e.prep) ? run.reduce((s, e) => ({ done: s.done + (e.prep?.done ?? 0), total: s.total + (e.prep?.total ?? 0) }), { done: 0, total: 0 }) : null;
      out.push({
        key: `${first.date}|${first.startTime ?? ''}|${title}`,
        title,
        date: first.date,
        endDate: last.date,
        startTime: first.startTime,
        endTime: last.endTime,
        location: first.location,
        ownerName: first.ownerName,
        kind,
        weight: Math.min(6, BASE_WEIGHT[kind] + (daily >= 6 || (days > 1 && daily >= 4) ? 1 : 0)),
        night: /לילה/.test(title) || crosses || (first.startTime ?? '') >= '22:00',
        ...(isMainEvent(kind, title) ? { main: true } : {}),
        prep,
        source: first.source,
      });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || (a.startTime ?? '').localeCompare(b.startTime ?? '') || b.weight - a.weight);
}

/** the activities of some days - the course's schedule and the Google calendars - and how each calendar was read */
async function readBetween(from: string, to: string, withCalendars = true, keepRuns = false): Promise<{ events: PlanEvent[]; reads: CalendarRead[]; from: 'plan' | 'schedule' }> {
  const course = listEvents(from, to, false).map(fromCourse);
  let read: Awaited<ReturnType<typeof readPlanCalendars>> = { reads: [], from: 'schedule' };
  if (withCalendars) {
    try {
      read = await readPlanCalendars(from, to);
    } catch {
      /* a calendar that cannot be read leaves only the course's own schedule */
    }
  }
  const calendar = read.reads.flatMap((r) => r.events.map(fromCalendar).filter((e): e is RawEvent => !!e));
  return { events: withMarks(readEvents([...course, ...calendar], { keepRuns })), reads: read.reads, from: read.from };
}

async function eventsBetween(from: string, to: string, withCalendars = true, keepRuns = false): Promise<PlanEvent[]> {
  return (await readBetween(from, to, withCalendars, keepRuns)).events;
}

// ---------------- the key schedule by hand ----------------
// What the rules take for the main blocks is a start: an activity they did not take (a lesson, a meeting, a
// visit not named so) added from the schedule is a key event in the plans like the rest - the three-week
// plan and the week's own - and a main block taken out is not one any more. Each kept by its key (its day,
// hour and title): moved or renamed, it is a new activity, to the rules again.

/** added by hand, and taken out by hand: a key in one of them at most */
const PINS_KEY = 'plan_key_pins';
const DROPS_KEY = 'plan_key_drops';
const MAX_MARKS = 400;

function keyList(name: string): string[] {
  const raw = db().get<{ value: string }>('SELECT value FROM meta WHERE key = ?', name)?.value;
  try {
    const v = raw ? (JSON.parse(raw) as unknown) : [];
    // a key kept before the shorthand ("...|אימון גופני") is the same activity's key now
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map(shorthand) : [];
  } catch {
    return [];
  }
}

const saveKeyList = (name: string, list: string[]) =>
  db().run('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', name, JSON.stringify(list.slice(-MAX_MARKS)));

/** marked: one added that the rules did not take ("pinned"), one taken out ("dropped") */
function withMarks(list: PlanEvent[]): PlanEvent[] {
  const pins = new Set(keyList(PINS_KEY));
  const drops = new Set(keyList(DROPS_KEY));
  if (pins.size || drops.size)
    for (const e of list) {
      if (pins.has(e.key)) {
        // a main block taken out and put back is a main block again, with no mark
        if (e.weight < KEY_WEIGHT) e.pinned = true;
      } else if (drops.has(e.key)) e.dropped = true;
    }
  return list;
}

const addSchema = z.object({ keys: z.array(z.string().trim().min(3).max(300)).min(1).max(60) });
const removeSchema = z.object({ key: z.string().trim().min(3).max(300) });

/** activities of the schedule into the key schedule - one taken out before, back in */
export function addKeyEvents(raw: unknown): void {
  const keys = [...new Set(addSchema.parse(raw).keys)];
  const pins = keyList(PINS_KEY);
  saveKeyList(PINS_KEY, [...pins.filter((k) => !keys.includes(k)), ...keys]);
  saveKeyList(DROPS_KEY, keyList(DROPS_KEY).filter((k) => !keys.includes(k)));
  changed('plans');
}

/** one out of the key schedule: added by hand, or a main block of the rules */
export function removeKeyEvent(raw: unknown): void {
  const { key } = removeSchema.parse(raw);
  saveKeyList(PINS_KEY, keyList(PINS_KEY).filter((k) => k !== key));
  saveKeyList(DROPS_KEY, [...keyList(DROPS_KEY).filter((k) => k !== key), key]);
  changed('plans');
}

/** what the three-week window's schedule holds besides its key events: what can be added to them */
export async function threeWeekCandidates(startWeekId: number): Promise<PlanEvent[]> {
  const start = getCourseWeek(startWeekId);
  const span = horizonWeeks(start, listCourseWeeks());
  const last = span[span.length - 1];
  return (await eventsBetween(start.startDate, last.endDate)).filter((e) => !isKey(e));
}

const isKey = (e: PlanEvent) => !!e.pinned || (!e.dropped && e.weight >= KEY_WEIGHT);
const inWeek = (e: PlanEvent, w: { startDate: string; endDate: string }) => e.date >= w.startDate && e.date <= w.endDate;

// ---------------- wording ----------------

/** "א", "א וב", "א, ב וג" */
export function joinHe(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  const last = items[items.length - 1];
  const and = /^[א-ת]/.test(last) ? `ו${last}` : `ו-${last}`;
  return `${items.slice(0, -1).join(', ')} ${and}`;
}

const dayLabel = (e: Pick<PlanEvent, 'date' | 'endDate'>) => (e.endDate !== e.date ? `${shortDate(e.date)}-${shortDate(e.endDate)}` : `יום ${weekdayName(e.date)} ${shortDate(e.date)}`);
const whenLabel = (e: PlanEvent) => `${dayLabel(e)}${e.startTime && e.endDate === e.date ? `, ${e.startTime}` : ''}`;
const titles = (list: PlanEvent[], n = 2) => joinHe(list.slice(0, n).map((e) => e.title));
/** a lesson's subject: "שיעור: עקרונות התקפה" -> "עקרונות התקפה" */
const subject = (title: string) => title.replace(/^\s*(שיעור|הרצאה|סדנה|הדרכה|לימוד|סמינר)\s*[:\-–]?\s*/, '').trim() || title;
const byWeight = (list: PlanEvent[]) => [...list].sort((a, b) => b.weight - a.weight || a.date.localeCompare(b.date));
const ofKind = (list: PlanEvent[], ...kinds: PlanEventKind[]) => byWeight(list.filter((e) => kinds.includes(e.kind)));
const unique = (items: string[]) => [...new Set(items.map((s) => s.trim()).filter(Boolean))];
/** "צוער אחד" / "3 צוערים" */
const count = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);
const cadetsCount = (n: number) => count(n, 'צוער אחד', 'צוערים');

interface Facts {
  week: Week;
  index: number;
  total: number;
  phase: PlanDocument['position']['phase'];
  /** this week's activities, the key ones and the rest */
  all: PlanEvent[];
  key: PlanEvent[];
  ahead: PlanHorizonWeek[];
  absences: Absence[];
  lessons: BankLesson[];
  cadets: PlanDocument['cadets'];
  risks: PlanRisk[];
  visit: PlanEvent | null;
}

function draftGoals(f: Pick<Facts, 'week' | 'all'>): string[] {
  const out = goalsFromText(f.week.goals)
    .map((g) => g.goal)
    .slice(0, 3);
  if (!out.length && f.week.topic) out.push(`להקנות ולתרגל: ${f.week.topic}`);
  const exam = ofKind(f.all, 'exam');
  const field = ofKind(f.all, 'field');
  const range = ofKind(f.all, 'range');
  const nav = ofKind(f.all, 'navigation');
  const ceremony = ofKind(f.all, 'ceremony');
  const visit = ofKind(f.all, 'visit');
  const evaluation = ofKind(f.all, 'evaluation');
  const learning = ofKind(f.all, 'learning');
  if (field.length) out.push(`לתרגל את הצוערים בתנאי שטח, בהפעלת כוח ובקבלת החלטות תחת לחץ - ${titles(field)}`);
  if (range.length) out.push(`לבסס מיומנות ירי ומשמעת בטיחות בנשק - ${titles(range)}`);
  if (nav.length) out.push(`לפתח התמצאות, עצמאות ועמידה במאמץ - ${titles(nav)}`);
  if (exam.length) out.push(`לבחון את רמת השליטה של הצוערים ולזהות מוקדם את מי שצריך חיזוק - ${titles(exam)}`);
  if (learning.length) out.push(`להקנות ידע מקצועי: ${joinHe(unique(learning.map((e) => subject(e.title))).slice(0, 3))}`);
  if (ceremony.length) out.push(`לחזק גאוות יחידה, שייכות וזהות - ${titles(ceremony)}`);
  if (visit.length) out.push(`להרחיב את ההיכרות של הצוערים עם המערכת שאליה ייצאו - ${titles(visit)}`);
  if (evaluation.length) out.push(`לתת לכל צוער תמונת מצב אישית ויעדים להמשך - ${titles(evaluation)}`);
  if (f.all.some((e) => e.kind === 'values')) out.push('לחזק את השיח הערכי ואת הגיבוש בצוותים');
  if (!out.length) out.push('לבנות את לו"ז השבוע ולהגדיר את מטרותיו');
  return unique(out).slice(0, 6);
}

function draftAchievements(f: Facts): string[] {
  const out: string[] = [];
  for (const e of ofKind(f.all, 'exam').slice(0, 2)) out.push(`כל הצוערים נבחנו ב${e.title}; למי שלא עמד ביעד - תוכנית חיזוק ומועד נוסף`);
  for (const e of ofKind(f.all, 'field').slice(0, 2)) out.push(`${e.title} בוצע במלואו לפי התוכנית, ללא אירועי בטיחות, עם תחקיר ולקחים`);
  for (const e of ofKind(f.all, 'range').slice(0, 1)) out.push(`כל הצוערים השלימו את ${e.title} בעמידה בכללי הבטיחות, והתוצאות מתועדות לכל צוער`);
  for (const e of ofKind(f.all, 'navigation').slice(0, 1)) out.push(`כל הצוערים השלימו את ${e.title}, עם ניתוח טעויות ומשוב אישי`);
  for (const e of ofKind(f.all, 'ceremony').slice(0, 1)) out.push(`${e.title} התקיים במועד, אחרי חזרה גנרלית, בהשתתפות מלאה`);
  if (f.all.some((e) => e.kind === 'evaluation')) out.push('כל צוער קיבל משוב אישי ויעד לשיפור, מתועד בתיק הצוער');
  const learning = ofKind(f.all, 'learning');
  if (learning.length) out.push(`הצוערים יודעים להסביר וליישם את ${joinHe(unique(learning.map((e) => subject(e.title))).slice(0, 2))} - נבדק בתרגול או בבוחן קצר`);
  if (f.week.totalTasks) out.push(`כל משימות ההכנה לשבוע הושלמו לפני תחילתו (${f.week.doneTasks}/${f.week.totalTasks} כרגע)`);
  // in the staff's preparation weeks: every lesson kept for the next cycle, not this week's alone
  if (f.lessons.length) out.push(`כל ${f.lessons.length === 1 ? 'הלקח' : `${f.lessons.length} הלקחים`} ${f.week.staffPrep ? 'שנשמרו למחזור הבא' : 'מהמחזור הקודם לשבוע הזה'} ${f.lessons.length === 1 ? 'קיבל החלטה ויושם' : 'קיבלו החלטה ויושמו'}`);
  out.push('תחקיר שבועי מסוכם, עם לקחים, אחראים ומועדים');
  return unique(out).slice(0, 7);
}

function draftEmphases(f: Facts): string[] {
  const out: string[] = [];
  const effort = ofKind(f.all, 'field', 'range', 'navigation');
  if (effort.length) out.push(`בטיחות: תדריך ואישורים לפני ${titles(effort, 3)}; רפואה ופינוי זמינים לאורך כל הפעילות`);
  const night = f.key.filter((e) => e.night);
  if (night.length) out.push(`בטיחות: פעילות לילה (${titles(night)}) - עייפות, תאורה ונהיגה אחרי לילה ער`);
  const month = Number(f.week.startDate.slice(5, 7));
  const outdoors = f.all.some((e) => ['field', 'range', 'navigation', 'physical'].includes(e.kind));
  if (outdoors && month >= 5 && month <= 9) out.push('בטיחות: עונת חום - שתייה מבוקרת, צל והפסקות, והעברת מאמצים לשעות הקרירות לפי הצורך');
  if (outdoors && (month >= 11 || month <= 2)) out.push('לוגיסטיקה: חורף - ביגוד חם וציוד גשם, וחלופה מוכנה לכל פעילות בשטח');
  // a long night and an early morning after it
  for (const n of night) {
    const next = f.all.find((e) => e.date === addDays(n.endDate, 1) && e.startTime && e.startTime < '08:00');
    if (next) {
      out.push(`הדרכה: רצף מאמץ - ${n.title} ואחריו ${next.title} בבוקר; לתכנן זמן מנוחה ביניהם`);
      break;
    }
  }
  for (const l of f.lessons.slice(0, 2)) out.push(`לקח מהמחזור הקודם: ${l.body}`);
  // the bridge to the weeks ahead: what has to start now
  const big = f.ahead.slice(1).flatMap((w) => w.events.filter((e) => e.weight >= 5).map((e) => ({ e, w })));
  for (const { e, w } of big.slice(0, 2)) out.push(`לו"ז: להתחיל כבר השבוע את ההכנות ל${e.title} (${w.name}, ${shortDate(e.date)})`);
  if (f.phase === 'opening') out.push('צוערים: קליטה ותיאום ציפיות - נהלים, סדר יום ובניית אמון בין הצוערים לסגל');
  if (f.phase === 'closing') out.push('צוערים: סגירת מעגלים - משובים אישיים, החלטות ועדות והכנה לסיום');
  if (f.phase === 'middle' && f.index === Math.ceil(f.total / 2)) out.push('צוערים: אמצע הקורס - שמירה על המוטיבציה ורענון היעדים מול הצוערים');
  if (f.cadets.twoNotes) out.push(`משמעת: ${cadetsCount(f.cadets.twoNotes)} עם 2 הערות משמעת - שיחת הבהרה לפני שהערה נוספת מעבירה לוועדה`);
  return unique(out).slice(0, 8);
}

function draftRequests(f: Facts): string[] {
  const out: string[] = [];
  const approve = ofKind(f.key, 'field', 'range', 'navigation');
  if (approve.length) out.push(`אישור תוכניות האימון: ${titles(approve, 3)}`);
  const ceremony = f.ahead.flatMap((w) => w.events).find((e) => e.kind === 'ceremony');
  if (ceremony) out.push(`הזמנה ל${ceremony.title} (${whenLabel(ceremony)}) - נשמח לנוכחותך`);
  const gap = f.risks.find((r) => r.text.includes('בהיעדרות'));
  if (gap) out.push(`סיוע בתגבור סגל: ${gap.text}`);
  if (f.cadets.committees) out.push(`עדכון על ${cadetsCount(f.cadets.committees)} בוועדת הערכה ושיתוף בהחלטה`);
  if (f.cadets.risk) out.push(`שיתוף: ${cadetsCount(f.cadets.risk)} בסיכון והמענה שניתן`);
  return unique(out).slice(0, 6);
}

function findRisks(week: Week, all: PlanEvent[], absences: Absence[], lessons: BankLesson[], cadets: PlanDocument['cadets'], today: string): PlanRisk[] {
  const out: PlanRisk[] = [];
  const key = all.filter(isKey);
  if (!key.length && week.endDate >= today) out.push({ level: 'medium', text: 'אין עדיין אירועי מפתח בלו"ז השבוע', answer: 'להשלים את הלו"ז לפני הצגת התוכנית' });
  for (const e of key) {
    if (e.prep && e.prep.total && e.prep.done < e.prep.total && e.endDate >= today) {
      out.push({ level: e.prep.done / e.prep.total < 0.5 ? 'high' : 'medium', text: `מוכנות ${e.title}: ${e.prep.done}/${e.prep.total} משימות הכנה`, answer: `לסגור את משימות ההכנה עד ${shortDate(addDays(e.date, -1))}` });
    }
    if (e.source === 'course' && !e.ownerName) out.push({ level: 'medium', text: `ל${e.title} אין אחראי`, answer: 'למנות אחראי ולעדכן בלו"ז' });
  }
  for (const a of absences) {
    const owned = key.find((e) => e.ownerName === a.userName && e.date <= a.endDate && e.endDate >= a.startDate);
    if (owned) {
      out.push({ level: 'high', text: `${a.userName}, האחראי על ${owned.title}, בהיעדרות ב-${shortDate(owned.date)}`, answer: 'להעביר את האחריות או להזיז את המועד' });
      continue;
    }
    const during = key.filter((e) => e.weight >= 4 && e.date <= a.endDate && e.endDate >= a.startDate);
    if (during.length) out.push({ level: 'medium', text: `${a.userName} בהיעדרות בזמן ${titles(during)}`, answer: 'לוודא כיסוי סגל לפעילות' });
  }
  if (week.overdueTasks) out.push({ level: week.overdueTasks >= 3 ? 'high' : 'medium', text: `${count(week.overdueTasks, 'משימה אחת', 'משימות')} של השבוע באיחור`, answer: 'לסגור או לדחות בהחלטה מפורשת' });
  const undecided = lessons.filter((l) => !l.review).length;
  if (undecided) out.push({ level: 'medium', text: `${count(undecided, 'לקח אחד', 'לקחים')} ${week.staffPrep ? 'למחזור הבא' : 'מהמחזור הקודם לשבוע הזה'} עוד בלי החלטה`, answer: undecided === 1 ? 'להחליט: משימה, יושם, או לא רלוונטי' : 'להחליט על כל אחד: משימה, יושם, או לא רלוונטי' });
  if (cadets.risk) out.push({ level: 'high', text: `${cadetsCount(cadets.risk)} בסיכון לפי תיקי ההערכה`, answer: 'ליווי צמוד של מפקד הצוות ושיחת מפקד קורס', course: true });
  return out.slice(0, 8);
}

function cadetFacts(): PlanDocument['cadets'] {
  const count = (sql: string) => db().get<{ n: number }>(sql)!.n;
  const standing = new Map(
    db()
      .all<{ standing: string; n: number }>("SELECT f.standing, count(*) AS n FROM evaluation_files f JOIN cadets c ON c.id = f.cadet_id AND c.status = 'active' GROUP BY f.standing")
      .map((r) => [r.standing, r.n]),
  );
  return {
    active: count("SELECT count(*) AS n FROM cadets WHERE status = 'active'"),
    dropped: count("SELECT count(*) AS n FROM cadets WHERE status = 'dropped'"),
    watch: standing.get('watch') ?? 0,
    risk: standing.get('risk') ?? 0,
    committees: count("SELECT count(*) AS n FROM committees m JOIN cadets c ON c.id = m.cadet_id AND c.status = 'active' WHERE m.decision IS NULL"),
    twoNotes: count(
      "SELECT count(*) AS n FROM (SELECT r.cadet_id FROM cadet_records r JOIN cadets c ON c.id = r.cadet_id AND c.status = 'active' WHERE r.kind = 'discipline' AND r.formal = 1 GROUP BY r.cadet_id HAVING count(*) = 2)",
    ),
  };
}

/** where the superior sees the course at its best: a ceremony, then the biggest exercise, by day */
function bestVisit(events: PlanEvent[]): PlanEvent | null {
  const order: PlanEventKind[] = ['ceremony', 'field', 'navigation', 'range', 'exam', 'visit'];
  const candidates = events.filter((e) => order.includes(e.kind) && !(e.startTime && e.startTime >= '22:00'));
  return [...candidates].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || b.weight - a.weight || a.date.localeCompare(b.date))[0] ?? null;
}

// ---------------- the document ----------------

interface DocRow {
  week_id: number;
  bluf: string | null;
  goals: string | null;
  achievements: string | null;
  emphases: string | null;
  requests: string | null;
  status: PlanStatus;
  approved_by: string;
  approved_on: string | null;
  approval_notes: string;
  signoff: string | null;
  risks_mine: string | null;
  visit_mine: string | null;
  approved_events: string | null;
  updated_at: string;
  updated_by_name: string | null;
}

const docRow = (weekId: number) =>
  db().get<DocRow>('SELECT d.*, u.display_name AS updated_by_name FROM plan_docs d LEFT JOIN users u ON u.id = d.updated_by WHERE d.week_id = ?', weekId);

const parseList = (s: string | null): string[] | null => {
  if (s === null) return null;
  try {
    const v = JSON.parse(s) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null;
  } catch {
    return null;
  }
};

interface Approved {
  key: string;
  title: string;
  date: string;
  startTime: string | null;
}

/** the key activities at approval against now: added, moved, dropped */
export function changesSince(kept: Approved[], now: PlanEvent[]): string[] {
  // approved before the shorthand: "אימון גופני" then is the same activity as א"ג now, not one dropped and one added
  const approved = kept.map((e) => ({ ...e, key: shorthand(e.key), title: shorthand(e.title) }));
  const label = (e: { date: string; startTime: string | null }) => `${weekdayName(e.date)} ${shortDate(e.date)}${e.startTime ? ` ${e.startTime}` : ''}`;
  const nowKeys = new Set(now.map((e) => e.key));
  const wasKeys = new Set(approved.map((e) => e.key));
  const added = now.filter((e) => !wasKeys.has(e.key));
  const out: string[] = [];
  for (const was of approved.filter((e) => !nowKeys.has(e.key))) {
    const moved = added.findIndex((e) => e.title === was.title);
    if (moved >= 0) {
      out.push(`הוזז: ${was.title} - מ${label(was)} ל${label(added[moved])}`);
      added.splice(moved, 1);
    } else out.push(`ירד מהתוכנית: ${was.title} (${label(was)})`);
  }
  for (const e of added) out.push(`נוסף: ${e.title} (${label(e)})`);
  return out;
}

/** a week and the three after it */
const horizonWeeks = (week: Week, weeks: Week[]): Week[] => [week, ...weeks.filter((w) => w.startDate > week.startDate).slice(0, 3)];

const today = () => localDateKey(clock.now(), tz());

export async function planDocument(weekId: number): Promise<PlanDocument> {
  return planOf(getCourseWeek(weekId), listCourseWeeks());
}

/** a week's document: the schedule of the week and the three after it, read for it */
async function planOf(week: Week, weeks: Week[]): Promise<PlanDocument> {
  const span = horizonWeeks(week, weeks);
  return composePlan(week, weeks, await eventsBetween(week.startDate, span[span.length - 1].endDate));
}

/** a week's document from the activities of its four weeks */
function composePlan(week: Week, weeks: Week[], events: PlanEvent[]): PlanDocument {
  const index = weeks.findIndex((w) => w.id === week.id) + 1;
  const total = weeks.length;
  const span = horizonWeeks(week, weeks);

  const ahead: PlanHorizonWeek[] = span.map((w) => {
    const mine = events.filter((e) => inWeek(e, w));
    const key = mine.filter(isKey);
    return { weekId: w.id, number: w.number, name: w.name, topic: w.topic, startDate: w.startDate, endDate: w.endDate, events: key.slice(0, 8), more: mine.length - Math.min(key.length, 8) };
  });
  const all = events.filter((e) => inWeek(e, week));
  const key = all.filter(isKey);
  const absences = listAbsences({ from: week.startDate, to: week.endDate });
  const lessons = lessonBank({ weekId: week.id });
  const weekMarks = marksOf(`w:${week.id}`);
  const cadets = cadetFacts();
  const now = today();
  const endDate = getSettings().endDate;
  const daysLeft = endDate && isDateKey(endDate) ? Math.max(0, diffDays(endDate, now)) : null;
  const phase: PlanDocument['position']['phase'] = index <= Math.max(1, Math.round(total * 0.15)) ? 'opening' : index > total - Math.max(1, Math.round(total * 0.15)) ? 'closing' : 'middle';
  const risks = findRisks(week, all, absences, lessons, cadets, now);
  const visit = bestVisit([...ahead[0].events, ...(ahead[1]?.events ?? [])]);
  const facts: Facts = { week, index, total, phase, all, key, ahead, absences, lessons, cadets, risks, visit };

  const row = docRow(week.id);
  const auto: Record<PlanSectionKey, string[]> = { goals: draftGoals(facts), achievements: draftAchievements(facts), emphases: draftEmphases(facts), requests: draftRequests(facts) };
  const sections = Object.fromEntries(
    SECTIONS.map((k): [PlanSectionKey, PlanSection] => {
      const mine = parseList(row?.[k] ?? null);
      return [k, { items: mine ?? auto[k], auto: auto[k], edited: mine !== null }];
    }),
  ) as Record<PlanSectionKey, PlanSection>;

  const next = ahead
    .slice(1)
    .flatMap((w) => w.events)
    .filter((e) => e.weight >= 5)[0];
  const highs = risks.filter((r) => r.level === 'high').length;
  const autoBluf = [
    `${week.name} - שבוע ${index} מתוך ${total} בקורס.`,
    key.length ? `במוקד: ${titles(byWeight(key), 3)}.` : 'עדיין אין אירועי מפתח בלו"ז.',
    week.totalTasks ? `מוכנות ${week.readiness}% (${week.doneTasks}/${week.totalTasks} משימות הכנה).` : '',
    highs ? `${highs === 1 ? 'נקודה אחת דורשת' : `${highs} נקודות דורשות`} מענה.` : '',
    next ? `בהמשך: ${next.title} (${shortDate(next.date)}).` : '',
  ]
    .filter(Boolean)
    .join(' ');

  const approved = row?.status === 'approved' ? (JSON.parse(row.approved_events ?? '[]') as Approved[]) : null;
  return {
    week,
    position: { index, total, daysLeft, phase },
    bluf: { text: row?.bluf ?? autoBluf, auto: autoBluf, edited: row?.bluf != null },
    horizon: ahead,
    sections,
    risks: readRisks(row?.risks_mine) ?? risks,
    risksEdited: readRisks(row?.risks_mine) !== null,
    visit,
    visitNote: row?.visit_mine ?? null,
    cadets,
    absences,
    lessons: lessons.map((l) => ({ ...l, mark: weekMarks.get(searchKey(l.body)) ?? null })),
    status: row?.status ?? 'draft',
    approval: row?.status === 'approved' && row.approved_on ? { by: row.approved_by, on: row.approved_on, notes: row.approval_notes } : null,
    signoff: readSignoff(row?.signoff),
    changes: approved ? changesSince(approved, key) : [],
    updatedAt: row?.updated_at ?? null,
    updatedByName: row?.updated_by_name ?? null,
  };
}

/**
 * The weekly's first part (שבועי): the week's main blocks and its goals - as the week's plan has them: the
 * commander's wording of the goals, or the draft from the week's own goals and activities. Only the week's own
 * days are read (not the three after it, as the plan does).
 */
export async function weekBrief(weekId: number): Promise<WeeklyBrief> {
  const week = getCourseWeek(weekId);
  const all = (await eventsBetween(week.startDate, week.endDate)).filter((e) => inWeek(e, week));
  const mine = parseList(docRow(week.id)?.goals ?? null);
  return {
    topic: week.topic,
    goals: mine ?? draftGoals({ week, all }),
    goalsEdited: mine !== null,
    key: all.filter(isKey).sort((a, b) => a.date.localeCompare(b.date) || (a.startTime ?? '').localeCompare(b.startTime ?? '')),
  };
}

/** the week now: the one today falls in, else the next to come, else the last */
const currentWeek = (weeks: Week[], now: string): Week | undefined =>
  weeks.find((w) => w.startDate <= now && w.endDate >= now) ?? weeks.find((w) => w.startDate > now) ?? weeks[weeks.length - 1];

export async function plansOverview(): Promise<PlansOverview> {
  const weeks = listCourseWeeks();
  const rows = new Map(db().all<DocRow>('SELECT d.*, NULL AS updated_by_name FROM plan_docs d').map((r) => [r.week_id, r]));
  const now = today();
  const current = currentWeek(weeks, now);
  const out: PlanListItem[] = [];
  for (const week of weeks) {
    const row = rows.get(week.id);
    let isChanged = false;
    if (row?.status === 'approved') {
      const key = (await eventsBetween(week.startDate, week.endDate)).filter((e) => inWeek(e, week) && isKey(e));
      isChanged = changesSince(JSON.parse(row.approved_events ?? '[]') as Approved[], key).length > 0;
    }
    out.push({
      week,
      status: row?.status ?? 'draft',
      approval: row?.status === 'approved' && row.approved_on ? { by: row.approved_by, on: row.approved_on } : null,
      changed: isChanged,
      edited: !!row && (row.bluf !== null || SECTIONS.some((k) => row[k] !== null)),
    });
  }
  return { weeks: out, currentWeekId: current?.id ?? null, tracks: await trackPlansOverview() };
}

// ---------------- the commander's wording and the approval ----------------

const lines = z.array(z.string().trim().min(1).max(500)).max(15).nullable().optional();

// ---------------- the sign-off, written before the approval ----------------
// The lines at the end of a document - who approves (rank, name and role), the date, their notes - written in
// before it is presented or printed; the signature itself stays for the pen. Recording the approval takes them up.

const signoffSchema = z
  .object({
    by: z.string().trim().max(120).default(''),
    on: z
      .string()
      .trim()
      .refine((v) => v === '' || isDateKey(v), 'תאריך לא תקין')
      .default(''),
    notes: z.string().trim().max(3000).default(''),
  })
  .nullable()
  .optional();

// ---------------- the risks as the writer has them, and what was done with each lesson ----------------

/** the risks and their answers, written in (null: back to the automatic draft; none: no risks) */
const risksSchema = z
  .array(
    z.object({
      level: z.enum(['high', 'medium']),
      text: z.string().trim().min(1, 'חסרה נקודה').max(300),
      answer: z.string().trim().max(500).default(''),
    }),
  )
  .max(20)
  .nullable()
  .optional();

const risksValue = (v: z.infer<typeof risksSchema>): string | null => (v === null || v === undefined ? null : JSON.stringify(v));

function readRisks(raw: string | null | undefined): PlanRisk[] | null {
  if (raw === null || raw === undefined) return null;
  try {
    const v = JSON.parse(raw) as PlanRisk[];
    return Array.isArray(v) ? v.filter((r) => r && typeof r.text === 'string').map((r) => ({ level: r.level === 'high' ? 'high' : 'medium', text: r.text, answer: typeof r.answer === 'string' ? r.answer : '' })) : null;
  } catch {
    return null;
  }
}

/** what was done with the lessons of a week ("w:3") or a track ("t:2"), by the lesson's words */
function marksOf(scope: string): Map<string, PlanLessonMark> {
  return new Map(db().all<{ lesson_key: string; status: PlanLessonMark['status']; note: string }>('SELECT lesson_key, status, note FROM plan_lesson_marks WHERE scope = ?', scope).map((m) => [m.lesson_key, { status: m.status, note: m.note }]));
}

const markSchema = z.object({
  body: z.string().trim().min(1).max(2000),
  status: z.enum(['done', 'not_done', 'other']).nullable(),
  note: z.string().trim().max(500).default(''),
});

/** a lesson of a week's or a track's plan: done, not done, or otherwise (none: not said) - the same in every plan it is in */
function setMark(actor: UserRow, scope: string, raw: unknown): void {
  const p = markSchema.parse(raw);
  const key = searchKey(p.body);
  if (!p.status) db().run('DELETE FROM plan_lesson_marks WHERE scope = ? AND lesson_key = ?', scope, key);
  else
    db().run(
      `INSERT INTO plan_lesson_marks(scope, lesson_key, status, note, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(scope, lesson_key) DO UPDATE SET status = excluded.status, note = excluded.note, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
      scope,
      key,
      p.status,
      p.note,
      actor.id,
      nowIso(),
    );
  changed('plans');
}

export function markWeekLesson(actor: UserRow, weekId: number, raw: unknown): void {
  getCourseWeek(weekId);
  setMark(actor, `w:${weekId}`, raw);
}

export function markTrackLesson(actor: UserRow, trackId: number, raw: unknown): void {
  getTrack(trackId);
  setMark(actor, `t:${trackId}`, raw);
}

/** as kept: nothing written is none */
const signoffValue = (v: z.infer<typeof signoffSchema>): string | null => (v && (v.by || v.on || v.notes) ? JSON.stringify(v) : null);

function readSignoff(raw: string | null | undefined): PlanSignoff | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<PlanSignoff>;
    const out = { by: typeof v.by === 'string' ? v.by : '', on: typeof v.on === 'string' && isDateKey(v.on) ? v.on : '', notes: typeof v.notes === 'string' ? v.notes : '' };
    return out.by || out.on || out.notes ? out : null;
  } catch {
    return null;
  }
}
const saveSchema = z.object({
  bluf: z.string().trim().min(1).max(1000).nullable().optional(),
  goals: lines,
  achievements: lines,
  emphases: lines,
  requests: lines,
  status: z.enum(['draft', 'ready']).optional(),
  signoff: signoffSchema,
  risks: risksSchema,
  // the good time to visit, in the writer's words (null: back to the one worked out from the schedule)
  visit: z.string().trim().min(1).max(400).nullable().optional(),
});

function ensureRow(weekId: number, actor: UserRow): void {
  db().run('INSERT INTO plan_docs(week_id, updated_at, updated_by) VALUES (?, ?, ?) ON CONFLICT(week_id) DO NOTHING', weekId, nowIso(), actor.id);
}

/** rewrites parts of the document (null: back to the automatic draft), or marks it ready / a draft again */
export function savePlan(actor: UserRow, weekId: number, raw: unknown): void {
  getCourseWeek(weekId);
  const p = saveSchema.parse(raw);
  // taking an approval back is the commander's, as giving it is
  if (p.status && !isCommander(actor) && db().get<{ status: string }>('SELECT status FROM plan_docs WHERE week_id = ?', weekId)?.status === 'approved') {
    throw forbidden('ביטול אישור הוא של מפקד הקורס');
  }
  db().tx(() => {
    ensureRow(weekId, actor);
    if (p.bluf !== undefined) db().run('UPDATE plan_docs SET bluf = ? WHERE week_id = ?', p.bluf, weekId);
    if (p.signoff !== undefined) db().run('UPDATE plan_docs SET signoff = ? WHERE week_id = ?', signoffValue(p.signoff), weekId);
    if (p.risks !== undefined) db().run('UPDATE plan_docs SET risks_mine = ? WHERE week_id = ?', risksValue(p.risks), weekId);
    if (p.visit !== undefined) db().run('UPDATE plan_docs SET visit_mine = ? WHERE week_id = ?', p.visit, weekId);
    for (const k of SECTIONS) {
      const v = p[k];
      if (v === undefined) continue;
      // the same column names as the section keys, fixed above
      db().run(`UPDATE plan_docs SET ${k} = ? WHERE week_id = ?`, v === null || !v.length ? null : JSON.stringify(v), weekId);
    }
    // back to a draft or ready: the approval no longer stands
    if (p.status) db().run("UPDATE plan_docs SET status = ?, approved_by = '', approved_on = NULL, approval_notes = '', approved_events = NULL WHERE week_id = ?", p.status, weekId);
    db().run('UPDATE plan_docs SET updated_at = ?, updated_by = ? WHERE week_id = ?', nowIso(), actor.id, weekId);
  });
  changed('plans');
}

const approveSchema = z.object({
  by: z.string().trim().min(2, 'מי אישר?').max(120),
  on: z.string().refine(isDateKey, 'תאריך לא תקין'),
  notes: z.string().trim().max(3000).default(''),
});

/** the superior approved the plan: who, when, what they said - and what the week held then */
export async function approvePlan(actor: UserRow, weekId: number, raw: unknown): Promise<void> {
  const week = getCourseWeek(weekId);
  const p = approveSchema.parse(raw);
  if (p.on > addDays(today(), 1)) throw badRequest('תאריך האישור עוד לא הגיע');
  const key = (await eventsBetween(week.startDate, week.endDate)).filter((e) => inWeek(e, week) && isKey(e));
  const approved: Approved[] = key.map((e) => ({ key: e.key, title: e.title, date: e.date, startTime: e.startTime }));
  db().tx(() => {
    ensureRow(weekId, actor);
    db().run(
      "UPDATE plan_docs SET status = 'approved', approved_by = ?, approved_on = ?, approval_notes = ?, approved_events = ?, updated_at = ?, updated_by = ? WHERE week_id = ?",
      p.by,
      p.on,
      p.notes,
      JSON.stringify(approved),
      nowIso(),
      actor.id,
      weekId,
    );
    // the plans were gone over with the company commander
    markPlansReviewed('week', weekId, actor.id);
  });
  changed('plans', 'weeks');
}

// ---------------- a training track's plan (אישור תוכנית לציר) ----------------
// As a week's document, for a track that runs through the course (מופע עצים, א"ג...): its activities are
// the schedule's that carry its name, its preparation is its tasks across the weeks, its lessons are its own
// debriefs' and the previous cycle's in the same track. The commander rewrites any part and records the approval;
// when its activities change after that, the document says what changed.

interface TrackDocRow extends Omit<DocRow, 'week_id'> {
  track_id: number;
}

const trackDocRow = (trackId: number) =>
  db().get<TrackDocRow>('SELECT d.*, u.display_name AS updated_by_name FROM track_plan_docs d LEFT JOIN users u ON u.id = d.updated_by WHERE d.track_id = ?', trackId);

/** the days the course runs: its dates, else its weeks, else four months around today */
function courseSpan(): { from: string; to: string } {
  const s = getSettings();
  const weeks = listCourseWeeks();
  const now = today();
  const from = (isDateKey(s.startDate) ? s.startDate : weeks[0]?.startDate) ?? addDays(now, -60);
  const to = (isDateKey(s.endDate) ? s.endDate : weeks[weeks.length - 1]?.endDate) ?? addDays(now, 120);
  return from <= to ? { from, to } : { from: to, to: from };
}

/** a track's activities: those of the schedule whose title says its name or one of its words (כש"ג, ריצה...) */
const ofTrack = (events: PlanEvent[], track: Pick<Track, 'name' | 'keywords'>) => {
  const tests = [track.name, ...track.keywords].map(titleSays);
  return events.filter((e) => tests.some((t) => t(e.title)));
};

/** "א"ג" - or "א"ג, כש"ג, ריצה": what a track's activities are found by */
const wordsOf = (track: Pick<Track, 'name' | 'keywords'>) => [track.name, ...track.keywords].map((w) => `"${w}"`).join(', ');

interface TrackFacts {
  track: Track;
  events: PlanEvent[];
  lessons: TrackPlanLesson[];
  cadets: PlanDocument['cadets'];
  risks: PlanRisk[];
  now: string;
}

function draftTrackGoals(f: TrackFacts): string[] {
  const out = goalsFromText(f.track.goals)
    .map((g) => g.goal)
    .slice(0, 4);
  if (!out.length) out.push(`להקנות ולתרגל את ${f.track.name} לאורך הקורס`);
  const exam = ofKind(f.events, 'exam');
  const effort = ofKind(f.events, 'field', 'navigation', 'range', 'physical');
  if (effort.length) out.push(`לבנות את יכולת הצוערים בהדרגה, מהבסיס ועד ${titles(effort.slice(-1))}`);
  if (exam.length) out.push(`לבחון את רמת השליטה ולזהות מוקדם את מי שצריך חיזוק - ${titles(exam)}`);
  return unique(out).slice(0, 6);
}

function draftTrackAchievements(f: TrackFacts): string[] {
  const out: string[] = [];
  for (const e of ofKind(f.events, 'exam').slice(0, 2)) out.push(`כל הצוערים נבחנו ב${e.title}; למי שלא עמד ביעד - תוכנית חיזוק ומועד נוסף`);
  for (const e of ofKind(f.events, 'field', 'navigation', 'range').slice(0, 2)) out.push(`${e.title} בוצע במלואו לפי התוכנית, ללא אירועי בטיחות, עם תחקיר ולקחים`);
  if (f.track.totalTasks) out.push(`כל משימות ההכנה של הציר הושלמו במועדן (${f.track.doneTasks}/${f.track.totalTasks} כרגע)`);
  const prev = f.lessons.filter((l) => l.from === 'מהמחזור הקודם').length;
  if (prev) out.push(`${prev === 1 ? 'הלקח מהמחזור הקודם בציר קיבל החלטה ויושם' : `${prev} הלקחים מהמחזור הקודם בציר קיבלו החלטה ויושמו`}`);
  out.push('תחקיר ציר מסוכם, עם לקחים, אחראים ומועדים');
  return unique(out).slice(0, 7);
}

function draftTrackEmphases(f: TrackFacts): string[] {
  const out: string[] = [];
  const effort = ofKind(f.events, 'field', 'range', 'navigation', 'physical');
  if (effort.length) out.push(`בטיחות: תדריך ואישורים לפני כל פעילות בציר; רפואה ופינוי זמינים לאורך הפעילות`);
  const night = f.events.filter((e) => e.night);
  if (night.length) out.push(`בטיחות: פעילות לילה (${titles(night)}) - עייפות, תאורה ונהיגה אחרי לילה ער`);
  const months = new Set(f.events.map((e) => Number(e.date.slice(5, 7))));
  if ([...months].some((m) => m >= 5 && m <= 9) && effort.length) out.push('בטיחות: עונת חום - שתייה מבוקרת, צל והפסקות, והעברת מאמצים לשעות הקרירות לפי הצורך');
  if ([...months].some((m) => m >= 11 || m <= 2) && effort.length) out.push('לוגיסטיקה: חורף - ביגוד חם וציוד גשם, וחלופה מוכנה לכל פעילות בשטח');
  for (const l of f.lessons.filter((x) => x.from === 'מהמחזור הקודם').slice(0, 3)) out.push(`לקח מהמחזור הקודם: ${l.body}`);
  const next = f.events.find((e) => e.endDate >= f.now);
  if (next) out.push(`לו"ז: הפעילות הקרובה בציר - ${next.title} (${shortDate(next.date)}); להשלים את ההכנות לפניה`);
  return unique(out).slice(0, 8);
}

function draftTrackRequests(f: TrackFacts): string[] {
  const out: string[] = [`אישור תוכנית הציר: ${f.track.name}`];
  const approve = ofKind(f.events, 'field', 'range', 'navigation');
  if (approve.length) out.push(`אישור תוכניות האימון: ${titles(approve, 3)}`);
  const ceremony = f.events.find((e) => e.kind === 'ceremony' && e.date >= f.now);
  if (ceremony) out.push(`הזמנה ל${ceremony.title} (${whenLabel(ceremony)}) - נשמח לנוכחותך`);
  if (!f.track.leadId) out.push('מינוי אחראי לציר');
  return unique(out).slice(0, 6);
}

function trackRisks(track: Track, events: PlanEvent[], lessons: TrackPlanLesson[], now: string): PlanRisk[] {
  const out: PlanRisk[] = [];
  const ahead = events.filter((e) => e.endDate >= now);
  if (!track.leadId) out.push({ level: 'high', text: 'לציר אין אחראי', answer: 'למנות אחראי לציר' });
  if (!events.length) out.push({ level: 'medium', text: `אין עדיין פעילויות בלו"ז ששמן כולל ${track.keywords.length ? `אחת מהמילים ${wordsOf(track)}` : wordsOf(track)}`, answer: 'להשלים את פעילויות הציר בלו"ז לפני הצגת התוכנית, או להוסיף לציר את המילים שהלו"ז קורא לו בהן' });
  for (const e of ahead) {
    if (e.prep && e.prep.total && e.prep.done < e.prep.total) {
      out.push({ level: e.prep.done / e.prep.total < 0.5 ? 'high' : 'medium', text: `מוכנות ${e.title}: ${e.prep.done}/${e.prep.total} משימות הכנה`, answer: `לסגור את משימות ההכנה עד ${shortDate(addDays(e.date, -1))}` });
    }
    if (e.source === 'course' && !e.ownerName) out.push({ level: 'medium', text: `ל${e.title} (${shortDate(e.date)}) אין אחראי`, answer: 'למנות אחראי ולעדכן בלו"ז' });
  }
  if (track.leadName) {
    const absences = ahead.length ? listAbsences({ from: ahead[0].date, to: ahead[ahead.length - 1].endDate }) : [];
    for (const a of absences.filter((x) => x.userId === track.leadId)) {
      const during = ahead.filter((e) => e.date <= a.endDate && e.endDate >= a.startDate);
      if (during.length) out.push({ level: 'high', text: `${track.leadName}, אחראי הציר, בהיעדרות בזמן ${titles(during)}`, answer: 'להעביר את האחריות או להזיז את המועד' });
    }
  }
  if (track.overdueTasks) out.push({ level: track.overdueTasks >= 3 ? 'high' : 'medium', text: `${count(track.overdueTasks, 'משימה אחת', 'משימות')} של הציר באיחור`, answer: 'לסגור או לדחות בהחלטה מפורשת' });
  const open = lessons.filter((l) => l.note === 'ממתין לביצוע').length;
  if (open) out.push({ level: 'medium', text: `${count(open, 'לקח אחד', 'לקחים')} של הציר עוד לא בוצעו`, answer: 'לסגור את המשימות שנפתחו מהלקחים' });
  return out.slice(0, 8);
}

/** what the track's plan brings of its lessons: the previous cycle's first, then this course's debriefs' */
async function trackLessons(actor: UserRow, trackId: number): Promise<TrackPlanLesson[]> {
  const detail = await trackWithPrevious(actor, trackId);
  const prev = (detail.previous?.lessons ?? []).map((l): TrackPlanLesson => ({ body: l.body, from: 'מהמחזור הקודם', note: '', mark: null }));
  const here = detail.lessons.map((l): TrackPlanLesson => ({
    mark: null,
    body: l.body,
    from: l.debriefTitle,
    note: l.horizon === 'next' ? 'למחזור הבא' : l.taskStatus === 'done' ? 'בוצע' : l.taskId ? 'ממתין לביצוע' : '',
  }));
  return [...prev, ...here].slice(0, 30);
}

/** the track's document */
export async function trackPlanDocument(actor: UserRow, trackId: number): Promise<TrackPlanDocument> {
  const track = getTrack(trackId);
  const span = courseSpan();
  const events = ofTrack(await eventsBetween(span.from, span.to, true, true), track);
  const lessons = await trackLessons(actor, trackId);
  const trackMarks = marksOf(`t:${trackId}`);
  const now = today();
  const cadets = cadetFacts();
  const risks = trackRisks(track, events, lessons, now);
  const facts: TrackFacts = { track, events, lessons, cadets, risks, now };
  const row = trackDocRow(trackId);
  const auto: Record<PlanSectionKey, string[]> = { goals: draftTrackGoals(facts), achievements: draftTrackAchievements(facts), emphases: draftTrackEmphases(facts), requests: draftTrackRequests(facts) };
  const sections = Object.fromEntries(
    SECTIONS.map((k): [PlanSectionKey, PlanSection] => {
      const mine = parseList(row?.[k] ?? null);
      return [k, { items: mine ?? auto[k], auto: auto[k], edited: mine !== null }];
    }),
  ) as Record<PlanSectionKey, PlanSection>;
  const next = events.find((e) => e.endDate >= now);
  const highs = risks.filter((r) => r.level === 'high').length;
  const autoBluf = [
    `ציר ${track.name}${track.leadName ? ` - באחריות ${track.leadName}` : ''}.`,
    events.length ? `${count(events.length, 'פעילות אחת', 'פעילויות')} בלו"ז${next ? `; הקרובה: ${next.title} (${shortDate(next.date)})` : ''}.` : 'עדיין אין פעילויות של הציר בלו"ז.',
    track.totalTasks ? `מוכנות ${track.readiness}% (${track.doneTasks}/${track.totalTasks} משימות).` : '',
    highs ? `${highs === 1 ? 'נקודה אחת דורשת' : `${highs} נקודות דורשות`} מענה.` : '',
  ]
    .filter(Boolean)
    .join(' ');
  const approved = row?.status === 'approved' ? (JSON.parse(row.approved_events ?? '[]') as Approved[]) : null;
  return {
    track,
    byWeek: trackDetail(actor, trackId).byWeek,
    bluf: { text: row?.bluf ?? autoBluf, auto: autoBluf, edited: row?.bluf != null },
    events,
    sections,
    risks: readRisks(row?.risks_mine) ?? risks,
    risksEdited: readRisks(row?.risks_mine) !== null,
    cadets,
    lessons: lessons.map((l) => ({ ...l, mark: trackMarks.get(searchKey(l.body)) ?? null })),
    status: row?.status ?? 'draft',
    approval: row?.status === 'approved' && row.approved_on ? { by: row.approved_by, on: row.approved_on, notes: row.approval_notes } : null,
    signoff: readSignoff(row?.signoff),
    changes: approved ? changesSince(approved, events) : [],
    updatedAt: row?.updated_at ?? null,
    updatedByName: row?.updated_by_name ?? null,
  };
}

/** every track, where its plan stands - for the plans' list */
async function trackPlansOverview(): Promise<TrackPlanListItem[]> {
  const tracks = listTracks();
  if (!tracks.length) return [];
  const rows = new Map(db().all<TrackDocRow>('SELECT d.*, NULL AS updated_by_name FROM track_plan_docs d').map((r) => [r.track_id, r]));
  const span = courseSpan();
  const all = await eventsBetween(span.from, span.to, true, true);
  return tracks.map((track) => {
    const row = rows.get(track.id);
    const events = ofTrack(all, track);
    return {
      track,
      status: row?.status ?? 'draft',
      approval: row?.status === 'approved' && row.approved_on ? { by: row.approved_by, on: row.approved_on } : null,
      changed: row?.status === 'approved' ? changesSince(JSON.parse(row.approved_events ?? '[]') as Approved[], events).length > 0 : false,
      edited: !!row && (row.bluf !== null || SECTIONS.some((k) => row[k] !== null)),
      events: events.length,
    };
  });
}

function ensureTrackRow(trackId: number, actor: UserRow): void {
  db().run('INSERT INTO track_plan_docs(track_id, updated_at, updated_by) VALUES (?, ?, ?) ON CONFLICT(track_id) DO NOTHING', trackId, nowIso(), actor.id);
}

/** rewrites parts of the track's document (null: back to the draft), or marks it ready / a draft again */
export function saveTrackPlan(actor: UserRow, trackId: number, raw: unknown): void {
  getTrack(trackId);
  const p = saveSchema.parse(raw);
  if (p.status && !isCommander(actor) && db().get<{ status: string }>('SELECT status FROM track_plan_docs WHERE track_id = ?', trackId)?.status === 'approved') {
    throw forbidden('ביטול אישור הוא של מפקד הקורס');
  }
  db().tx(() => {
    ensureTrackRow(trackId, actor);
    if (p.bluf !== undefined) db().run('UPDATE track_plan_docs SET bluf = ? WHERE track_id = ?', p.bluf, trackId);
    if (p.signoff !== undefined) db().run('UPDATE track_plan_docs SET signoff = ? WHERE track_id = ?', signoffValue(p.signoff), trackId);
    if (p.risks !== undefined) db().run('UPDATE track_plan_docs SET risks_mine = ? WHERE track_id = ?', risksValue(p.risks), trackId);
    for (const k of SECTIONS) {
      const v = p[k];
      if (v === undefined) continue;
      // the same column names as the section keys, fixed above
      db().run(`UPDATE track_plan_docs SET ${k} = ? WHERE track_id = ?`, v === null || !v.length ? null : JSON.stringify(v), trackId);
    }
    if (p.status) db().run("UPDATE track_plan_docs SET status = ?, approved_by = '', approved_on = NULL, approval_notes = '', approved_events = NULL WHERE track_id = ?", p.status, trackId);
    db().run('UPDATE track_plan_docs SET updated_at = ?, updated_by = ? WHERE track_id = ?', nowIso(), actor.id, trackId);
  });
  changed('plans');
}

/** the superior approved the track's plan: who, when, what they said - and the track's activities then */
export async function approveTrackPlan(actor: UserRow, trackId: number, raw: unknown): Promise<void> {
  const track = getTrack(trackId);
  const p = approveSchema.parse(raw);
  if (p.on > addDays(today(), 1)) throw badRequest('תאריך האישור עוד לא הגיע');
  const span = courseSpan();
  const approved: Approved[] = ofTrack(await eventsBetween(span.from, span.to, true, true), track).map((e) => ({ key: e.key, title: e.title, date: e.date, startTime: e.startTime }));
  db().tx(() => {
    ensureTrackRow(trackId, actor);
    db().run(
      "UPDATE track_plan_docs SET status = 'approved', approved_by = ?, approved_on = ?, approval_notes = ?, approved_events = ?, updated_at = ?, updated_by = ? WHERE track_id = ?",
      p.by,
      p.on,
      p.notes,
      JSON.stringify(approved),
      nowIso(),
      actor.id,
      trackId,
    );
    // the plans were gone over with the company commander
    markPlansReviewed('track', trackId, actor.id);
  });
  changed('plans', 'weeks');
}

// ---------------- the three-week plan (אישור תוכניות תלת שבועי) ----------------
// The week now and the three after it in one document, to present the coming weeks at once: day by
// day, the milestones and how ready they are, each week's goals and where its own plan stands, the
// risks, the staff, the cadets, what is asked of the commander above - and the approval of the whole,
// with what changed since in its key activities. Each week's part comes from that week's own document
// (the commander's wording where there is one); the window keeps only its bottom line and approval.

/** from this weight an activity is a milestone: an exam, a ceremony, a field exercise, a navigation, a range */
const MILESTONE_WEIGHT = 4;

interface WindowRow {
  week_id: number;
  bluf: string | null;
  status: PlanStatus;
  approved_by: string;
  approved_on: string | null;
  approval_notes: string;
  signoff: string | null;
  risks_mine: string | null;
  requests_mine: string | null;
  visit_mine: string | null;
  approved_events: string | null;
  updated_at: string;
  updated_by_name: string | null;
}

/** the window's requests as its writer has them; none - the draft */
function readLines(raw: string | null | undefined): string[] | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null;
  } catch {
    return null;
  }
}

const windowRow = (weekId: number) =>
  db().get<WindowRow>('SELECT p.*, u.display_name AS updated_by_name FROM plan_windows p LEFT JOIN users u ON u.id = p.updated_by WHERE p.week_id = ?', weekId);

const byDate = (list: PlanEvent[]) => [...list].sort((a, b) => a.date.localeCompare(b.date) || (a.startTime ?? '').localeCompare(b.startTime ?? ''));

/** what is asked of the commander above for the four weeks; a week's own wording, where written, first */
function windowRequests(key: PlanEvent[], risks: PlanRisk[], cadets: PlanDocument['cadets'], written: string[]): string[] {
  const out: string[] = [];
  const approve = ofKind(key, 'field', 'range', 'navigation');
  if (approve.length) out.push(`אישור תוכניות האימון: ${joinHe(byDate(approve).slice(0, 4).map((e) => e.title))}`);
  for (const e of byDate(ofKind(key, 'ceremony')).slice(0, 2)) out.push(`הזמנה ל${e.title} (${whenLabel(e)}) - נשמח לנוכחותך`);
  const gap = risks.find((r) => r.text.includes('בהיעדרות'));
  if (gap) out.push(`סיוע בתגבור סגל: ${gap.text}`);
  if (cadets.committees) out.push(`עדכון על ${cadetsCount(cadets.committees)} בוועדת הערכה ושיתוף בהחלטה`);
  if (cadets.risk) out.push(`שיתוף: ${cadetsCount(cadets.risk)} בסיכון והמענה שניתן`);
  return unique([...written, ...out]).slice(0, 8);
}

/** "2 מבחנים, פעילות שטח אחת וטקס אחד" */
function periodLine(key: PlanEvent[]): string {
  const n = (kinds: PlanEventKind[]) => key.filter((e) => kinds.includes(e.kind)).length;
  return joinHe(
    [
      n(['exam']) && count(n(['exam']), 'מבחן אחד', 'מבחנים'),
      n(['field', 'navigation', 'range']) && count(n(['field', 'navigation', 'range']), 'פעילות שטח אחת', 'פעילויות שטח'),
      n(['ceremony']) && count(n(['ceremony']), 'טקס אחד', 'טקסים'),
      key.filter((e) => e.night).length && count(key.filter((e) => e.night).length, 'פעילות לילה אחת', 'פעילויות לילה'),
    ].filter((s): s is string => !!s),
  );
}

export async function threeWeekPlan(startWeekId: number | null): Promise<ThreeWeekPlan> {
  const weeks = listCourseWeeks();
  const now = today();
  const start = startWeekId ? getCourseWeek(startWeekId) : currentWeek(weeks, now);
  if (!start) throw notFound('אין עדיין שבועות בקורס');
  const span = horizonWeeks(start, weeks);
  const last = span[span.length - 1];
  const { events, reads, from: calendarsFrom } = await readBetween(start.startDate, last.endDate);
  // each week as its own document has it - one after the other, so a connected calendar is read once
  // and kept for the rest
  const plans: PlanDocument[] = [];
  for (const w of span) plans.push(await planOf(w, weeks));

  // a week holds its own days and those up to the next one: a weekend between weeks is not left out
  const holder = (e: PlanEvent) => [...span].reverse().find((w) => w.startDate <= e.date) ?? span[0];
  const parts = span.map((w, i) => {
    const plan = plans[i];
    const mine = events.filter((e) => holder(e) === w);
    return { w, plan, key: mine.filter(isKey) };
  });
  const key = parts.flatMap((p) => p.key);
  const cadets = parts[0].plan.cadets;
  // a week's risks with its number; what is the course's (the cadets at risk) said once
  const seen = new Set<string>();
  const risks: ThreeWeekPlan['risks'] = [];
  for (const { w, plan } of parts) {
    for (const r of plan.risks) {
      const id = r.course ? r.text : `${w.id}|${r.text}`;
      if (seen.has(id)) continue;
      seen.add(id);
      risks.push({ ...r, weekNumber: r.course ? null : w.number });
    }
  }
  risks.sort((a, b) => (a.level === b.level ? 0 : a.level === 'high' ? -1 : 1));
  const readiness = span.reduce((s, w) => ({ done: s.done + w.doneTasks, total: s.total + w.totalTasks, overdue: s.overdue + w.overdueTasks }), { done: 0, total: 0, overdue: 0 });
  const written = parts.filter((p) => p.plan.sections.requests.edited).flatMap((p) => p.plan.sections.requests.items);
  const approvedWeeks = parts.filter((p) => p.plan.status === 'approved').length;

  const index = weeks.findIndex((w) => w.id === start.id) + 1;
  const endDate = getSettings().endDate;
  const highs = risks.filter((r) => r.level === 'high').length;
  const period = periodLine(key);
  const autoBluf = [
    `${span.length === 1 ? `שבוע ${index}` : `שבועות ${index}-${index + span.length - 1}`} מתוך ${weeks.length} בקורס: ${joinHe(span.map((w) => w.name))}.`,
    key.length ? `במוקד: ${titles(byWeight(key), 3)}.` : 'עדיין אין אירועי מפתח בלו"ז.',
    period ? `בתקופה: ${period}.` : '',
    readiness.total ? `מוכנות ${Math.round((readiness.done / readiness.total) * 100)}% (${readiness.done}/${readiness.total} משימות הכנה)${readiness.overdue ? `, ${readiness.overdue} באיחור` : ''}.` : '',
    highs ? `${highs === 1 ? 'נקודה אחת דורשת' : `${highs} נקודות דורשות`} מענה.` : '',
    `${approvedWeeks === span.length ? (span.length === 1 ? 'התוכנית השבועית אושרה' : `כל ${span.length} התוכניות השבועיות אושרו`) : `${approvedWeeks} מתוך ${span.length} התוכניות השבועיות אושרו`}.`,
  ]
    .filter(Boolean)
    .join(' ');

  const row = windowRow(start.id);
  const approved = row?.status === 'approved' ? (JSON.parse(row.approved_events ?? '[]') as Approved[]) : null;
  const requestsMine = readLines(row?.requests_mine);
  return {
    startWeekId: start.id,
    current: currentWeek(weeks, now)?.id === start.id,
    position: { first: index, last: index + span.length - 1, total: weeks.length, daysLeft: endDate && isDateKey(endDate) ? Math.max(0, diffDays(endDate, now)) : null },
    bluf: { text: row?.bluf ?? autoBluf, auto: autoBluf, edited: row?.bluf != null },
    weeks: parts.map(({ w, plan, key: mine }) => ({
      week: w,
      plan: { status: plan.status, approval: plan.approval ? { by: plan.approval.by, on: plan.approval.on } : null, changed: plan.changes.length > 0 },
      goals: plan.sections.goals,
      key: mine,
      lessons: { total: plan.lessons.length, open: plan.lessons.filter((l) => !l.review).length, items: plan.lessons.slice(0, 3).map((l) => ({ body: l.body, mark: l.mark })) },
    })),
    // and every main event: a committee (ועדה) weighs less than an exercise, and is a milestone all the same
    milestones: key.filter((e) => e.weight >= MILESTONE_WEIGHT || e.main),
    readiness,
    // the four weeks' own (each as its plan has it), or the window's as its writer has them
    risks: readRisks(row?.risks_mine)?.map((r) => ({ ...r, weekNumber: null })) ?? risks.slice(0, 12),
    risksEdited: readRisks(row?.risks_mine) !== null,
    absences: listAbsences({ from: start.startDate, to: last.endDate }),
    cadets,
    // as the writer has them, or drawn from the weeks' plans and the period
    requests: requestsMine ?? windowRequests(key, risks, cadets, written),
    requestsEdited: requestsMine !== null,
    visit: bestVisit(key),
    visitNote: row?.visit_mine ?? null,
    // where the activities came from: each Google calendar by its name, how many of the main blocks it held
    calendars: reads.map((r) => ({ name: r.name, count: withMarks(readEvents(r.events.map(fromCalendar).filter((e): e is RawEvent => !!e))).filter(isKey).length, error: r.error, loading: r.loading })),
    calendarsFrom,
    status: row?.status ?? 'draft',
    approval: row?.status === 'approved' && row.approved_on ? { by: row.approved_by, on: row.approved_on, notes: row.approval_notes } : null,
    signoff: readSignoff(row?.signoff),
    changes: approved ? changesSince(approved, key) : [],
    updatedAt: row?.updated_at ?? null,
    updatedByName: row?.updated_by_name ?? null,
  };
}

/**
 * The course's main events in the days ahead - what the plans call milestones, exams and committees to exercises and
 * navigations - for the commander's control panel (panel.ts). `loading`: a calendar Google has not sent yet.
 */
export async function milestonesBetween(from: string, to: string): Promise<{ events: PlanEvent[]; loading: boolean }> {
  const { events, reads } = await readBetween(from, to);
  return { events: byDate(events.filter((e) => e.endDate >= from && isKey(e) && (e.weight >= MILESTONE_WEIGHT || e.main))), loading: reads.some((r) => r.loading) };
}

/** where the plan of a week stands, and of the four weeks from it - without reading any calendar */
export function planStatuses(weekId: number | null, windowWeekId: number | null): { plan: PlanStatus | null; window: PlanStatus | null } {
  return { plan: weekId ? (docRow(weekId)?.status ?? 'draft') : null, window: windowWeekId ? (windowRow(windowWeekId)?.status ?? 'draft') : null };
}

const windowSchema = z.object({
  bluf: z.string().trim().min(1).max(1500).nullable().optional(),
  status: z.enum(['draft', 'ready']).optional(),
  signoff: signoffSchema,
  risks: risksSchema,
  requests: lines,
  // the good time to visit, in the writer's words (null: back to the one worked out from the schedule)
  visit: z.string().trim().min(1).max(400).nullable().optional(),
});

function ensureWindow(weekId: number, actor: UserRow): void {
  db().run('INSERT INTO plan_windows(week_id, updated_at, updated_by) VALUES (?, ?, ?) ON CONFLICT(week_id) DO NOTHING', weekId, nowIso(), actor.id);
}

/** the window's bottom line in the commander's words (null: back to the draft), or ready / a draft again */
export function saveThreeWeek(actor: UserRow, weekId: number, raw: unknown): void {
  getCourseWeek(weekId);
  const p = windowSchema.parse(raw);
  if (p.status && !isCommander(actor) && db().get<{ status: string }>('SELECT status FROM plan_windows WHERE week_id = ?', weekId)?.status === 'approved') {
    throw forbidden('ביטול אישור הוא של מפקד הקורס');
  }
  db().tx(() => {
    ensureWindow(weekId, actor);
    if (p.bluf !== undefined) db().run('UPDATE plan_windows SET bluf = ? WHERE week_id = ?', p.bluf, weekId);
    if (p.signoff !== undefined) db().run('UPDATE plan_windows SET signoff = ? WHERE week_id = ?', signoffValue(p.signoff), weekId);
    if (p.risks !== undefined) db().run('UPDATE plan_windows SET risks_mine = ? WHERE week_id = ?', risksValue(p.risks), weekId);
    if (p.visit !== undefined) db().run('UPDATE plan_windows SET visit_mine = ? WHERE week_id = ?', p.visit, weekId);
    // none (or an empty list): back to the draft
    if (p.requests !== undefined) db().run('UPDATE plan_windows SET requests_mine = ? WHERE week_id = ?', p.requests?.length ? JSON.stringify(p.requests) : null, weekId);
    if (p.status) db().run("UPDATE plan_windows SET status = ?, approved_by = '', approved_on = NULL, approval_notes = '', approved_events = NULL WHERE week_id = ?", p.status, weekId);
    db().run('UPDATE plan_windows SET updated_at = ?, updated_by = ? WHERE week_id = ?', nowIso(), actor.id, weekId);
  });
  changed('plans');
}

/** the commander above approved the four weeks: who, when, what they said - and what the weeks held then */
export async function approveThreeWeek(actor: UserRow, weekId: number, raw: unknown): Promise<void> {
  const start = getCourseWeek(weekId);
  const p = approveSchema.parse(raw);
  if (p.on > addDays(today(), 1)) throw badRequest('תאריך האישור עוד לא הגיע');
  const span = horizonWeeks(start, listCourseWeeks());
  const last = span[span.length - 1];
  const key = (await eventsBetween(start.startDate, last.endDate)).filter(isKey);
  const approved: Approved[] = key.map((e) => ({ key: e.key, title: e.title, date: e.date, startTime: e.startTime }));
  db().tx(() => {
    ensureWindow(weekId, actor);
    db().run(
      "UPDATE plan_windows SET status = 'approved', approved_by = ?, approved_on = ?, approval_notes = ?, approved_events = ?, updated_at = ?, updated_by = ? WHERE week_id = ?",
      p.by,
      p.on,
      p.notes,
      JSON.stringify(approved),
      nowIso(),
      actor.id,
      weekId,
    );
  });
  changed('plans');
}
