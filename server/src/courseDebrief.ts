// The course's debrief by subject (shared/courseDebrief.ts): what came up on it through the course, gathered
// from where it was written - the debriefs (their findings and lessons, and the answers of their forms), the
// points raised for the weekly (not the commander's own), and the weekly lessons - each with its day, its week
// and its training track (the debrief's, or the track its words name).

import { COURSE_DEBRIEF_SUBJECTS, LESSON_QUESTIONS, SUBJECT_QUESTIONS, tellsOf, type CourseDebriefDoc, type CourseDebriefEntry, type CourseDebriefSubject } from '../../shared/courseDebrief';
import { DEBRIEF_KIND_LABELS, formFor, proposalRows, type DebriefKind } from '../../shared/debriefForms';
import { localDateKey } from '../../shared/dates';
import { courseWeeksWithin } from '../../shared/sort';
import { badRequest, getSettings, tz } from './core';
import { db } from './db';

interface Week {
  id: number;
  name: string;
  startDate: string;
  endDate: string;
}

/** the words written in an answer: a line, a list's lines, a topic and its proposal, a goal and its why */
function textsOf(v: unknown, type: string): string[] {
  if (typeof v === 'string') return [v];
  if (type === 'proposals') return proposalRows(v).map((p) => [p.topic, p.proposal].filter((x) => x?.trim()).join(' - '));
  if (Array.isArray(v)) return v.flatMap((x) => textsOf(x, ''));
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return ['text', 'body', 'topic', 'proposal', 'why', 'note', 'what'].flatMap((k) => (typeof o[k] === 'string' ? [o[k] as string] : []));
  }
  return [];
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

// a track's word as a whole word ("דת" - not in "נקודת"), with the letters that join it in front
const L = '\u05D0-\u05EA';
const asWord = (w: string) => new RegExp(`(?:^|[^${L}])[ובהלמשכ]{0,2}${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![${L}])`);

