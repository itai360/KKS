import { captureDatedCourse, carryDatedCourse, newCourseIdentity } from './courseCarryover';
// Previous courses. When a course ends, the commander keeps it whole and starts the next one in
// the same system. The course that ended is a snapshot of the whole database (label 'archive',
// never pruned) listed in course_archives. The next course starts with the people and the way
// the course works - settings, templates, recurring tasks, teams, the discipline guide, the
// documents library, the calendars - and the lessons the course kept for the next cycle (the
// lessons bank). Its tasks, weeks, schedule, cadets, debriefs and the rest stay in the archive.
//
// Anyone on the staff can open a previous course and read everything in it they may see, on every
// screen: those requests run against that course's database (withDb), read only, as themselves
// there. A cookie says which course is open; signing in, notifications and this screen always
// work on the current course. Managing the courses (ending one, the list with its numbers) is the
// commander's.

import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { addDays, diffDays, isDateKey, localDateKey, localTime, zonedIso } from '../../shared/dates';
import { nameKey, searchKey, titleSays } from '../../shared/search';
import type { Priority, TaskStatus } from '../../shared/constants';
import { planRows, type DebriefKind } from '../../shared/debriefForms';
import type { CourseArchive, CoursesOverview, CourseStats, DebriefDetail, PreviousCourseDebriefs, PreviousCycleDebrief, PreviousCycleWeek, PreviousDebriefLink, PreviousTrackDebriefs, PreviousWeekDebrief, PreviousWeekDebriefs } from '../../shared/types';
import { parseCookies, type UserRow } from './auth';
import { clock, config, forbidden, getSettings, HttpError, notFound, nowIso, resetSettingsCache, tz, updateSettings } from './core';
import { currentSlot, db, Db, homeDb, migrate, withDb } from './db';
import { changed } from './journal';
import { listSlots, takeSlotIn } from './parallel';
import type { Topic } from './realtime';
import { fetchSnapshot, takeSnapshot } from './snapshots';
import { keepPrepForNextCourse, prepForNextCourse } from './staffPrep';
import { debriefDetail, lessonBank, listDebriefs } from './debriefs';
import { createTasks } from './taskService';
import { may } from './abilities';

export const COURSE_COOKIE = 'kks_course';

/** What the next course takes with it as is. Every other table starts empty (a few, below, in part). */
const CARRIED = new Set([
  'meta',
  'users',
  'sessions',
  'recovery_codes',
  'push_subscriptions',
  'snapshots',
  'login_lockouts',
  'course_archives',
  // the courses opened beside this one go on beside the next
  'course_slots',
  'settings',
  'templates',
  'recurring_rules',
  'recurring_instances',
  'teams',
  'tracks',
  'discipline_guide',
  'documents',
  'calendar_sources',
  'automation_marks',
  // visits still ahead go on (each is removed a week after it)
  'entry_requests',
  // the reservists in the contacts: the same people from course to course
  'reservists',
]);
/** kept in part: the debriefs with lessons for the next cycle, and the staff's absences still ahead */
const IN_PART = new Set(['debriefs', 'debrief_items', 'absences']);

const ALL_TOPICS: Topic[] = ['tasks', 'weeks', 'events', 'templates', 'recurring', 'users', 'settings', 'requests', 'cadets', 'debriefs', 'documents', 'announcements', 'alignment', 'plans', 'weekly', 'entries', 'discussions'];

interface ArchiveRow {
  id: number;
  snapshot_id: string;
  name: string;
  start_date: string | null;
  end_date: string | null;
  stats: string;
  archived_at: string;
  archived_by_name: string | null;
}

const ARCHIVE_SELECT = `SELECT a.*, u.display_name AS archived_by_name FROM course_archives a LEFT JOIN users u ON u.id = a.archived_by`;

function toArchive(r: ArchiveRow): CourseArchive {
  let stats: CourseStats;
  try {
    stats = { ...emptyStats(), ...(JSON.parse(r.stats) as Partial<CourseStats>) };
  } catch {
    stats = emptyStats();
  }
  return { id: r.id, name: r.name, startDate: r.start_date, endDate: r.end_date, stats, archivedAt: r.archived_at, archivedByName: r.archived_by_name };
}

const emptyStats = (): CourseStats => ({ tasks: 0, doneTasks: 0, weeks: 0, events: 0, cadets: 0, debriefs: 0, lessons: 0 });

