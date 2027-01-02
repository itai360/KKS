// Section 72 - automation rules that run without manual intervention:
// deadline passed -> overdue + alerts, 24h / 2h reminders, critical delay -> commander,
// recurring tasks, automatic week templates, and the learning loop (the weekly debrief - a task for
// the week's lead on its Tuesday - and the lessons an earlier cycle kept for a week or an event).

import { addDays, diffDays, HOUR, localDateKey } from '../../shared/dates';
import { commanderIds, getUserRow, type UserRow } from './auth';
import { clock, getSettings, nowIso, tz } from './core';
import { currentSlot, db } from './db';
import { learningReminders } from './debriefs';
import { morningBrief } from './digest';
import { changed, logActivity, notify, wakeSnoozed } from './journal';
import { generateRecurring } from './recurring';
import { doerIds, overseersOf, queryTasks, RELEASED } from './taskRepo';
import { releaseScheduledTasks } from './taskService';
import { applyTemplate } from './templates';
import { weeklyDebriefTasks } from './weeklyDebriefTask';
import { experienceFeedbackTasks } from './cadets';
import { ENTRY_KEEP_DAYS, ENTRY_UNSENT_KEEP_DAYS } from './entries';
import { extendRecurrences, purgeOldTrash, sendEventReminders } from './schedule';
import { forEachSlot, syncNextCourse } from './parallel';

export interface AutomationResult {
  /** tasks entered ahead whose start date came: now shown to their people, and announced */
  released: number;
  overdue: number;
  reminders24: number;
  reminders2: number;
  recurring: number;
  templates: number;
  learning: number;
  debriefTasks: number;
  feedbackTasks: number;
  briefs: number;
  eventReminders: number;
}

