// The commander's control panel (the overview, /overview): what the overview's own numbers do not hold - the cadets,
// each team, how ready the coming week is, tomorrow, and what waits on other screens. Everything is read from what the
// screens themselves keep, so a number here is the number there. The main events ahead are read apart (panelAhead):
// they come from Google's calendars too, and the rest of the panel does not wait for them.

import { DISCIPLINE_NOTE_LIMIT } from '../../shared/constants';
import { absenceWhat } from '../../shared/absences';
import { addDays, diffDays, isDateKey, localDateKey } from '../../shared/dates';
import { isCompanyRole } from '../../shared/observation';
import { STAFF_CHECK_ITEMS } from '../../shared/staffChecks';
import type { PanelAhead, PanelCadets, PanelData, PanelPrep, PanelTeam, StaffChecksBoard, Week } from '../../shared/types';
import { unseenCount } from './alignment';
import type { UserRow } from './auth';
import { absencesBetween } from './cadetAbsences';
import { listExemptions } from './cadets';
import { clock, getSettings, tz } from './core';
import { db } from './db';
import { disciplineOverview } from './discipline';
import { milestonesBetween, planStatuses } from './plans';
import { listEvents } from './schedule';
import { staffChecksBoard } from './staffChecks';
import { listCourseWeeks } from './weeks';

/** the company commander's own talk: counted as theirs, not as the team's */
const COMPANY_TALK = 'company_talk';
/** how far ahead the main events are shown */
const AHEAD_DAYS = 28;
/** an announcement older than this is no longer waited for */
const ANNOUNCEMENT_DAYS = 14;

const today = () => localDateKey(clock.now(), tz());
const count = (sql: string, ...params: (string | number)[]) => db().get<{ n: number }>(sql, ...params)?.n ?? 0;

type Away = PanelCadets['away'][number];

function cadetsNow(actor: UserRow, day: string, board: StaffChecksBoard, away: Away[]): PanelCadets {
  const cadets = board.teams.flatMap((t) => t.cadets);
  const standing = new Map(
    db()
      .all<{ standing: string; n: number }>("SELECT f.standing, count(*) AS n FROM evaluation_files f JOIN cadets c ON c.id = f.cadet_id WHERE c.status = 'active' GROUP BY f.standing")
      .map((r) => [r.standing, r.n]),
  );
  const discipline = disciplineOverview(actor);
  // ס' מ"פ and קב"ט are followed on the company commander's page, the rest on the experiences' - as those screens count them
  const experiences = db()
    .all<{ role: string; start_date: string; end_date: string }>("SELECT x.role, x.start_date, x.end_date FROM experiences x JOIN cadets c ON c.id = x.cadet_id WHERE c.status = 'active' AND x.status = 'planned'")
    .map((x) => ({ company: isCompanyRole(x.role), phase: day < x.start_date ? 'planned' : day <= x.end_date ? 'active' : 'awaiting', start: x.start_date }));
  const field = experiences.filter((x) => !x.company);
  return {
    active: cadets.length,
    away,
    exempt: new Set(listExemptions(actor).map((x) => x.cadetId)).size,
    watch: standing.get('watch') ?? 0,
    risk: standing.get('risk') ?? 0,
    committees: db()
      .all<{ id: number; name: string; meeting_date: string | null }>(
        `SELECT m.id, trim(c.first_name || ' ' || c.last_name) AS name, m.meeting_date FROM committees m JOIN cadets c ON c.id = m.cadet_id
         WHERE m.decision IS NULL AND c.status = 'active' ORDER BY m.meeting_date IS NULL, m.meeting_date, m.id`,
      )
      .map((m) => ({ id: m.id, name: m.name, meetingDate: m.meeting_date })),
    nearLimit: discipline.cadets.filter((c) => c.notes >= DISCIPLINE_NOTE_LIMIT - 1).map((c) => ({ cadetId: c.id, name: c.fullName, notes: c.notes })),
    noteTalks: count("SELECT count(*) AS n FROM cadet_records r JOIN cadets c ON c.id = r.cadet_id WHERE c.status = 'active' AND r.kind = 'discipline' AND r.formal = 1 AND r.note_talk_at IS NULL"),
    week: { events: discipline.week.events, notes: discipline.week.notes },
    experiences: {
      active: field.filter((x) => x.phase === 'active').length,
      upcoming: field.filter((x) => x.phase === 'planned' && diffDays(x.start, day) <= 7).length,
      awaitingFeedback: field.filter((x) => x.phase === 'awaiting').length,
    },
    company: { active: experiences.filter((x) => x.company && x.phase === 'active').length, awaitingFeedback: experiences.filter((x) => x.company && x.phase === 'awaiting').length },
    talks: { done: cadets.filter((c) => c.marks[COMPANY_TALK]).length, total: cadets.length },
  };
}

