// Each one's open tasks, in their own Google Calendar. Once someone has connected their Google account (once,
// by Google's own sign-in - gcalSync.ts), every task still open that is theirs, or that they take part in, is
// written into their calendar - the account's main one, unless they chose another or turned it off: half an hour
// that ends at its deadline, marked free (not busy), with a link back to it. Each person's own, in their own
// account: nobody writes into another's calendar.
//
// It follows the task: renamed, its deadline moved, passed on, done, cancelled or deleted - its event changes or
// goes, before the answer to the request that changed it (a few seconds at most); what is left waits for the next
// request, and the server's own passes. A task entered ahead (a start date not yet come) is not written till that
// day. What Google refused is tried again later, a little later each time.

import { createHash } from 'node:crypto';
import { localDateKey, localTime, shortDate, weekdayName } from '../../shared/dates';
import type { TaskGoogleStatus } from '../../shared/types';
import { getUserRow, type UserRow } from './auth';
import { badRequest, clock, nowIso, tz } from './core';
import { db } from './db';
import { gcalAvailable, gcalReady, googleFailure, primaryCalendar, removeOwnEvent, taskEventGoogleId, writableCalendars, writeOwnEvent } from './gcalSync';
import { queryTasks, RELEASED, THEIRS, type TaskRow } from './taskRepo';

const MIN = 60_000;
/** a task late for over a month is no longer written (one already there stays until it is closed) */
const LATE_FOR_DAYS = 30;

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

// ---------------- where they go ----------------

interface TargetRow {
  calendar_id: string;
  calendar_name: string;
}

/** the calendar one chose for one's tasks: undefined - none chosen (the main one); null - turned off */
function chosen(userId: number): { calendarId: string; name: string } | null | undefined {
  const r = db().get<TargetRow>('SELECT calendar_id, calendar_name FROM task_google_targets WHERE user_id = ?', userId);
  if (!r) return undefined;
  return r.calendar_id ? { calendarId: r.calendar_id, name: r.calendar_name } : null;
}

/** where one's tasks are written now - null: turned off; 'unknown': the main calendar cannot be read now (Google out
 * of reach) - nothing is written or taken out for them till it can */
async function targetOf(userId: number): Promise<{ calendarId: string; name: string } | null | 'unknown'> {
  const c = chosen(userId);
  if (c !== undefined) return c;
  const main = await primaryCalendar(userId).catch(() => null);
  return main ? { calendarId: main.id, name: main.summary } : 'unknown';
}

/** one's choice: a Google calendar of one's own, the main one (null id with on), or none */
export async function setTaskCalendar(actor: UserRow, raw: unknown): Promise<void> {
  const body = (raw ?? {}) as { calendarId?: unknown; on?: unknown };
  const at = nowIso();
  if (body.on === false) {
    db().run(
      `INSERT INTO task_google_targets(user_id, calendar_id, calendar_name, updated_at) VALUES (?, '', '', ?)
       ON CONFLICT(user_id) DO UPDATE SET calendar_id = '', calendar_name = '', updated_at = excluded.updated_at`,
      actor.id,
      at,
    );
    return;
  }
  if (body.calendarId === null || body.calendarId === undefined || body.calendarId === '') {
    db().run('DELETE FROM task_google_targets WHERE user_id = ?', actor.id);
    return;
  }
  if (typeof body.calendarId !== 'string' || body.calendarId.length > 300) throw badRequest('יומן לא תקין');
  const cal = (await writableCalendars(actor.id, true)).find((c) => c.id === body.calendarId);
  if (!cal) throw badRequest('היומן לא נמצא בין יומני ה-Google שלך שאפשר לכתוב אליהם');
  // the main one is the default: kept as none chosen, so it follows the account
  if (cal.primary) return void db().run('DELETE FROM task_google_targets WHERE user_id = ?', actor.id);
  db().run(
    `INSERT INTO task_google_targets(user_id, calendar_id, calendar_name, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET calendar_id = excluded.calendar_id, calendar_name = excluded.calendar_name, updated_at = excluded.updated_at`,
    actor.id,
    cal.id,
    cal.summary,
    at,
  );
}

