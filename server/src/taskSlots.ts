// A task someone else gives you, in your own calendar: once you chose your personal Google calendar for it (and how
// long a block), a task given to you by another person - made for you, or passed to you - gets a time to work on it
// before its deadline, put into that calendar with the task and its deadline, and you are told when.
//
// The time is the first free one from now to the deadline, in working hours (Sunday to Thursday 08:00-21:00,
// Friday to 13:00): free of what you are in in the course's calendars - the events you are in charge of or invited
// to, and the staff's meetings - of your personal calendar's own events, and of the other tasks' blocks. It is
// placed while the request that gave the task is answered (a few seconds at most); one left waiting - Google slow,
// or out of reach - goes on the next request that gives or moves a task. A task passed on, cancelled or deleted
// takes its block out of the calendar again.

import { z } from 'zod';
import { addDays, localDateKey, localTime, shortDate, weekdayName, zonedToUtc } from '../../shared/dates';
import { getUserRow, type UserRow } from './auth';
import { badRequest, clock, nowIso, tz } from './core';
import { db } from './db';
import { busyInCalendar, gcalReady, googleFailure, removeOwnEvent, taskSlotGoogleId, writableCalendars, writeOwnEvent } from './gcalSync';
import { notify } from './journal';
import { classify } from './plans';
import { listEventsFor } from './schedule';
import { slotTarget } from './taskSlotQueue';

export { queueTaskSlot, slotTarget } from './taskSlotQueue';

const MIN = 60_000;
const STEP = 15 * MIN;
/** the block's length, in minutes, as one may choose it */
export const SLOT_MINUTES = [30, 45, 60, 90, 120] as const;
/** working hours by the day of the week (0: Sunday): none on Saturday */
export const WORK_HOURS: Record<number, [string, string] | null> = { 0: ['08:00', '21:00'], 1: ['08:00', '21:00'], 2: ['08:00', '21:00'], 3: ['08:00', '21:00'], 4: ['08:00', '21:00'], 5: ['08:00', '13:00'], 6: null };
/** how many times a block is tried before it is given up and said so */
const TRIES = 4;

export interface Busy {
  start: number;
  end: number;
}

// ---------------- the time ----------------

const dayOf = (key: string) => new Date(`${key}T12:00:00Z`).getUTCDay();
const ceilStep = (t: number) => Math.ceil(t / STEP) * STEP;

/**
 * The first free time of `minutes` between `from` and `until`, in working hours (in the course's time zone): none
 * free of everything that is busy - null. Its start on the quarter hour.
 */
export function findSlot(busy: Busy[], o: { from: number; until: number; minutes: number; zone: string }): Busy | null {
  const len = o.minutes * MIN;
  const sorted = [...busy].sort((a, b) => a.start - b.start);
  const last = localDateKey(new Date(o.until), o.zone);
  for (let day = localDateKey(new Date(o.from), o.zone), n = 0; day <= last && n < 120; day = addDays(day, 1), n++) {
    const hours = WORK_HOURS[dayOf(day)];
    if (!hours) continue;
    const dayEnd = Math.min(zonedToUtc(day, hours[1], o.zone).getTime(), o.until);
    let t = ceilStep(Math.max(o.from, zonedToUtc(day, hours[0], o.zone).getTime()));
    while (t + len <= dayEnd) {
      const clash = sorted.find((b) => b.start < t + len && b.end > t);
      if (!clash) return { start: t, end: t + len };
      t = ceilStep(Math.max(t + STEP, clash.end));
    }
  }
  return null;
}

// ---------------- one's calendar for it ----------------

export const slotTargetSchema = z.object({
  calendarId: z.string().trim().max(300).nullable(),
  minutes: z
    .number()
    .int()
    .refine((m) => (SLOT_MINUTES as readonly number[]).includes(m), 'אורך לא תקין')
    .optional()
    .default(60),
});

/** one's personal calendar for the tasks others give - one of one's own Google calendars; null: none */
export async function setSlotTarget(actor: UserRow, raw: unknown): Promise<void> {
  const p = slotTargetSchema.parse(raw);
  if (!p.calendarId) {
    db().run('DELETE FROM task_slot_targets WHERE user_id = ?', actor.id);
    return;
  }
  const cal = (await writableCalendars(actor.id, true)).find((c) => c.id === p.calendarId);
  if (!cal) throw badRequest('היומן לא נמצא בין יומני ה-Google שלך שאפשר לכתוב אליהם');
  db().run(
    `INSERT INTO task_slot_targets(user_id, calendar_id, calendar_name, minutes, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET calendar_id = excluded.calendar_id, calendar_name = excluded.calendar_name, minutes = excluded.minutes, updated_at = excluded.updated_at`,
    actor.id,
    cal.id,
    cal.summary,
    p.minutes,
    nowIso(),
  );
}