export function runAutomation(): AutomationResult {
  const now = clock.now();
  const nowS = now.toISOString();
  const res: AutomationResult = { released: 0, overdue: 0, reminders24: 0, reminders2: 0, recurring: 0, templates: 0, learning: 0, debriefTasks: 0, feedbackTasks: 0, briefs: 0, eventReminders: 0 };

  // 0. Tasks entered ahead reach their people on their start date (from 07:00) - before the brief of the day, so it
  // has them. Till then none of what follows is theirs: they have not heard of them.
  try {
    res.released = releaseScheduledTasks(now);
  } catch (e) {
    console.error('[automation] start dates', e);
  }

  // 1. Deadline passed -> overdue (derived status) + alerts, once per deadline.
  for (const t of queryTasks(`t.status NOT IN ('done', 'cancelled') AND t.overdue_notified = 0 AND t.deadline < ? AND ${RELEASED}`, nowS)) {
    db().tx(() => {
      db().run('UPDATE tasks SET overdue_notified = 1 WHERE id = ?', t.id);
      logActivity({ taskId: t.id, weekId: t.week_id, action: 'overdue', text: 'המשימה עברה את הדד-ליין וסומנה "באיחור"', touches: false });
      notify(doerIds(t), {
        type: 'overdue',
        category: 'exception',
        title: `המשימה "${t.title}" עברה את הדד-ליין`,
        body: 'נא לעדכן: צפוי להסתיים היום / נדרש דד-ליין חדש / קיים חסם / נדרשת החלטת מפקד',
        taskId: t.id,
      });
      const urgent = t.priority === 'critical' || t.priority === 'high';
      // the commander overseeing it (בבקרה) hears it went late - whose it is, not what to do (an urgent one
      // reaches every commander below)
      if (!urgent) notify(overseersOf(t), { type: 'overdue', category: 'info', title: `המשימה "${t.title}" עברה את הדד-ליין`, body: `אחראי: ${t.owner_name}`, taskId: t.id });
      if (urgent) {
        notify(commanderIds(), {
          type: 'critical_overdue',
          category: 'exception',
          title: `משימה ${t.priority === 'critical' ? 'קריטית' : 'בעדיפות גבוהה'} באיחור: "${t.title}"`,
          body: `אחראי: ${t.owner_name}`,
          taskId: t.id,
        });
      }
    });
    res.overdue++;
  }

  // 2. 24 hours before the deadline.
  const in24 = new Date(now.getTime() + 24 * HOUR).toISOString();
  for (const t of queryTasks(`t.status NOT IN ('done', 'cancelled') AND t.reminded_24h = 0 AND t.deadline >= ? AND t.deadline <= ? AND ${RELEASED}`, nowS, in24)) {
    db().tx(() => {
      db().run('UPDATE tasks SET reminded_24h = 1 WHERE id = ?', t.id);
      notify(doerIds(t), { type: 'reminder_24h', category: 'action', title: `נותרו 24 שעות לסיום המשימה "${t.title}"`, taskId: t.id });
    });
    res.reminders24++;
  }

  // 3. Two hours before - high and critical only.
  const in2 = new Date(now.getTime() + 2 * HOUR).toISOString();
  for (const t of queryTasks(
    `t.status NOT IN ('done', 'cancelled') AND t.reminded_2h = 0 AND t.priority IN ('high', 'critical') AND t.deadline >= ? AND t.deadline <= ? AND ${RELEASED}`,
    nowS,
    in2,
  )) {
    db().tx(() => {
      db().run('UPDATE tasks SET reminded_2h = 1 WHERE id = ?', t.id);
      notify(doerIds(t), { type: 'reminder_2h', category: 'action', title: `נותרו שעתיים לסיום המשימה "${t.title}"`, taskId: t.id });
    });
    res.reminders2++;
  }

  // a course opened beside the current one (parallel.ts) - the next cycle, being prepared: the reminders of its
  // tasks go out from the first; the tasks the system makes by itself (recurring, templates, debriefs, feedback)
  // only from the day it starts, so the current course's routine is not made twice
  const beside = !!currentSlot();
  const today = localDateKey(now, tz());
  const start = getSettings().startDate;
  const working = !beside || (!!start && start <= today);

  // 4. Recurring tasks for today.
  if (working) res.recurring = generateRecurring(today);

  // 5. "A new week opens -> its templates are created automatically".
  const templates = db().all<{ id: number; auto_apply_days_before: number; created_by: number | null }>(
    'SELECT id, auto_apply_days_before, created_by FROM templates WHERE auto_apply_days_before IS NOT NULL',
  );
  if (working && templates.length) {
    const weeks = db().all<{ id: number; start_date: string; end_date: string }>(
      "SELECT id, start_date, end_date FROM weeks WHERE status <> 'closed' AND end_date >= ? AND start_date <= ?",
      today,
      addDays(today, 60),
    );
    for (const tpl of templates) {
      const actor: UserRow | undefined =
        (tpl.created_by ? getUserRow(tpl.created_by) : undefined) ?? (commanderIds()[0] ? getUserRow(commanderIds()[0]) : undefined);
      if (!actor) continue;
      for (const w of weeks) {
        if (diffDays(w.start_date, today) > tpl.auto_apply_days_before) continue;
        if (db().get('SELECT 1 FROM week_templates WHERE week_id = ? AND template_id = ?', w.id, tpl.id)) continue;
        try {
          res.templates += applyTemplate(actor, tpl.id, { weekId: w.id }, { automatic: true }).length;
        } catch (e) {
          console.error('[automation] template', tpl.id, 'week', w.id, e);
          db().run('INSERT OR IGNORE INTO week_templates(week_id, template_id, applied_at) VALUES (?, ?, ?)', w.id, tpl.id, nowIso());
        }
      }
    }
  }

  // 6. The learning loop: the weekly debrief, and the lessons an earlier cycle kept.
  try {
    if (working) res.learning = learningReminders(now);
  } catch (e) {
    console.error('[automation] learning', e);
  }

  // 6b. The week's lead gets the weekly debrief as a task on the week's Tuesday at 10:00, due the next Tuesday at 12:00.
  try {
    if (working) res.debriefTasks = weeklyDebriefTasks(now);
  } catch (e) {
    console.error('[automation] debrief tasks', e);
  }

  // 6c. A mentor gets the feedback task of an experience a week before it ends.
  try {
    if (working) res.feedbackTasks = experienceFeedbackTasks(now);
  } catch (e) {
    console.error('[automation] feedback tasks', e);
  }

  // the brief of the day and the notifications themselves are the current course's

  // 7. The morning brief, once a day from 07:00.
  try {
    if (!beside) res.briefs = morningBrief(now);
  } catch (e) {
    console.error('[automation] brief', e);
  }

  // 8. Notifications put off until now come back.
  try {
    if (!beside) wakeSnoozed(nowS);
  } catch (e) {
    console.error('[automation] snoozed', e);
  }

  // 9. The calendar's reminders: "in 30 minutes" to the people in an event (Google Calendar's notifications).
  try {
    res.eventReminders = db().tx(() => sendEventReminders(now));
  } catch (e) {
    console.error('[automation] event reminders', e);
  }

  if (res.overdue || res.reminders24 || res.reminders2 || res.recurring || res.templates) changed('tasks', 'weeks');
  housekeeping(now);
  // and each course opened beside this one, its turn
  if (!beside) {
    try { syncNextCourse(); } catch (e) { console.error('[automation] course carryover', e); }
    forEachSlot(() => void runAutomation());
  }
  return res;
}