/** one's tasks are pushed into one's Google calendar: connected, and not turned off - the address to subscribe to
 * then leaves them out, so each shows once */
export function tasksPushed(userId: number): boolean {
  return gcalReady(userId) && chosen(userId) !== null;
}

// ---------------- the address the links lead to ----------------

/** the app's address for the links in the events: the one set for it, else the first one seen (kept, so it never flips) */
export function linkOrigin(seen?: string): string | null {
  const set = (process.env.KKS_APP_ORIGINS ?? '').split(',')[0]?.trim();
  if (set && /^https:\/\/[^/\s]+$/.test(set)) return set;
  const kept = db().get<{ value: string }>("SELECT value FROM meta WHERE key = 'task_link_origin'")?.value;
  if (kept) return kept;
  if (seen && /^https?:\/\/[^/\s]+$/.test(seen) && !/\/\/(localhost|127\.|\[::1\])/.test(seen)) {
    db().run("INSERT INTO meta(key, value) VALUES ('task_link_origin', ?) ON CONFLICT(key) DO NOTHING", seen);
    return seen;
  }
  return null;
}

// ---------------- what each one's calendar should hold ----------------

interface Want {
  taskId: number;
  userId: number;
  calendarId: string;
  body: Record<string, unknown>;
  hash: string;
}

const when = (iso: string) => {
  const d = new Date(iso);
  const day = localDateKey(d, tz());
  return `${weekdayName(day)} ${shortDate(day)} ${localTime(d, tz())}`;
};

function eventBody(t: TaskRow, userId: number, origin: string | null): Record<string, unknown> {
  const zone = tz();
  const end = new Date(t.deadline);
  const start = new Date(end.getTime() - 30 * MIN);
  const iso = (d: Date) => `${localDateKey(d, zone)}T${localTime(d, zone)}:00`;
  const link = origin ? `${origin}/tasks/${t.id}` : null;
  const about = t.description.length > 600 ? `${t.description.slice(0, 600)}…` : t.description;
  const asked = t.awaiting_accept && t.owner_id === userId;
  return {
    summary: `משימה${asked ? ' (ממתינה לאישורך)' : ''}: ${t.title}`,
    description: [
      about,
      `דד-ליין: ${when(t.deadline)}`,
      t.owner_id !== userId && `אחראי: ${t.owner_name}`,
      t.created_by !== userId && `מאת: ${t.created_by_name}`,
      link && `למשימה באפליקציה: ${link}`,
    ]
      .filter(Boolean)
      .join('\n'),
    start: { dateTime: iso(start), timeZone: zone },
    end: { dateTime: iso(end), timeZone: zone },
    // a deadline, not time taken: the calendar stays free for meetings
    transparency: 'transparent',
    visibility: t.visibility === 'private' ? 'private' : 'default',
    reminders: { useDefault: true },
    ...(link ? { source: { title: 'המשימה באפליקציה', url: link } } : {}),
  };
}

/** the people whose tasks are written: connected, active - with where each one's go (none: turned off), and those
 * whose main calendar cannot be read now */
async function writers(only?: number): Promise<{ to: Map<number, string>; unknown: Set<number> }> {
  const users = db().all<{ id: number }>(
    `SELECT u.id FROM users u JOIN google_calendar_links l ON l.user_id = u.id AND l.state = 'ok' WHERE u.active = 1${only ? ' AND u.id = ?' : ''}`,
    ...(only ? [only] : []),
  );
  const to = new Map<number, string>();
  const unknown = new Set<number>();
  for (const u of users) {
    const target = await targetOf(u.id);
    if (target === 'unknown') unknown.add(u.id);
    else if (target) to.set(u.id, target.calendarId);
  }
  return { to, unknown };
}