const count = (sql: string) => db().get<{ n: number }>(sql)!.n;

/** the size of the course in db() - the current one, or an archive's when in its scope */
function courseStats(): CourseStats {
  return {
    tasks: count('SELECT count(*) AS n FROM tasks WHERE parent_id IS NULL'),
    doneTasks: count("SELECT count(*) AS n FROM tasks WHERE parent_id IS NULL AND status = 'done'"),
    weeks: count('SELECT count(*) AS n FROM weeks'),
    events: count('SELECT count(*) AS n FROM events WHERE deleted_at IS NULL'),
    cadets: count('SELECT count(*) AS n FROM cadets'),
    debriefs: count('SELECT count(*) AS n FROM debriefs WHERE earlier_cycle = 0'),
    lessons: count("SELECT count(*) AS n FROM debrief_items WHERE kind = 'lesson' AND horizon = 'next'"),
  };
}

/** the course's dates: as set in the settings, or its first and last week */
function courseRange(): { startDate: string | null; endDate: string | null } {
  const s = getSettings();
  const w = db().get<{ start: string | null; end: string | null }>('SELECT min(start_date) AS start, max(end_date) AS end FROM weeks')!;
  return { startDate: s.startDate ?? w.start ?? null, endDate: s.endDate ?? w.end ?? null };
}

export function archiveRow(id: number): ArchiveRow | undefined {
  return db().get<ArchiveRow>(`${ARCHIVE_SELECT} WHERE a.id = ?`, id);
}

export function coursesOverview(viewing: number | null): CoursesOverview {
  const s = getSettings();
  return {
    current: { name: s.courseName, ...courseRange(), stats: courseStats() },
    archives: db().all<ArchiveRow>(`${ARCHIVE_SELECT} ORDER BY a.archived_at DESC, a.id DESC`).map(toArchive),
    viewing,
  };
}

const dateOrNull = z
  .string()
  .refine(isDateKey, 'תאריך לא תקין')
  .nullable()
  .optional()
  .transform((v) => v ?? null);

export const newCourseSchema = z
  .object({
    /** the name the course that ends is kept under */
    archiveName: z.string().trim().min(1, 'חסר שם לקורס שמסתיים').max(120),
    name: z.string().trim().min(1, 'חסר שם לקורס החדש').max(120),
    symbol: z.string().trim().max(12).optional(),
    startDate: dateOrNull,
    endDate: dateOrNull,
  })
  .refine((v) => !v.startDate || !v.endDate || v.startDate <= v.endDate, 'תאריך הסיום לפני תאריך ההתחלה');

/**
 * Ends the current course: keeps it whole as an archive, then clears what belonged to it. If the
 * archive cannot be saved nothing is cleared.
 */
export async function startNewCourse(actor: UserRow, raw: unknown): Promise<CourseArchive> {
  const p = newCourseSchema.parse(raw);
  const range = courseRange();
  const stats = courseStats();
  // the closing week stays behind: the next course is told where it ended, for its preparation weeks
  const prep = prepForNextCourse();
  let snapshotId: string;
  try {
    snapshotId = await takeSnapshot('archive');
  } catch (e) {
    console.error('[courses] could not keep the course', e);
    throw new HttpError(503, 'לא הצלחנו לשמור את הקורס הנוכחי, ולכן לא נמחק דבר. נסו שוב בעוד רגע.');
  }
  const continuation = range.endDate ? captureDatedCourse(db()) : null;
  let id: number;
  try { id = db().tx(() => {
    const archiveId = db().run(
      'INSERT INTO course_archives(snapshot_id, name, start_date, end_date, stats, archived_by, archived_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      snapshotId,
      p.archiveName,
      range.startDate,
      range.endDate,
      JSON.stringify(stats),
      actor.id,
      nowIso(),
    ).id;
    clearCourse();
    newCourseIdentity(db());
    if (continuation && range.endDate) carryDatedCourse(continuation, db(), range.endDate);
    keepPrepForNextCourse(prep);
    updateSettings({ courseName: p.name, ...(p.symbol ? { courseSymbol: p.symbol } : {}), startDate: p.startDate, endDate: p.endDate });
    return archiveId;
  });
  } finally { continuation?.close(); }
  resetSettingsCache();
  changed(...ALL_TOPICS);
  return toArchive(archiveRow(id)!);
}

export const promoteSchema = z.object({
  /** the name the course that ends is kept under */
  archiveName: z.string().trim().min(1, 'חסר שם לקורס שמסתיים').max(120),
});