function teamsNow(board: StaffChecksBoard, away: Away[]): PanelTeam[] {
  const items = STAFF_CHECK_ITEMS.filter((i) => i.key !== COMPANY_TALK).length;
  const gone = new Set(away.map((a) => a.cadetId));
  const notes = new Map(
    db()
      .all<{ cadet_id: number; n: number }>("SELECT cadet_id, count(*) AS n FROM cadet_records WHERE kind = 'discipline' AND formal = 1 GROUP BY cadet_id")
      .map((r) => [r.cadet_id, r.n]),
  );
  const commanders = new Map(db().all<{ id: number; commander_id: number | null }>('SELECT id, commander_id FROM teams').map((t) => [t.id, t.commander_id]));
  return board.teams.map((t) => ({
    id: t.id,
    name: t.name,
    commanderId: t.id === null ? null : (commanders.get(t.id) ?? null),
    commanderName: t.commanderName,
    cadets: t.cadets.length,
    away: t.cadets.filter((c) => gone.has(c.id)).length,
    notes: t.cadets.reduce((n, c) => n + (notes.get(c.id) ?? 0), 0),
    checks: { done: t.cadets.reduce((n, c) => n + Object.keys(c.marks).filter((k) => k !== COMPANY_TALK).length, 0), total: t.cadets.length * items },
  }));
}

/** the week being prepared - the next one, or on the last week the one now - and where its plans stand */
function prepNow(weeks: Week[], day: string): PanelPrep | null {
  const current = weeks.find((w) => w.startDate <= day && w.endDate >= day);
  const week = weeks.find((w) => w.startDate > day) ?? current;
  if (!week) return null;
  const from = current ?? week;
  const { plan, window } = planStatuses(week.id, from.id);
  return {
    weekId: week.id,
    name: week.name,
    startDate: week.startDate,
    plan,
    window,
    windowWeekId: from.id,
    reviewed: !!week.plansReviewed,
    cr: { reviewerName: week.plansCr?.reviewerName ?? null, done: !!week.plansCr?.at },
    files: {
      ready: count("SELECT count(*) AS n FROM activity_files WHERE week_id = ? AND status IN ('company_approved', 'sent', 'approved')", week.id),
      total: count('SELECT count(*) AS n FROM activity_files WHERE week_id = ?', week.id),
    },
  };
}

/** what waits on other screens: only what has something in it */
function waitingNow(actor: UserRow): PanelData['waiting'] {
  const debriefs = db().all<{ id: number; n: number }>(
    `SELECT d.id, count(*) AS n FROM debrief_submission_points p JOIN debrief_submissions s ON s.id = p.submission_id JOIN debriefs d ON d.id = s.debrief_id
     WHERE p.status = 'pending' AND d.status = 'draft' GROUP BY d.id ORDER BY d.id DESC`,
  );
  const since = new Date(clock.now().getTime() - ANNOUNCEMENT_DAYS * 86_400_000).toISOString();
  const list: PanelData['waiting'] = [
    { key: 'contributions', label: 'תוספות הסגל בתחקירים', n: debriefs.reduce((n, d) => n + d.n, 0), link: debriefs.length === 1 ? `/debriefs/${debriefs[0].id}` : '/debriefs' },
    { key: 'entries', label: 'אישורי כניסה לשליחה', n: count("SELECT count(*) AS n FROM entry_requests WHERE status = 'pending'"), link: '/entries' },
    { key: 'alignment', label: 'הודעות חדשות ביישור קו', n: unseenCount(actor.id), link: '/alignment' },
    {
      key: 'announcements',
      label: 'הודעות שלא כל הסגל אישר',
      n: count(
        `SELECT count(*) AS n FROM announcements a WHERE a.require_ack = 1 AND a.created_at >= ? AND EXISTS (
           SELECT 1 FROM users u LEFT JOIN announcement_reads x ON x.user_id = u.id AND x.announcement_id = a.id WHERE u.active = 1 AND u.id IS NOT a.created_by AND x.acked_at IS NULL)`,
        since,
      ),
      link: '/announcements',
    },
    { key: 'joining', label: 'מבקשים להיכנס לאפליקציה', n: count('SELECT count(*) AS n FROM google_requests'), link: '/settings#staff' },
  ];
  return list.filter((w) => w.n > 0);
}

export function panelData(actor: UserRow): PanelData {
  const day = today();
  const weeks = listCourseWeeks();
  const index = weeks.findIndex((w) => w.startDate <= day && w.endDate >= day);
  const endDate = getSettings().endDate;
  const board = staffChecksBoard(actor);
  const active = new Set(board.teams.flatMap((t) => t.cadets.map((c) => c.id)));
  // one line a cadet, even with two absences written over the same day
  const seen = new Set<number>();
  const away = absencesBetween(actor, day, day)
    .filter((a) => active.has(a.cadetId) && !seen.has(a.cadetId) && !!seen.add(a.cadetId))
    .map((a) => ({ cadetId: a.cadetId, name: a.cadetName, teamName: a.teamName, until: a.endDate, reason: absenceWhat(a) }));
  const next = addDays(day, 1);
  return {
    course: { index: index >= 0 ? index + 1 : null, total: weeks.length, daysLeft: endDate && isDateKey(endDate) && endDate >= day ? diffDays(endDate, day) : null },
    cadets: cadetsNow(actor, day, board, away),
    teams: teamsNow(board, away),
    prep: prepNow(weeks, day),
    tomorrow: { date: next, events: listEvents(next, next, false).map((e) => ({ id: e.id, title: e.title, startTime: e.startTime, allDay: !!e.allDay })) },
    waiting: waitingNow(actor),
  };
}

/** the main events from today, four weeks ahead */
export async function panelAhead(): Promise<PanelAhead> {
  const day = today();
  const { events, loading } = await milestonesBetween(day, addDays(day, AHEAD_DAYS));
  return { events: events.slice(0, 12).map(({ key, title, date, endDate, startTime, kind, prep }) => ({ key, title, date, endDate, startTime, kind, prep })), loading };
}