async function wanted(origin: string | null, only?: number): Promise<{ want: Map<string, Want>; unknown: Set<number> }> {
  const out = new Map<string, Want>();
  const since = new Date(clock.now().getTime() - LATE_FOR_DAYS * 24 * 60 * MIN).toISOString();
  const { to, unknown } = await writers(only);
  for (const [userId, calendarId] of to) {
    const tasks = queryTasks(`t.status NOT IN ('done', 'cancelled') AND ${RELEASED} AND t.deadline >= ? AND ${THEIRS}`, since, userId, userId);
    for (const t of tasks) {
      const body = eventBody(t, userId, origin);
      out.set(`${t.id}:${userId}`, { taskId: t.id, userId, calendarId, body, hash: sha(JSON.stringify([calendarId, body])) });
    }
  }
  return { want: out, unknown };
}

interface Row {
  task_id: number;
  user_id: number;
  calendar_id: string;
  hash: string;
  state: 'written' | 'error';
  tries: number;
  next_try: string | null;
}

type Op = { kind: 'write'; want: Want; row?: Row } | { kind: 'remove'; row: Row };

/** what is to be done for the calendars to hold what they should - writes first (a new task shows soonest) */
async function work(origin: string | null, only?: number): Promise<Op[]> {
  const { want, unknown } = await wanted(origin, only);
  const rows = db().all<Row>(`SELECT * FROM task_google_events${only ? ' WHERE user_id = ?' : ''}`, ...(only ? [only] : []));
  const now = nowIso();
  const waiting = (r: Row | undefined) => !!r && r.state === 'error' && !!r.next_try && r.next_try > now;
  const byKey = new Map(rows.map((r) => [`${r.task_id}:${r.user_id}`, r]));
  const writes: Op[] = [];
  for (const [key, w] of want) {
    const row = byKey.get(key);
    if (row && row.state === 'written' && row.hash === w.hash && row.calendar_id === w.calendarId) continue;
    if (waiting(row)) continue;
    writes.push({ kind: 'write', want: w, row });
  }
  const removes: Op[] = [];
  for (const r of rows) {
    if (want.has(`${r.task_id}:${r.user_id}`) || waiting(r) || unknown.has(r.user_id)) continue;
    // an account that cannot write now (let go, or its permission taken back): left as it is till it can
    if (!gcalReady(r.user_id)) continue;
    removes.push({ kind: 'remove', row: r });
  }
  return [...writes, ...removes];
}

async function apply(op: Op): Promise<void> {
  if (op.kind === 'remove') {
    if (op.row.state === 'written' || op.row.hash) await removeOwnEvent(op.row.user_id, op.row.calendar_id, taskEventGoogleId(op.row.task_id, op.row.user_id));
    db().run('DELETE FROM task_google_events WHERE task_id = ? AND user_id = ?', op.row.task_id, op.row.user_id);
    return;
  }
  const { want: w, row } = op;
  const gid = taskEventGoogleId(w.taskId, w.userId);
  // moved to another calendar: out of the one it was in first
  if (row && row.calendar_id !== w.calendarId && (row.state === 'written' || row.hash)) await removeOwnEvent(w.userId, row.calendar_id, gid);
  await writeOwnEvent(w.userId, w.calendarId, gid, w.body);
  db().run(
    `INSERT INTO task_google_events(task_id, user_id, calendar_id, hash, state, error, tries, next_try, updated_at) VALUES (?, ?, ?, ?, 'written', NULL, 0, NULL, ?)
     ON CONFLICT(task_id, user_id) DO UPDATE SET calendar_id = excluded.calendar_id, hash = excluded.hash, state = 'written', error = NULL, tries = 0, next_try = NULL, updated_at = excluded.updated_at`,
    w.taskId,
    w.userId,
    w.calendarId,
    w.hash,
    nowIso(),
  );
}

function failed(op: Op, e: unknown): void {
  const row = op.row;
  const tries = (row?.tries ?? 0) + 1;
  const wait = Math.min(6 * 60, 2 ** Math.min(tries, 9)) * MIN;
  const taskId = op.kind === 'remove' ? op.row.task_id : op.want.taskId;
  const userId = op.kind === 'remove' ? op.row.user_id : op.want.userId;
  // a write that never got in keeps the calendar it was meant for, and no hash: tried again as new
  db().run(
    `INSERT INTO task_google_events(task_id, user_id, calendar_id, hash, state, error, tries, next_try, updated_at) VALUES (?, ?, ?, '', 'error', ?, ?, ?, ?)
     ON CONFLICT(task_id, user_id) DO UPDATE SET state = 'error', error = excluded.error, tries = excluded.tries, next_try = excluded.next_try, updated_at = excluded.updated_at`,
    taskId,
    userId,
    row?.calendar_id ?? (op.kind === 'write' ? op.want.calendarId : ''),
    googleFailure(e),
    tries,
    new Date(clock.now().getTime() + wait).toISOString(),
    nowIso(),
  );
}