// ---------------- a task given ----------------

interface SlotRow {
  task_id: number;
  user_id: number;
  calendar_id: string | null;
  start_at: string | null;
  end_at: string | null;
  state: 'pending' | 'written' | 'none' | 'failed';
  tries: number;
}

interface TaskRow {
  id: number;
  title: string;
  deadline: string;
  status: string;
  owner_id: number;
  created_by: number;
}

const when = (iso: string | number) => {
  const d = new Date(iso);
  const day = localDateKey(d, tz());
  return `${weekdayName(day)} ${shortDate(day)} ${localTime(d, tz())}`;
};

/** what one is in, between two moments: the course's events one is in charge of or invited to, the staff's meetings, one's own */
function busyInCourse(user: UserRow, from: Date, to: Date): Busy[] {
  const zone = tz();
  return listEventsFor(user, localDateKey(from, zone), localDateKey(to, zone))
    .filter((e) => !e.allDay && !e.cancelled && e.transparency !== 'transparent')
    .filter(
      (e) =>
        e.ownerId === user.id ||
        (e.calendar === 'personal' && e.createdBy === user.id) ||
        !!e.guests?.some((g) => g.userId === user.id && g.response !== 'declined') ||
        classify(e.title) === 'staff',
    )
    .map((e) => {
      const start = zonedToUtc(e.date, e.startTime, zone).getTime();
      let end = e.endTime ? zonedToUtc(e.endDate ?? e.date, e.endTime, zone).getTime() : start + 60 * MIN;
      if (end <= start) end += 24 * 60 * MIN;
      return { start, end };
    });
}

/** the blocks already given to one's other tasks */
function otherBlocks(userId: number, taskId: number): Busy[] {
  return db()
    .all<{ start_at: string; end_at: string }>("SELECT start_at, end_at FROM task_slots WHERE user_id = ? AND task_id <> ? AND state = 'written' AND start_at IS NOT NULL", userId, taskId)
    .map((r) => ({ start: Date.parse(r.start_at), end: Date.parse(r.end_at) }));
}

/** the block's slot is no longer: the task gone, cancelled, or now someone else's - out of the calendar */
async function takeOut(r: SlotRow): Promise<void> {
  if (r.state === 'written' && r.calendar_id && gcalReady(r.user_id)) await removeOwnEvent(r.user_id, r.calendar_id, taskSlotGoogleId(r.task_id, r.user_id));
  db().run('DELETE FROM task_slots WHERE task_id = ? AND user_id = ?', r.task_id, r.user_id);
}