const READ_NOTIFICATIONS_DAYS = 60;
const ALL_NOTIFICATIONS_DAYS = 120;

/**
 * Once a day: what only piles up goes - ended sessions, notifications read
 * over two months ago (any over four), expired login locks. Keeps the
 * database (saved whole on every change in the serverless deployment) small.
 */
const housekeptOn = new Map<number, string>();
export function housekeeping(now: Date): number {
  // the day is remembered in memory, for each course: the database changes only when something is removed
  const today = localDateKey(now, tz());
  const course = currentSlot()?.id ?? 0;
  if (housekeptOn.get(course) === today) return 0;
  housekeptOn.set(course, today);
  const ago = (days: number) => new Date(now.getTime() - days * 24 * HOUR).toISOString();
  let removed = 0;
  db().tx(() => {
    removed += db().run('DELETE FROM sessions WHERE expires_at < ?', now.toISOString()).changes;
    removed += db().run('DELETE FROM notifications WHERE read_at IS NOT NULL AND created_at < ?', ago(READ_NOTIFICATIONS_DAYS)).changes;
    removed += db().run('DELETE FROM notifications WHERE created_at < ?', ago(ALL_NOTIFICATIONS_DAYS)).changes;
    removed += db().run('DELETE FROM login_lockouts WHERE until < ?', now.getTime()).changes;
    // reminders and briefs sent once: their marks outlive what they were about
    removed += db().run('DELETE FROM automation_marks WHERE at < ?', ago(READ_NOTIFICATIONS_DAYS)).changes;
    // a visitor's details: a week after they were sent to the base, a month after they were written if never sent
    removed += db().run(
      "DELETE FROM entry_requests WHERE (status = 'sent' AND sent_at < ?) OR (status <> 'sent' AND created_at < ?)",
      ago(ENTRY_KEEP_DAYS),
      ago(ENTRY_UNSENT_KEEP_DAYS),
    ).changes;
    // reminders sent for events long over
    removed += db().run('DELETE FROM event_reminders_sent WHERE starts_at < ?', ago(READ_NOTIFICATIONS_DAYS)).changes;
  });
  // the calendar: what waited in the trash 30 days goes, and each repeating series grows a day ahead
  try {
    removed += purgeOldTrash(now);
    extendRecurrences();
  } catch (e) {
    console.error('[automation] calendar housekeeping', e);
  }
  return removed;
}

let timer: NodeJS.Timeout | null = null;

export function startScheduler(intervalMs = 60_000): void {
  const tick = () => {
    try {
      runAutomation();
    } catch (e) {
      console.error('[automation] failed', e);
    }
    // each one's tasks in their Google calendar follow (taskGoogle.ts)
    void import('./taskGoogle').then((m) => m.syncTaskEvents()).catch((e) => console.error('[task calendar]', e));
    // what was typed into the course's grade sheet since (gradeLive.ts)
    void import('./gradeLive').then((m) => m.lookAtGradeSheet(45_000)).catch((e) => console.error('[grade sheet live]', e));
    // the שבצ״ק table in Google, by the absences now (rosterSheet.ts)
    void import('./rosterSheet').then((m) => m.lookAtRosterSheet(45_000)).catch((e) => console.error('[roster sheet]', e));
    // Friday, the company going out: the hours at the exit (it reads the planning calendar - exitHours.ts)
    void import('./exitHours').then((m) => m.fridayExitHours(clock.now())).catch((e) => console.error('[exit hours]', e));
  };
  tick();
  timer = setInterval(tick, intervalMs);
  timer.unref?.();
}

export function stopScheduler(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