export function courseDebrief(raw: unknown): CourseDebriefDoc {
  const subject = COURSE_DEBRIEF_SUBJECTS.find((s) => s === raw) as CourseDebriefSubject | undefined;
  if (!subject) throw badRequest('אין תחקור לנושא הזה');
  const weeks: Week[] = courseWeeksWithin(
    db().all<Week & { id: number }>('SELECT id, name, start_date AS startDate, end_date AS endDate FROM weeks ORDER BY start_date, id'),
    getSettings(),
  );
  const weekOn = (day: string) => weeks.find((w) => w.startDate <= day && day <= w.endDate)?.id ?? null;
  const tracks = db()
    .all<{ id: number; name: string; keywords: string }>('SELECT id, name, keywords FROM tracks')
    .map((t) => ({ ...t, words: [t.name, ...t.keywords.split('\n')].map((w) => w.trim()).filter((w) => w.length >= 2).map(asWord) }));
  const trackName = new Map(tracks.map((t) => [t.id, t.name]));
  // the track its words name, when nothing else says
  const trackOf = (id: number | null, text: string) => id ?? tracks.find((t) => t.words.some((w) => w.test(text)))?.id ?? null;
  const out: CourseDebriefEntry[] = [];
  const add = (e: Omit<CourseDebriefEntry, 'trackName' | 'text'> & { text: string }) => {
    const text = clean(e.text);
    if (!text) return;
    const trackId = trackOf(e.trackId, text);
    out.push({ ...e, text, detail: clean(e.detail), trackId, trackName: trackId ? (trackName.get(trackId) ?? null) : null });
  };

  // the debriefs: their items, and their forms' answers
  const debriefs = db().all<{ id: number; kind: DebriefKind; title: string; occurred_on: string; week_id: number | null; track_id: number | null; answers: string }>(
    'SELECT id, kind, title, occurred_on, week_id, track_id, answers FROM debriefs WHERE earlier_cycle = 0 ORDER BY occurred_on, id',
  );
  const byId = new Map(debriefs.map((d) => [d.id, d]));
  const source = (d: (typeof debriefs)[number]) => (d.title.includes('תחקיר') ? d.title : `${DEBRIEF_KIND_LABELS[d.kind]} - ${d.title}`);
  const weekOf = (d: (typeof debriefs)[number]) => d.week_id ?? weekOn(d.occurred_on);
  const items = db().all<{ id: number; debrief_id: number; kind: string; body: string; track_id: number | null; domain: string | null }>(
    'SELECT i.id, i.debrief_id, i.kind, i.body, i.track_id, t.domain FROM debrief_items i LEFT JOIN tasks t ON t.id = i.task_id ORDER BY i.debrief_id, i.sort, i.id',
  );
  for (const i of items) {
    const d = byId.get(i.debrief_id);
    if (!d || !(tellsOf(subject, i.body) || (subject === 'logistics' && i.domain === 'לוגיסטיקה'))) continue;
    add({
      key: `d:${i.id}`,
      type: i.kind === 'lesson' || i.kind === 'conclusion' ? 'lesson' : 'event',
      date: d.occurred_on,
      weekId: weekOf(d),
      trackId: i.track_id ?? d.track_id,
      text: i.body,
      detail: '',
      source: source(d),
      link: `/debriefs/${d.id}`,
    });
  }
  for (const d of debriefs) {
    let answers: Record<string, unknown> = {};
    try {
      answers = JSON.parse(d.answers || '{}');
    } catch {
      continue;
    }
    for (const q of formFor(d.kind).flatMap((s) => s.questions)) {
      const own = SUBJECT_QUESTIONS[subject].includes(q.id);
      textsOf(answers[q.id], q.type).forEach((text, n) => {
        if (!own && !tellsOf(subject, text)) return;
        add({
          key: `a:${d.id}:${q.id}:${n}`,
          type: LESSON_QUESTIONS.includes(q.id) ? 'lesson' : 'event',
          date: d.occurred_on,
          weekId: weekOf(d),
          trackId: d.track_id,
          text,
          detail: q.label,
          source: source(d),
          link: `/debriefs/${d.id}`,
        });
      });
    }
  }

  // a debrief's points for discussion
  for (const t of db().all<{ id: number; debrief_id: number; title: string; details: string; outcome: string }>('SELECT id, debrief_id, title, details, outcome FROM debrief_topics ORDER BY debrief_id, id')) {
    const d = byId.get(t.debrief_id);
    const text = [t.title, t.details].filter((x) => x.trim()).join(' - ');
    if (!d || !tellsOf(subject, `${text} ${t.outcome}`)) continue;
    add({ key: `t:${t.id}`, type: 'discussion', date: d.occurred_on, weekId: weekOf(d), trackId: d.track_id, text, detail: t.outcome ? `הוחלט: ${t.outcome}` : '', source: `${source(d)} - נקודה לדיון`, link: `/debriefs/${d.id}` });
  }

  // the points for the weekly: the staff's topics and closures (the commander's own points stay his)
  const day = (iso: string) => localDateKey(iso, tz());
  for (const w of db().all<{ id: number; week_id: number; kind: string; title: string; details: string; outcome: string; event_date: string | null; created_at: string; task_domain: string | null }>(
    "SELECT i.id, i.week_id, i.kind, i.title, i.details, i.outcome, i.event_date, i.created_at, t.domain AS task_domain FROM weekly_items i LEFT JOIN tasks t ON t.id = i.task_id WHERE i.kind IN ('topic', 'closure', 'schedule')",
  )) {
    const text = [w.title, w.details].filter((x) => x.trim()).join(' - ');
    if (!tellsOf(subject, `${text} ${w.outcome}`) && !(subject === 'logistics' && w.task_domain === 'לוגיסטיקה')) continue;
    add({
      key: `w:${w.id}`,
      type: 'discussion',
      date: w.event_date ?? day(w.created_at),
      weekId: w.week_id,
      trackId: null,
      text,
      detail: w.outcome ? `הוחלט: ${w.outcome}` : '',
      source: w.kind === 'closure' ? 'שבועי - סגירה מקצועית' : w.kind === 'schedule' ? 'שבועי - הערה ללו"ז' : 'שבועי - נקודה לשיח',
      link: `/weekly/${w.week_id}`,
    });
  }

  // the weekly lessons (the earlier form)
  for (const l of db().all<{ id: number; week_id: number; body: string; created_at: string }>('SELECT id, week_id, body, created_at FROM lessons')) {
    if (!tellsOf(subject, l.body)) continue;
    add({ key: `l:${l.id}`, type: 'lesson', date: day(l.created_at), weekId: l.week_id, trackId: null, text: l.body, detail: '', source: 'לקחי השבוע', link: null });
  }

  // by day; on a day, as gathered (a debrief's findings, its answers, its points; then the weekly's)
  out.sort((a, b) => a.date.localeCompare(b.date));
  return { subject, weeks, entries: out };
}