export interface TaskSyncResult {
  done: number;
  failed: number;
  pending: number;
}

/** whether there is anyone to write for, or anything written to take out - the cheap test before the rest */
export function taskSyncWanted(): boolean {
  if (!gcalAvailable()) return false;
  return !!(db().get("SELECT 1 FROM google_calendar_links WHERE state = 'ok' LIMIT 1") || db().get('SELECT 1 FROM task_google_events LIMIT 1'));
}

/**
 * The calendars follow the tasks: what changed goes out, for up to `budgetMs` (at most `max` calls). Never throws -
 * what Google refused waits and is tried again later.
 */
export async function syncTaskEvents(seenOrigin?: string, budgetMs = 2500, max = 8): Promise<TaskSyncResult> {
  if (!taskSyncWanted()) return { done: 0, failed: 0, pending: 0 };
  let ops: Op[];
  try {
    ops = await work(linkOrigin(seenOrigin));
  } catch (e) {
    console.error('[task calendar] could not read what to write', e);
    return { done: 0, failed: 0, pending: 0 };
  }
  const until = Date.now() + budgetMs;
  let done = 0;
  let bad = 0;
  for (const op of ops.slice(0, max)) {
    if (Date.now() > until) break;
    try {
      await apply(op);
      done++;
    } catch (e) {
      bad++;
      console.warn('[task calendar] write failed:', googleFailure(e));
      failed(op, e);
    }
  }
  return { done, failed: bad, pending: Math.max(0, ops.length - done - bad) };
}

// ---------------- what the screen shows ----------------

/** one's tasks in one's Google calendar: where they go, how many are there, waiting, or refused */
export async function taskGoogleStatus(actor: UserRow): Promise<TaskGoogleStatus | null> {
  if (!gcalAvailable()) return null;
  const off = chosen(actor.id) === null;
  const found = off || !gcalReady(actor.id) ? null : await targetOf(actor.id);
  const target = found === 'unknown' ? null : found;
  const counts = db().get<{ written: number; failed: number }>(
    "SELECT sum(CASE WHEN state = 'written' THEN 1 ELSE 0 END) AS written, sum(CASE WHEN state = 'error' THEN 1 ELSE 0 END) AS failed FROM task_google_events WHERE user_id = ?",
    actor.id,
  );
  let waiting = 0;
  if (target) {
    try {
      waiting = (await work(linkOrigin(), actor.id)).length;
    } catch {
      waiting = 0;
    }
  }
  const status: TaskGoogleStatus = {
    on: !off,
    calendarId: target?.calendarId ?? null,
    name: target?.name ?? '',
    main: chosen(actor.id) === undefined,
    written: counts?.written ?? 0,
    waiting,
    failed: counts?.failed ?? 0,
  };
  // the commander: who on the staff has connected - the tasks of the others cannot reach their calendars yet
  if (actor.role === 'commander') {
    const people = db().all<{ id: number; display_name: string; ok: number | null; off: string | null }>(
      `SELECT u.id, u.display_name, (l.state = 'ok') AS ok, tg.calendar_id AS off FROM users u
       LEFT JOIN google_calendar_links l ON l.user_id = u.id
       LEFT JOIN task_google_targets tg ON tg.user_id = u.id
       WHERE u.active = 1 ORDER BY u.display_name`,
    );
    status.people = {
      total: people.length,
      connected: people.filter((p) => p.ok && p.off !== '').length,
      missing: people.filter((p) => !p.ok).map((p) => getUserRow(p.id)?.display_name ?? p.display_name),
    };
  }
  return status;
}