async function place(r: SlotRow): Promise<void> {
  const t = db().get<TaskRow>('SELECT id, title, deadline, status, owner_id, created_by FROM tasks WHERE id = ?', r.task_id);
  const target = slotTarget(r.user_id);
  const user = getUserRow(r.user_id);
  if (!t || ['done', 'cancelled'].includes(t.status) || t.owner_id !== r.user_id || !target || !user?.active) return void db().run('DELETE FROM task_slots WHERE task_id = ? AND user_id = ?', r.task_id, r.user_id);
  if (!gcalReady(r.user_id)) {
    db().run("UPDATE task_slots SET state = 'failed', error = ?, updated_at = ? WHERE task_id = ? AND user_id = ?", 'החשבון לא מחובר ל-Google', nowIso(), r.task_id, r.user_id);
    return;
  }
  const now = clock.now().getTime();
  // a few minutes to take it in first
  const from = now + 15 * MIN;
  const until = Date.parse(t.deadline);
  const giver = getUserRow(t.created_by)?.display_name ?? '';
  const busy = [...busyInCourse(user, new Date(from), new Date(Math.max(until, from))), ...otherBlocks(r.user_id, t.id)];
  if (until > from) busy.push(...(await busyInCalendar(r.user_id, target.calendarId, new Date(from), new Date(until))));
  const slot = until > from ? findSlot(busy, { from, until, minutes: target.minutes, zone: tz() }) : null;
  if (!slot) {
    db().run("UPDATE task_slots SET state = 'none', calendar_id = NULL, start_at = NULL, end_at = NULL, error = NULL, updated_at = ? WHERE task_id = ? AND user_id = ?", nowIso(), t.id, r.user_id);
    notify([r.user_id], { type: 'task_slot', category: 'action', title: `לא נמצא זמן פנוי לעבודה על "${t.title}" לפני התג"ב`, body: `תג"ב ${when(t.deadline)} - כדאי לפנות לה זמן בלוז`, taskId: t.id });
    return;
  }
  const zone = tz();
  const iso = (ms: number) => `${localDateKey(new Date(ms), zone)}T${localTime(new Date(ms), zone)}:00`;
  await writeOwnEvent(r.user_id, target.calendarId, taskSlotGoogleId(t.id, r.user_id), {
    summary: `משימה: ${t.title} · תג"ב ${when(t.deadline)}`,
    description: [`תג"ב: ${when(t.deadline)}`, giver && `מאת: ${giver}`, 'זמן לעבודה על המשימה - נקבע לפי הלוז שלך, ממערכת ניהול הקורס'].filter(Boolean).join('\n'),
    start: { dateTime: iso(slot.start), timeZone: zone },
    end: { dateTime: iso(slot.end), timeZone: zone },
    transparency: 'opaque',
    reminders: { useDefault: true },
  });
  db().run(
    "UPDATE task_slots SET state = 'written', calendar_id = ?, start_at = ?, end_at = ?, error = NULL, updated_at = ? WHERE task_id = ? AND user_id = ?",
    target.calendarId,
    new Date(slot.start).toISOString(),
    new Date(slot.end).toISOString(),
    nowIso(),
    t.id,
    r.user_id,
  );
  const day = localDateKey(new Date(slot.start), zone);
  notify([r.user_id], {
    type: 'task_slot',
    category: 'info',
    title: `זמן לעבודה על "${t.title}": ${weekdayName(day)} ${shortDate(day)} ${localTime(new Date(slot.start), zone)}-${localTime(new Date(slot.end), zone)}`,
    body: `נכנס ל"${target.name}" · תג"ב ${when(t.deadline)}`,
    taskId: t.id,
  });
}

/**
 * The blocks waiting are placed, and those of tasks passed on, cancelled or deleted taken out - within a few seconds
 * (what is left goes on the next time). Returns how many were placed.
 */
export async function placeTaskSlots(budgetMs = 3500): Promise<number> {
  const until = Date.now() + budgetMs;
  const now = nowIso();
  const stale = db().all<SlotRow>(
    `SELECT s.* FROM task_slots s LEFT JOIN tasks t ON t.id = s.task_id
     WHERE s.state = 'written' AND (t.id IS NULL OR t.status = 'cancelled' OR t.owner_id <> s.user_id) LIMIT 10`,
  );
  for (const r of stale) {
    if (Date.now() > until) break;
    try {
      await takeOut(r);
    } catch (e) {
      console.warn('[task slots] could not take a block out:', googleFailure(e));
    }
  }
  let placed = 0;
  const waiting = db().all<SlotRow>("SELECT * FROM task_slots WHERE state = 'pending' AND (next_try IS NULL OR next_try <= ?) ORDER BY created_at LIMIT 6", now);
  for (const r of waiting) {
    if (Date.now() > until) break;
    try {
      await place(r);
      placed++;
    } catch (e) {
      const tries = r.tries + 1;
      const out = tries >= TRIES;
      db().run(
        'UPDATE task_slots SET state = ?, tries = ?, error = ?, next_try = ?, updated_at = ? WHERE task_id = ? AND user_id = ?',
        out ? 'failed' : 'pending',
        tries,
        googleFailure(e),
        new Date(clock.now().getTime() + 2 ** tries * MIN).toISOString(),
        nowIso(),
        r.task_id,
        r.user_id,
      );
      const t = out ? db().get<{ title: string }>('SELECT title FROM tasks WHERE id = ?', r.task_id) : undefined;
      if (t) notify([r.user_id], { type: 'task_slot', category: 'info', title: `לא הצלחתי להכניס את "${t.title}" ללוז האישי`, body: googleFailure(e), taskId: r.task_id });
    }
  }
  return placed;
}