/**
 * Ends the current course and makes the one opened beside it the current course: the current one is kept
 * whole as an archive first (as when a course ends), then its data is replaced by the other's. If the
 * archive cannot be saved nothing changes.
 */
export async function promoteParallelCourse(actor: UserRow, slotId: number, raw: unknown): Promise<CourseArchive> {
  const p = promoteSchema.parse(raw);
  if (!listSlots().some((s) => s.id === slotId)) throw notFound('הקורס לא נמצא');
  const range = courseRange();
  const stats = courseStats();
  const prep = prepForNextCourse();
  let snapshotId: string;
  try {
    snapshotId = await takeSnapshot('archive');
  } catch (e) {
    console.error('[courses] could not keep the course', e);
    throw new HttpError(503, 'לא הצלחנו לשמור את הקורס הנוכחי, ולכן לא הוחלף דבר. נסו שוב בעוד רגע.');
  }
  const id = db().tx(() => {
    const archiveId = db().run(
      'INSERT INTO course_archives(snapshot_id, name, start_date, end_date, stats, archived_by, archived_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      snapshotId,
      p.archiveName,
      range.startDate,
      range.endDate,
      JSON.stringify(stats),
      actor.id,
      nowIso(),
    ).id;
    takeSlotIn(slotId);
    keepPrepForNextCourse(prep);
    return archiveId;
  });
  resetSettingsCache();
  changed(...ALL_TOPICS);
  return toArchive(archiveRow(id)!);
}

/** empties what belonged to the course that ended (in the caller's transaction) */
function clearCourse(): void {
  const d = db();
  const today = localDateKey(clock.now(), tz());
  // the lessons bank: debriefs with a lesson for the next cycle stay - no longer tied to a week or an event of the course that ended
  d.run("DELETE FROM debriefs WHERE id NOT IN (SELECT debrief_id FROM debrief_items WHERE kind = 'lesson' AND horizon = 'next')");
  d.run("UPDATE debriefs SET event_id = NULL, week_id = NULL, status = 'final', earlier_cycle = 1");
  d.run("DELETE FROM debrief_items WHERE NOT (kind = 'lesson' AND horizon = 'next')");
  d.run('UPDATE debrief_items SET task_id = NULL');
  d.run('DELETE FROM absences WHERE end_date < ?', today);
  // the staff that waited for the next course: it is this one now
  d.run('UPDATE users SET active = 1 WHERE id IN (SELECT user_id FROM course_staff_out)');
  const tables = d
    .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .map((t) => t.name)
    .filter((t) => !CARRIED.has(t) && !IN_PART.has(t));
  // foreign keys stay on: what refers to a cleared row is cleared with it or let go (documents of a week stay)
  for (const t of tables) d.run(`DELETE FROM "${t.replace(/"/g, '""')}"`);
}

// ---------------- reading a previous course ----------------

const open = new Map<string, Db>(); // the archives open on this instance (by snapshot), most recent last
const KEEP_OPEN = 3;
const loading = new Map<string, Promise<Db>>();

/** the archive's database, fetched once per instance and brought up to the current schema */
async function archiveDb(a: ArchiveRow): Promise<Db> {
  const key = a.snapshot_id;
  const ready = open.get(key);
  if (ready) {
    open.delete(key);
    open.set(key, ready);
    return ready;
  }
  let p = loading.get(key);
  if (!p) {
    p = (async () => {
      const dir = join(config.dataDir, 'archives');
      mkdirSync(dir, { recursive: true });
      const path = join(dir, `${key.replace(/[^\w~-]/g, '_')}.db`);
      if (!existsSync(path)) {
        const tmp = `${path}.${Date.now()}.part`;
        try {
          await fetchSnapshot(a.snapshot_id, tmp);
          renameSync(tmp, path);
        } finally {
          rmSync(tmp, { force: true });
        }
      }
      const d = new Db(path, { wal: false });
      migrate(d); // an archive from an older release gets the newer tables and columns
      open.set(key, d);
      while (open.size > KEEP_OPEN) {
        const [oldest, od] = open.entries().next().value!;
        open.delete(oldest);
        od.close();
      }
      return d;
    })().finally(() => loading.delete(key));
    loading.set(key, p);
  }
  return p;
}

/** the parts that always work on the current course, also while a previous one is open */
const LIVE = [/^\/share-target$/, /^\/auth\//, /^\/courses(\/|$)/, /^\/notifications(\/|$)/, /^\/push\//, /^\/client-error$/, /^\/stream$/, /^\/sync$/, /^\/admin\/snapshots/];

export function viewingCourse(req: Request): number | null {
  const v = Number(parseCookies(req.headers.cookie)[COURSE_COOKIE]);
  return Number.isInteger(v) && v > 0 ? v : null;
}

export function setCourseCookie(res: Response, id: number | null): void {
  if (id === null) res.clearCookie(COURSE_COOKIE, { path: '/' });
  else res.cookie(COURSE_COOKIE, String(id), { httpOnly: true, sameSite: 'lax', secure: config.cookieSecure, path: '/', maxAge: 12 * 3_600_000 });
}

/**
 * While someone has a previous course open, the request reads that course (GET only) - as that person, with what
 * they may see in it (the accounts go on from course to course, the same ids). One no longer in, or a course that
 * no longer exists, drops the cookie and works on the current one.
 */
export async function courseScope(req: Request, res: Response, next: NextFunction): Promise<void> {
  const id = viewingCourse(req);
  if (id === null) return next();
  if (!req.user) return next();
  if (LIVE.some((r) => r.test(req.path))) return next();
  const a = archiveRow(id);
  if (!a) {
    setCourseCookie(res, null);
    return next();
  }
  if (!['GET', 'HEAD'].includes(req.method)) return next(forbidden(`פתוח כעת קורס קודם (${a.name}) - לקריאה בלבד. חזרו לקורס הנוכחי כדי לשנות.`));
  let d: Db;
  try {
    d = await archiveDb(a);
  } catch (e) {
    console.error('[courses] could not open the archive', a.id, e);
    return next(new HttpError(503, 'לא הצלחנו לפתוח את הקורס הקודם. נסו שוב בעוד רגע.'));
  }
  // read as oneself there: the same person under the same id (or someone not in it then) - never another's view of it
  // (when one was made never changes - a name may)
  const then = d.get<{ created_at: string }>('SELECT created_at FROM users WHERE id = ?', req.user.id);
  if (then && then.created_at !== req.user.created_at) {
    setCourseCookie(res, null);
    return next(forbidden('הקורס הקודם הזה לא פתוח לך לקריאה'));
  }
  withDb(d, () => next());
}

/** the previous courses, the latest first - for anyone on the staff to open for reading */
export function archiveList(): { id: number; name: string; archivedAt: string }[] {
  return homeDb()
    .all<{ id: number; name: string; archived_at: string }>('SELECT id, name, archived_at FROM course_archives ORDER BY archived_at DESC, id DESC')
    .map((a) => ({ id: a.id, name: a.name, archivedAt: a.archived_at }));
}

/** opens a previous course for reading; null goes back to the current course */
export function viewCourse(res: Response, id: number | null): void {
  if (id !== null && !archiveRow(id)) throw notFound('הקורס לא נמצא');
  setCourseCookie(res, id);
}

/** the name of the course open for reading, for the app's banner */
export function viewingName(req: Request): { id: number; name: string } | null {
  const id = viewingCourse(req);
  if (id === null || !req.user) return null;
  const a = archiveRow(id);
  return a ? { id: a.id, name: a.name } : null;
}

// ---------------- the same week in the previous course ----------------

interface PrevTaskRow {
  id: number;
  group_id: string | null;
  title: string;
  description: string;
  owner_id: number | null;
  owner_name: string | null;
  priority: Priority;
  domain: string;
  domain_note: string;
  deadline: string;
  status: TaskStatus;
}

interface WeekRow {
  id: number;
  number: number;
  name: string;
  start_date: string;
  lead_id: number | null;
}

function liveWeek(id: number): WeekRow {
  const w = db().get<WeekRow>('SELECT id, number, name, start_date, lead_id FROM weeks WHERE id = ?', id);
  if (!w) throw notFound('השבוע לא נמצא');
  return w;
}

type PrevWeek = Omit<WeekRow, 'lead_id'> & { end_date: string };

/**
 * The week of the previous course that this one repeats: by name; else by its place in the course (the third week
 * then is the third week now - the weeks' numbers follow the calendar, and two cycles fall in other weeks of the
 * year); else by number.
 */
function matchingWeek(d: Db, w: WeekRow): PrevWeek | undefined {
  const weeks = d.all<PrevWeek>('SELECT id, number, name, start_date, end_date FROM weeks ORDER BY start_date, id');
  const key = searchKey(w.name);
  const byName = weeks.find((x) => !!key && searchKey(x.name) === key);
  if (byName) return byName;
  const at = db().all<{ id: number }>('SELECT id FROM weeks ORDER BY start_date, id').findIndex((x) => x.id === w.id);
  return (at >= 0 ? weeks[at] : undefined) ?? weeks.find((x) => x.number === w.number);
}

/** a task of that week - "a copy for each" as one, with everyone it went to */
interface PrevItem {
  row: PrevTaskRow;
  owners: number[];
}

/**
 * The week's tasks worth repeating: not those of a recurring task (the rule carried over and
 * makes them again) nor those about a particular cadet of that course.
 */
function previousItems(d: Db, weekId: number, ids?: number[]): PrevItem[] {
  const rows = d.all<PrevTaskRow>(
    `SELECT t.id, t.group_id, t.title, t.description, t.owner_id, u.display_name AS owner_name, t.priority, t.domain, t.domain_note, t.deadline, t.status
     FROM tasks t LEFT JOIN users u ON u.id = t.owner_id
     WHERE t.week_id = ? AND t.parent_id IS NULL AND t.status <> 'cancelled'
       AND t.recurring_rule_id IS NULL AND t.cadet_id IS NULL AND t.experience_id IS NULL
     ORDER BY t.deadline, t.id`,
    weekId,
  );
  const items: PrevItem[] = [];
  const groups = new Map<string, PrevItem>();
  for (const r of rows) {
    const group = r.group_id ? groups.get(r.group_id) : undefined;
    if (group) {
      if (r.owner_id) group.owners.push(r.owner_id);
      continue;
    }
    const item = { row: r, owners: r.owner_id ? [r.owner_id] : [] };
    if (r.group_id) groups.set(r.group_id, item);
    items.push(item);
  }
  return ids ? items.filter((i) => ids.includes(i.row.id)) : items;
}

/** who gets a repeated task here: the same people if still on the staff, else the week's lead */
function assigneesFor(owners: number[], w: WeekRow, fallback: number): number[] {
  const active = (id: number | null) => !!id && !!db().get('SELECT 1 FROM users WHERE id = ? AND active = 1', id);
  const instead = active(w.lead_id) ? w.lead_id! : fallback;
  return [...new Set((owners.length ? owners : [0]).map((o) => (active(o) ? o : instead)))];
}

const timing = (r: PrevTaskRow, startDate: string) => ({ dayOffset: diffDays(localDateKey(r.deadline, tz()), startDate), time: localTime(r.deadline, tz()) });

/** the course before this one: the most recent that ended (or the one asked for) - and, for a course opened
 * beside the current one (parallel.ts), the current course itself (id 0) */
export async function previousCourse(id?: number): Promise<{ id: number; name: string; d: Db } | null> {
  if (currentSlot()) {
    if (id !== undefined && id !== 0) return null;
    const v = homeDb().get<{ value: string }>("SELECT value FROM settings WHERE key = 'courseName'")?.value;
    let name = 'הקורס הנוכחי';
    try {
      if (v) name = String(JSON.parse(v)) || name;
    } catch {
      /* as is */
    }
    return { id: 0, name, d: homeDb() };
  }
  const a = id === undefined ? db().get<ArchiveRow>(`${ARCHIVE_SELECT} ORDER BY a.archived_at DESC, a.id DESC LIMIT 1`) : archiveRow(id);
  return a ? { id: a.id, name: a.name, d: await archiveDb(a) } : null;
}

/** what was done in this week in the most recent previous course - null when there is none */
export async function previousCycleWeek(weekId: number, actor: UserRow): Promise<PreviousCycleWeek | null> {
  const w = liveWeek(weekId);
  const a = await previousCourse();
  if (!a) return null;
  const prev = a.d;
  const match = matchingWeek(prev, w);
  const out: PreviousCycleWeek = { archiveId: a.id, archiveName: a.name, week: match ? { name: match.name, number: match.number, startDate: match.start_date } : null, tasks: [], debriefs: [] };
  if (!match) return out;
  out.debriefs = previousWeekDebriefsOf(prev, match, w.id);
  const here = new Set(db().all<{ title: string }>('SELECT title FROM tasks WHERE week_id = ? AND parent_id IS NULL', w.id).map((t) => searchKey(t.title)));
  const names = new Map(db().all<{ id: number; display_name: string }>('SELECT id, display_name FROM users').map((u) => [u.id, u.display_name]));
  out.tasks = previousItems(prev, match.id).map(({ row: r, owners }) => {
    const to = assigneesFor(owners, w, actor.id);
    return {
      id: r.id,
      title: r.title,
      ownerName: owners.length > 1 ? null : r.owner_name,
      assigneeName: to.length > 1 ? null : (names.get(to[0]) ?? null),
      people: owners.length,
      priority: r.priority,
      domain: r.domain,
      ...timing(r, match.start_date),
      status: r.status,
      exists: here.has(searchKey(r.title)),
    };
  });
  return out;
}

// ---------------- the same week's debrief in the previous course ----------------

interface PrevDebriefRow {
  id: number;
  kind: DebriefKind;
  title: string;
  occurred_on: string;
  status: 'draft' | 'final';
  answers: string;
}

/** the lesson plans a weekly debrief said to improve for the next cycle (its form's "plans") */
function plansOf(r: Pick<PrevDebriefRow, 'kind' | 'answers'>): PreviousWeekDebrief['plans'] {
  if (r.kind !== 'weekly') return [];
  let answers: Record<string, unknown> = {};
  try {
    answers = JSON.parse(r.answers || '{}') as Record<string, unknown>;
  } catch {
    /* none */
  }
  return planRows(answers.plans)
    .filter((p) => p.plan.trim())
    .map((p) => ({ plan: p.plan, improvement: p.improvement, ownerName: p.owner?.name || null }));
}

/**
 * A week's debriefs in a course: its own (weekly, company) - the summed-up ones first, the latest first - and every
 * other debrief of the week: given the week, or held in its days (an activity's, a track's, a general one).
 */
function weekDebriefRows(d: Db, week: Pick<PrevWeek, 'id' | 'start_date' | 'end_date'>): PrevDebriefRow[] {
  const own = d.all<PrevDebriefRow>(
    "SELECT id, kind, title, occurred_on, status, answers FROM debriefs WHERE week_id = ? AND kind IN ('weekly', 'company') ORDER BY kind DESC, status = 'final' DESC, occurred_on DESC, id DESC",
    week.id,
  );
  const others = d.all<PrevDebriefRow>(
    `SELECT id, kind, title, occurred_on, status, answers FROM debriefs
     WHERE kind NOT IN ('weekly', 'company') AND (week_id = ? OR (week_id IS NULL AND occurred_on BETWEEN ? AND ?))
     ORDER BY occurred_on, id`,
    week.id,
    week.start_date,
    week.end_date,
  );
  return [...own, ...others];
}

/** a week's own debrief (its weekly, its company's) - the one whose lessons are the week's */
const weekOwn = (kind: string) => kind === 'weekly' || kind === 'company';

const nextLessons = (d: Db, debriefId: number) =>
  d.all<{ id: number; body: string }>("SELECT id, body FROM debrief_items WHERE debrief_id = ? AND kind = 'lesson' AND horizon = 'next' ORDER BY sort, id", debriefId);

/**
 * The week's debriefs in the previous course, with the lessons they kept for this cycle. A lesson already among
 * this week's lessons from the previous cycle (the bank, decided on in the week) is counted there, not repeated.
 */
function previousWeekDebriefsOf(prev: Db, prevWeek: PrevWeek, weekId: number): PreviousWeekDebrief[] {
  const banked = new Set(lessonBank({ weekId }).map((l) => searchKey(l.body)));
  return weekDebriefRows(prev, prevWeek).map((r) => {
    // the week's lessons are its own debriefs' - an activity's or a track's are for that activity or track
    const all = weekOwn(r.kind) ? nextLessons(prev, r.id) : [];
    const lessons = all.filter((l) => !banked.has(searchKey(l.body)));
    return { id: r.id, kind: r.kind, title: r.title, occurredOn: r.occurred_on, status: r.status, lessons, inBank: all.length - lessons.length, plans: weekOwn(r.kind) ? plansOf(r) : [] };
  });
}

/** for the weeks list: every week's debriefs in the previous course - none when there is no previous course */
export async function previousWeekDebriefs(): Promise<PreviousWeekDebriefs | null> {
  const a = await previousCourse();
  if (!a) return null;
  const weeks: PreviousWeekDebriefs['weeks'] = {};
  for (const w of db().all<WeekRow>('SELECT id, number, name, start_date, lead_id FROM weeks')) {
    const match = matchingWeek(a.d, w);
    if (!match) continue;
    const list = weekDebriefRows(a.d, match).map((r) => ({ id: r.id, kind: r.kind, title: r.title, lessons: weekOwn(r.kind) ? nextLessons(a.d, r.id).length : 0, plans: weekOwn(r.kind) ? plansOf(r).length : 0 }));
    if (list.length) weeks[w.id] = list;
  }
  return { archiveName: a.name, weeks };
}

/**
 * A debrief of the previous course, read from the week of this course that repeats its week - only that week's
 * own debriefs, and nothing in it to change: no edit, no tasks of that course, no points to raise.
 */
export async function previousCycleDebrief(weekId: number, debriefId: number, actor: UserRow): Promise<PreviousCycleDebrief> {
  const w = liveWeek(weekId);
  const a = await previousCourse();
  if (!a) throw notFound('אין קורס קודם');
  const match = matchingWeek(a.d, w);
  if (!match || !weekDebriefRows(a.d, match).some((r) => r.id === debriefId)) throw notFound('התחקיר לא נמצא במחזור הקודם');
  return readOnly(withDb(a.d, () => debriefDetail(actor, debriefId)), a.name);
}

/** a debrief of another course as it was - and nothing in it to change: no edit, no tasks of that course, no points to raise */
function readOnly(detail: DebriefDetail, courseName: string): PreviousCycleDebrief {
  return {
    ...detail,
    courseName,
    debrief: { ...detail.debrief, originCourse: null, canEdit: false, canSumUp: false, canContribute: false },
    items: detail.items.map((i) => ({ ...i, taskId: null, taskTitle: null, taskStatus: null, recurringRuleId: null, recurringTitle: null })),
    topics: detail.topics.map((t) => ({ ...t, taskId: null, taskTitle: null, canEdit: false, canSettle: false })),
    canAddTopic: false,
    tasks: [],
  };
}

// ---------------- the same track's debriefs in the previous course ----------------

/** the previous course's track of the same name - its "אימון גופני" is this one's א"ג */
export function matchingTrack(prev: Db, name: string): number | undefined {
  const key = nameKey(name);
  return prev.all<{ id: number; name: string }>('SELECT id, name FROM tracks').find((t) => nameKey(t.name) === key)?.id;
}

/**
 * A track's debriefs in a course: those given the track there, and those of no track whose title says its name or
 * one of its words (an activity's debrief - "תחקיר מופע עצים", "תחקיר כש\"ג"; not a week's own, which is the
 * whole week's) - its own debriefs first, the summed-up before drafts, the latest first
 */
function trackDebriefRows(d: Db, trackId: number | undefined, track: { name: string; keywords: string[] }): PrevDebriefRow[] {
  const says = [track.name, ...track.keywords].map(titleSays);
  return d
    .all<PrevDebriefRow & { track_id: number | null }>('SELECT id, kind, title, occurred_on, status, answers, track_id FROM debriefs')
    .filter(
      (r) =>
        (trackId !== undefined && r.track_id === trackId) || (r.track_id === null && r.kind !== 'weekly' && r.kind !== 'company' && says.some((t) => t(r.title))),
    )
    .sort((a, b) => Number(b.kind === 'track') - Number(a.kind === 'track') || Number(b.status === 'final') - Number(a.status === 'final') || b.occurred_on.localeCompare(a.occurred_on) || b.id - a.id);
}

/** a track's debriefs in the previous course - this course's track, by its name and words */
export function previousTrackDebriefsOf(prev: Db, track: { name: string; keywords: string[] }): PreviousDebriefLink[] {
  return trackDebriefRows(prev, matchingTrack(prev, track.name), track).map((r) => ({ id: r.id, kind: r.kind, title: r.title, occurredOn: r.occurred_on, status: r.status, lessons: nextLessons(prev, r.id).length }));
}

/** this course's track, with its words */
function liveTrack(id: number): { id: number; name: string; keywords: string[] } | undefined {
  const t = db().get<{ id: number; name: string; keywords: string | null }>('SELECT id, name, keywords FROM tracks WHERE id = ?', id);
  return t ? { id: t.id, name: t.name, keywords: (t.keywords ?? '').split('\n').filter(Boolean) } : undefined;
}

/** for the tracks list: every track's debriefs in the previous course - none when there is no previous course */
export async function previousTrackDebriefs(): Promise<PreviousTrackDebriefs | null> {
  const a = await previousCourse();
  if (!a) return null;
  const tracks: PreviousTrackDebriefs['tracks'] = {};
  for (const { id } of db().all<{ id: number }>('SELECT id FROM tracks')) {
    const list = previousTrackDebriefsOf(a.d, liveTrack(id)!);
    if (list.length) tracks[id] = list;
  }
  return { archiveName: a.name, tracks };
}

// ---------------- every debrief of the previous course ----------------

/** every debrief of the previous course this person may see there, newest first - its own, not those of the cycles before it */
export async function previousCourseDebriefs(actor: UserRow): Promise<PreviousCourseDebriefs | null> {
  const a = await previousCourse();
  if (!a) return null;
  const list = withDb(a.d, () => listDebriefs(actor, { cycle: 'this' }));
  return {
    archiveName: a.name,
    debriefs: list.map((d) => ({ id: d.id, kind: d.kind, title: d.title, occurredOn: d.occurredOn, status: d.status, lessons: nextLessons(a.d, d.id).length, weekName: d.weekName, trackName: d.trackName })),
  };
}

/** any debrief of the previous course - one this person may see there - to read as it was */
export async function previousCourseDebrief(debriefId: number, actor: UserRow): Promise<PreviousCycleDebrief> {
  const a = await previousCourse();
  if (!a) throw notFound('אין קורס קודם');
  if (!withDb(a.d, () => listDebriefs(actor)).some((d) => d.id === debriefId)) throw notFound('התחקיר לא נמצא במחזור הקודם');
  return readOnly(withDb(a.d, () => debriefDetail(actor, debriefId)), a.name);
}

/** a debrief of the previous course, read from the track of this course of the same name - only that track's own */
export async function previousCycleTrackDebrief(trackId: number, debriefId: number, actor: UserRow): Promise<PreviousCycleDebrief> {
  const t = liveTrack(trackId);
  if (!t) throw notFound('הציר לא נמצא');
  const a = await previousCourse();
  if (!a) throw notFound('אין קורס קודם');
  if (!previousTrackDebriefsOf(a.d, t).some((r) => r.id === debriefId)) throw notFound('התחקיר לא נמצא במחזור הקודם');
  return readOnly(withDb(a.d, () => debriefDetail(actor, debriefId)), a.name);
}

export const copyPreviousSchema = z.object({
  /** 0: the current course, from a course opened beside it */
  archiveId: z.number().int().min(0),
  taskIds: z.array(z.number().int().positive()).min(1, 'לא נבחרו משימות').max(300),
});

/** repeats tasks of the previous course's week in this one, at the same point of the week */
export async function copyPreviousCycleTasks(actor: UserRow, weekId: number, raw: unknown): Promise<{ created: number; skipped: number }> {
  const p = copyPreviousSchema.parse(raw);
  const w = liveWeek(weekId);
  if (!may(actor, 'weeks') && w.lead_id !== actor.id) throw forbidden('מעתיקים משימות מהמחזור הקודם - מפקד הקורס או אחראי השבוע');
  const a = await previousCourse(p.archiveId);
  if (!a) throw notFound('הקורס הקודם לא נמצא');
  const prev = a.d;
  const match = matchingWeek(prev, w);
  if (!match) throw notFound('השבוע הזה לא נמצא בקורס הקודם');
  const items = previousItems(prev, match.id, p.taskIds);
  const here = new Set(db().all<{ title: string }>('SELECT title FROM tasks WHERE week_id = ? AND parent_id IS NULL', w.id).map((t) => searchKey(t.title)));
  let created = 0;
  db().tx(() => {
    for (const { row: r, owners } of items) {
      if (here.has(searchKey(r.title))) continue;
      const { dayOffset, time } = timing(r, match.start_date);
      const to = assigneesFor(owners, w, actor.id);
      createTasks(actor, {
        title: r.title,
        description: [r.description, `(חוזרת מ${a.name})`].filter(Boolean).join('\n\n').slice(0, 5000),
        ownerIds: to,
        assignMode: to.length > 1 ? 'copies' : 'shared',
        deadline: zonedIso(addDays(w.start_date, dayOffset), time, tz()),
        weekId: w.id,
        priority: r.priority,
        domain: r.domain,
        domainNote: r.domain_note,
      });
      here.add(searchKey(r.title));
      created++;
    }
  });
  return { created, skipped: p.taskIds.length - created };
}
