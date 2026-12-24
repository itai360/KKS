// Course weeks: timeline (37), opening (38), readiness (14, 76), closing (54-56).

import { z } from 'zod';
import { courseWeeksWithin } from '../../shared/sort';
import { CARRY_ACTIONS, isOpenStatus, LESSON_KINDS } from '../../shared/constants';
import { addDays, isDateKey, localDateKey, localTime, zonedIso } from '../../shared/dates';
import { readinessPct } from '../../shared/taskLogic';
import type { CloseCheck, DomainReadiness, Lesson, PlansCr, WeekRenumber, Week, WeekDetail } from '../../shared/types';
import { commanderIds, getUserRow, type UserRow } from './auth';
import { badRequest, clock, forbidden, getSettings, notFound, nowIso, patchSchema, tz, updateSettings } from './core';
import { currentSlot, db, homeDb } from './db';
import { changed, logActivity, notify } from './journal';
import { listEvents } from './schedule';
import { listExperiences } from './cadets';
import { listDebriefs } from './debriefs';
import { STAFF_PREP_WEEKS, staffPrepWeeks, type StaffPrep } from './staffPrep';
import { isCommander, mustTaskRow, visibleTasks } from './taskRepo';
import { createTasks, isoDateTime } from './taskService';
import { applyTemplate, listTemplates } from './templates';
import { followWeekLead } from './weeklyDebriefTask';
import { may } from './abilities';
import { inferWeekNumber, weekNumbering, numberOn, renamedWeek, calendarWeekNumber } from './weekNumbering';
export { inferWeekNumber, weekNumbering, numberOn, renamedWeek, calendarWeekNumber } from './weekNumbering';

interface WeekRow {
  id: number;
  number: number;
  name: string;
  topic: string;
  goals: string;
  start_date: string;
  end_date: string;
  lead_id: number | null;
  weekend_in: number;
  lead_name: string | null;
  status: Week['status'];
  approved_at: string | null;
  approved_by_name: string | null;
  plans_reviewed_at: string | null;
  plans_reviewed_by_name: string | null;
  plans_cr_reviewer: number | null;
  plans_cr_reviewer_name: string | null;
  plans_cr_at: string | null;
  plans_cr_notes: string;
  closed_at: string | null;
  total_tasks: number;
  done_tasks: number;
  overdue_tasks: number;
}

// Readiness counts preparation tasks; routine recurring tasks are excluded.
const WEEK_BASE = `
SELECT w.*, u.display_name AS lead_name, a.display_name AS approved_by_name, pr.display_name AS plans_reviewed_by_name, cr.display_name AS plans_cr_reviewer_name,
  (SELECT count(*) FROM tasks t WHERE t.week_id = w.id AND t.status <> 'cancelled' AND t.recurring_rule_id IS NULL) AS total_tasks,
  (SELECT count(*) FROM tasks t WHERE t.week_id = w.id AND t.status = 'done' AND t.recurring_rule_id IS NULL) AS done_tasks,
  (SELECT count(*) FROM tasks t WHERE t.week_id = w.id AND t.status NOT IN ('done', 'cancelled') AND t.deadline < ?) AS overdue_tasks
FROM weeks w
LEFT JOIN users u ON u.id = w.lead_id
LEFT JOIN users a ON a.id = w.approved_by
LEFT JOIN users pr ON pr.id = w.plans_reviewed_by
LEFT JOIN users cr ON cr.id = w.plans_cr_reviewer
`;

/** the CR of the week's plans - null before anything of it. No one goes over their own: a reviewer who was made the
 *  week's lead since is not its reviewer any more */
function plansCrOf(r: WeekRow): PlansCr | null {
  const own = !r.plans_cr_at && r.plans_cr_reviewer !== null && r.plans_cr_reviewer === r.lead_id;
  const reviewerId = own ? null : r.plans_cr_reviewer;
  if (!reviewerId && !r.plans_cr_at && !r.plans_cr_notes) return null;
  return { reviewerId, reviewerName: own ? null : r.plans_cr_reviewer_name, at: r.plans_cr_at, notes: r.plans_cr_notes };
}

function toWeek(r: WeekRow, prep: Map<number, StaffPrep>): Week {
  const p = prep.get(r.id);
  return {
    id: r.id,
    number: r.number,
    name: r.name,
    topic: r.topic,
    goals: r.goals,
    startDate: r.start_date,
    endDate: r.end_date,
    leadId: r.lead_id,
    leadName: r.lead_name,
    weekendIn: !!r.weekend_in,
    status: r.status,
    approvedAt: r.approved_at,
    approvedByName: r.approved_by_name,
    plansReviewed: r.plans_reviewed_at ? { at: r.plans_reviewed_at, byName: r.plans_reviewed_by_name } : null,
    plansCr: plansCrOf(r),
    closedAt: r.closed_at,
    totalTasks: r.total_tasks,
    doneTasks: r.done_tasks,
    overdueTasks: r.overdue_tasks,
    readiness: readinessPct(r.done_tasks, r.total_tasks),
    staffPrep: p ? { index: p.index, of: STAFF_PREP_WEEKS } : null,
  };
}

export function listWeeks(where = '1=1', ...params: (string | number)[]): Week[] {
  const rows = db().all<WeekRow>(`${WEEK_BASE} WHERE ${where} ORDER BY w.start_date, w.id`, nowIso(), ...params);
  const prep = rows.length ? staffPrepWeeks() : new Map<number, StaffPrep>();
  return rows.map((r) => toWeek(r, prep));
}

/** Planning uses the actual course period; historic/continuation weeks remain addressable separately. */
export function listCourseWeeks(): Week[] {
  return courseWeeksWithin(listWeeks(), getSettings());
}

export function getCourseWeek(id: number): Week {
  const week = listCourseWeeks().find(w => w.id === id);
  if (!week) throw notFound('השבוע אינו חלק מתקופת הקורס');
  return week;
}

export function getWeek(id: number): Week {
  const w = listWeeks('w.id = ?', id)[0];
  if (!w) throw notFound('השבוע לא נמצא');
  return w;
}

export function weekContaining(dateKey: string): Week | null {
  return listWeeks('w.start_date <= ? AND w.end_date >= ?', dateKey, dateKey)[0] ?? null;
}

export function nextWeekAfter(w: Pick<Week, 'startDate' | 'id'>): Week | null {
  return listCourseWeeks().find(next => next.startDate > w.startDate && next.id !== w.id) ?? null;
}

export function domainReadiness(where: string, ...params: (string | number)[]): DomainReadiness[] {
  const rows = db().all<{ domain: string; total: number; done: number }>(
    `SELECT CASE WHEN t.domain = '' THEN 'ללא תחום' ELSE t.domain END AS domain,
       count(*) AS total, sum(CASE WHEN t.status = 'done' THEN 1 ELSE 0 END) AS done
     FROM tasks t WHERE t.status <> 'cancelled' AND t.recurring_rule_id IS NULL AND ${where}
     GROUP BY 1 ORDER BY total DESC`,
    ...params,
  );
  return rows.map((r) => ({ domain: r.domain, total: r.total, done: r.done, readiness: readinessPct(r.done, r.total) }));
}

/** the commander, the week's lead - or the staff, where the commander lets them manage the weeks */
const canManage = (actor: UserRow, w: Pick<Week, 'leadId'>) => may(actor, 'weeks') || w.leadId === actor.id;

export const weekSchema = z.object({
  number: z.number().int().min(0).max(100).optional(),
  name: z.string().trim().min(1, 'חובה לתת שם לשבוע').max(80),
  topic: z.string().max(200).optional().default(''),
  goals: z.string().max(4000).optional().default(''),
  startDate: z.string().refine(isDateKey, 'תאריך לא תקין'),
  endDate: z.string().refine(isDateKey, 'תאריך לא תקין'),
  leadId: z.number().int().positive().nullable().optional().default(null),
  /** the company stays in for the weekend at its end (סגירת שבת) - by default it goes out */
  weekendIn: z.boolean().optional().default(false),
});

function checkLead(id: number | null | undefined): void {
  if (!id) return;
  const u = getUserRow(id);
  if (!u || !u.active) throw badRequest('האחראי שנבחר אינו פעיל');
}


export function createWeek(actor: UserRow, raw: z.input<typeof weekSchema>): number {
  const w = weekSchema.parse(raw);
  if (w.endDate < w.startDate) throw badRequest('תאריך הסיום לפני תאריך ההתחלה');
  checkLead(w.leadId);
  const number = w.number ?? inferWeekNumber(w.startDate);
  const id = db().tx(() => {
    const id = db().run(
      'INSERT INTO weeks(number, name, topic, goals, start_date, end_date, lead_id, weekend_in, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      number,
      w.name,
      w.topic,
      w.goals,
      w.startDate,
      w.endDate,
      w.leadId,
      w.weekendIn ? 1 : 0,
      nowIso(),
    ).id;
    logActivity({ weekId: id, userId: actor.id, action: 'week_created', text: `${actor.display_name} יצר את ${w.name}` });
    // Tasks already due inside the new week's dates are attached to it.
    db().run(
      'UPDATE tasks SET week_id = ? WHERE week_id IS NULL AND deadline >= ? AND deadline < ?',
      id,
      zonedIso(w.startDate, '00:00', tz()),
      zonedIso(addDays(w.endDate, 1), '00:00', tz()),
    );
    return id;
  });
  if (w.leadId) notifyLead(actor, id, w.leadId, w.name);
  changed('weeks', 'tasks');
  return id;
}

function notifyLead(actor: UserRow, weekId: number, leadId: number, name: string): void {
  notify([leadId], { type: 'week_lead', category: 'action', title: `מונית לאחראי על ${name}`, link: `/weeks/${weekId}` }, actor.id);
}

/**
 * The weeks whose number is not their dates' in the calendar, and what it is - by the way this course numbers
 * them, or (a course opened beside the current one, its weeks copied before) the current course's way; asked
 * for, by the calendar's own numbers. None when the course numbers its weeks its own way (1, 2, 3).
 */
export function renumberPlan(byCalendar = false): WeekRenumber {
  const numbering = weekNumbering() ?? (currentSlot() ? weekNumbering(homeDb()) : null) ?? (byCalendar ? { rule: calendarWeekNumber, offset: 0 } : null);
  if (!numbering) return { changes: [] };
  const weeks = db().all<{ id: number; number: number; name: string; start_date: string }>('SELECT id, number, name, start_date FROM weeks ORDER BY start_date, number');
  return {
    changes: weeks
      .map((w) => {
        const to = numberOn(numbering, w.start_date);
        return { id: w.id, name: w.name, startDate: w.start_date, from: w.number, to, newName: String(renamedWeek(w.name, w.number, to)) };
      })
      .filter((c) => c.from !== c.to),
  };
}

/** each week the number of its dates in the calendar (renumberPlan) */
export function renumberWeeks(actor: UserRow, byCalendar = false): number {
  if (!may(actor, 'weeks')) throw forbidden('את מספרי השבועות מעדכנים מפקד הקורס או מי שהוא הרשה');
  const { changes } = renumberPlan(byCalendar);
  if (!changes.length) return 0;
  db().tx(() => {
    for (const c of changes) db().run('UPDATE weeks SET number = ?, name = ? WHERE id = ?', c.to, c.newName, c.id);
    logActivity({ userId: actor.id, action: 'week_updated', text: `${actor.display_name} עדכן את מספרי ${changes.length === 1 ? 'שבוע אחד' : `${changes.length} שבועות`} לפי התאריכים שלהם ביומן` });
  });
  changed('weeks', 'tasks');
  return changes.length;
}

export function updateWeek(actor: UserRow, id: number, raw: Partial<z.input<typeof weekSchema>>): void {
  const cur = getWeek(id);
  if (!canManage(actor, cur)) throw forbidden();
  const patch = patchSchema(weekSchema).parse(raw);
  // The lead may update goals/topic; dates, name and lead belong to the commander (and the staff he lets).
  if (!may(actor, 'weeks') && (patch.startDate || patch.endDate || patch.leadId !== undefined || patch.name || patch.number !== undefined || patch.weekendIn !== undefined)) {
    throw forbidden('רק מפקד הקורס יכול לשנות תאריכים, שם ואחראי');
  }
  checkLead(patch.leadId);
  const next = { ...cur, ...patch };
  if ((patch.endDate ?? cur.endDate) < (patch.startDate ?? cur.startDate)) throw badRequest('תאריך הסיום לפני תאריך ההתחלה');
  // moved to other dates in a course numbered by the calendar: the number of its new dates (and in its name)
  if (patch.startDate && patch.startDate !== cur.startDate && patch.number === undefined) {
    const numbering = weekNumbering();
    if (numbering && cur.number === numberOn(numbering, cur.startDate)) {
      next.number = numberOn(numbering, patch.startDate);
      if (patch.name === undefined) next.name = String(renamedWeek(cur.name, cur.number, next.number));
    }
  }
  db().tx(() => {
    db().run(
      'UPDATE weeks SET number = ?, name = ?, topic = ?, goals = ?, start_date = ?, end_date = ?, lead_id = ?, weekend_in = ? WHERE id = ?',
      next.number,
      next.name,
      next.topic,
      next.goals,
      next.startDate,
      next.endDate,
      patch.leadId !== undefined ? patch.leadId : cur.leadId,
      (patch.weekendIn ?? cur.weekendIn) ? 1 : 0,
      id,
    );
    logActivity({ weekId: id, userId: actor.id, action: 'week_updated', text: `${actor.display_name} עדכן את פרטי ${next.name}` });
  });
  if (patch.leadId && patch.leadId !== cur.leadId) {
    notifyLead(actor, id, patch.leadId, next.name);
    followWeekLead(actor, id, patch.leadId);
  }
  changed('weeks', 'tasks');
}

export function deleteWeek(id: number): void {
  getWeek(id);
  db().run('DELETE FROM weeks WHERE id = ?', id);
  changed('weeks', 'tasks');
}

export const generateSchema = z.object({
  startDate: z.string().refine(isDateKey, 'תאריך לא תקין'),
  count: z.number().int().min(1).max(30),
  names: z.array(z.string().trim().max(80)).optional().default([]),
  leadIds: z.array(z.number().int().positive().nullable()).optional().default([]),
});

/** Section 36: create the list of course weeks in one go. */
export function generateWeeks(actor: UserRow, raw: z.input<typeof generateSchema>): number[] {
  const g = generateSchema.parse(raw);
  const base = db().get<{ n: number | null }>('SELECT max(number) AS n FROM weeks')?.n ?? 0;
  const numbering = weekNumbering();
  const existing = listCourseWeeks();
  const ids: number[] = [];
  db().tx(() => {
    for (let i = 0; i < g.count; i++) {
      const start = addDays(g.startDate, i * 7);
      const number = numbering ? numberOn(numbering, start) : base + i + 1;
      ids.push(
        createWeek(actor, {
          number,
          name: g.names[i] || `שבוע ${number}`,
          startDate: start,
          endDate: addDays(start, 6),
          leadId: g.leadIds[i] ?? null,
        }),
      );
    }
    const s = getSettings();
    const last = addDays(g.startDate, g.count * 7 - 1);
    const firstKnown = s.startDate ?? existing[0]?.startDate;
    const lastKnown = s.endDate ?? existing.at(-1)?.endDate;
    updateSettings({
      startDate: firstKnown && firstKnown < g.startDate ? firstKnown : g.startDate,
      endDate: lastKnown && lastKnown > last ? lastKnown : last,
    });
  });
  changed('settings', 'weeks');
  return ids;
}

function listLessons(weekId: number): Lesson[] {
  return db()
    .all<{
      id: number;
      week_id: number;
      kind: Lesson['kind'];
      body: string;
      created_by: number;
      created_by_name: string;
      task_id: number | null;
      task_title: string | null;
      created_at: string;
    }>(
      `SELECT l.*, u.display_name AS created_by_name, t.title AS task_title FROM lessons l
       JOIN users u ON u.id = l.created_by LEFT JOIN tasks t ON t.id = l.task_id
       WHERE l.week_id = ? ORDER BY l.created_at`,
      weekId,
    )
    .map((l) => ({
      id: l.id,
      weekId: l.week_id,
      kind: l.kind,
      body: l.body,
      createdBy: l.created_by,
      createdByName: l.created_by_name,
      taskId: l.task_id,
      taskTitle: l.task_title,
      createdAt: l.created_at,
    }));
}

export function weekDetail(actor: UserRow, id: number): WeekDetail {
  const week = getWeek(id);
  const next = nextWeekAfter(week);
  return {
    week,
    byDomain: domainReadiness('t.week_id = ?', id),
    tasks: visibleTasks(actor, 't.week_id = ?', id),
    events: listEvents(week.startDate, week.endDate),
    lessons: listLessons(id),
    checklistTemplates: listTemplates('week'),
    appliedTemplateIds: db()
      .all<{ template_id: number }>('SELECT template_id FROM week_templates WHERE week_id = ?', id)
      .map((r) => r.template_id),
    nextWeek: next ? { id: next.id, name: next.name, startDate: next.startDate } : null,
    debriefs: listDebriefs(actor, { weekId: id }),
    debriefNotesWaiting: db().get<{ n: number }>('SELECT count(*) AS n FROM debrief_contributions WHERE week_id = ?', id)!.n,
    experiences: listExperiences(actor, { weekId: id }),
  };
}

export const openWeekSchema = z.object({
  templateId: z.number().int().positive().optional(),
  itemIndexes: z.array(z.number().int().min(0)).optional(),
  owners: z.record(z.string(), z.number().int().positive()).optional(),
});

/** Section 38: "פתיחת שבוע" - optional checklist items become tasks. */
export function openWeek(actor: UserRow, id: number, raw: z.input<typeof openWeekSchema>): number[] {
  const w = getWeek(id);
  if (!canManage(actor, w)) throw forbidden('רק מפקד הקורס או המפק"צ האחראי יכולים לפתוח את השבוע');
  const input = openWeekSchema.parse(raw);
  let created: number[] = [];
  db().tx(() => {
    if (input.templateId) {
      created = applyTemplate(actor, input.templateId, { weekId: id, itemIndexes: input.itemIndexes, owners: input.owners }, { trusted: true });
    }
    if (w.status === 'planning') db().run("UPDATE weeks SET status = 'open' WHERE id = ?", id);
    logActivity({ weekId: id, userId: actor.id, action: 'week_opened', text: `${actor.display_name} ביצע פתיחת שבוע ל${w.name}${created.length ? ` ונפתחו ${created.length} משימות` : ''}` });
  });
  changed('weeks', 'tasks');
  return created;
}

/** Section 53: the commander approves the coming week. */
export function approveWeek(actor: UserRow, id: number): void {
  const w = getWeek(id);
  db().tx(() => {
    db().run('UPDATE weeks SET approved_at = ?, approved_by = ? WHERE id = ?', nowIso(), actor.id, id);
    logActivity({ weekId: id, userId: actor.id, action: 'week_approved', text: `${actor.display_name} אישר את ${w.name} (מוכנות ${w.readiness}%)` });
    if (w.leadId) notify([w.leadId], { type: 'week_approved', category: 'info', title: `${w.name} אושר על ידי מפקד הקורס`, link: `/weeks/${id}` }, actor.id);
  });
  changed('weeks');
}

export function closeCheck(actor: UserRow, id: number): CloseCheck {
  const w = getWeek(id);
  const tasks = visibleTasks(actor, 't.week_id = ?', id).filter((t) => isOpenStatus(t.status));
  const next = nextWeekAfter(w);
  return {
    overdue: tasks.filter((t) => t.overdue),
    open: tasks.filter((t) => !t.overdue),
    blocked: tasks.filter((t) => t.status === 'waiting'),
    lessonsCount: db().get<{ n: number }>('SELECT count(*) AS n FROM lessons WHERE week_id = ?', id)!.n,
    nextWeek: next ? { id: next.id, name: next.name, startDate: next.startDate } : null,
  };
}

export const closeSchema = z.object({
  decisions: z
    .array(
      z.object({
        taskId: z.number().int().positive(),
        action: z.enum(CARRY_ACTIONS),
        newDeadline: isoDateTime.optional(),
        reason: z.string().trim().max(500).optional(),
      }),
    )
    .default([]),
});

/** Sections 54-55: close the week, deciding what happens to each unfinished task. */
export function closeWeek(actor: UserRow, id: number, raw: z.input<typeof closeSchema>): void {
  const w = getWeek(id);
  if (!canManage(actor, w)) throw forbidden('רק מפקד הקורס או המפק"צ האחראי יכולים לסגור את השבוע');
  if (w.status === 'closed') throw badRequest('השבוע כבר נסגר');
  const { decisions } = closeSchema.parse(raw);
  const next = nextWeekAfter(w);
  const now = clock.now();
  db().tx(() => {
    for (const d of decisions) {
      const t = mustTaskRow(d.taskId);
      if (t.week_id !== id || !isOpenStatus(t.status)) continue;
      if (d.action === 'move') {
        // a week after the deadline (or after today, when already late), at its hour of the day
        const base = new Date(Math.max(Date.parse(t.deadline), now.getTime()));
        const newDeadline = d.newDeadline ?? zonedIso(addDays(localDateKey(base, tz()), 7), localTime(t.deadline, tz()), tz());
        db().run(
          'UPDATE tasks SET week_id = ?, deadline = ?, carried_count = carried_count + 1, reminded_24h = 0, reminded_2h = 0, overdue_notified = 0, overdue_response = NULL WHERE id = ?',
          next?.id ?? null,
          newDeadline,
          t.id,
        );
        logActivity({
          taskId: t.id,
          weekId: id,
          userId: actor.id,
          action: 'carried',
          text: `${actor.display_name} העביר את המשימה ל${next ? next.name : 'המשך'} בסגירת ${w.name}`,
          data: { fromWeek: id, toWeek: next?.id ?? null, from: t.deadline, to: newDeadline },
        });
        notify([t.owner_id], { type: 'carried', category: 'info', title: `המשימה "${t.title}" עברה ל${next ? next.name : 'שבוע הבא'}`, taskId: t.id }, actor.id);
      } else if (d.action === 'cancel') {
        const reason = d.reason || `בוטלה בסגירת ${w.name}`;
        db().run("UPDATE tasks SET status = 'cancelled', cancel_reason = ?, needs_commander = 0 WHERE id = ?", reason, t.id);
        logActivity({ taskId: t.id, weekId: id, userId: actor.id, action: 'cancelled', text: `${actor.display_name} ביטל את המשימה בסגירת השבוע: ${reason}` });
      } else {
        logActivity({ taskId: t.id, weekId: id, userId: actor.id, action: 'kept', text: `${actor.display_name} השאיר את המשימה פתוחה בסגירת ${w.name}` });
      }
    }
    db().run("UPDATE weeks SET status = 'closed', closed_at = ?, closed_by = ? WHERE id = ?", nowIso(), actor.id, id);
    logActivity({ weekId: id, userId: actor.id, action: 'week_closed', text: `${actor.display_name} סגר את ${w.name}` });
    if (!isCommander(actor)) {
      notify(commanderIds(), { type: 'week_closed', category: 'info', title: `${w.name} נסגר על ידי ${actor.display_name}`, link: `/weeks/${id}` }, actor.id);
    }
  });
  changed('weeks', 'tasks');
}

export const lessonSchema = z.object({
  kind: z.enum(LESSON_KINDS),
  body: z.string().trim().min(2, 'יש לכתוב את הלקח').max(2000),
  task: z
    .object({
      title: z.string().trim().min(1).max(200),
      ownerId: z.number().int().positive(),
      deadline: isoDateTime,
      weekId: z.number().int().positive().nullable().optional(),
    })
    .optional(),
});

/** Section 56: a lesson can immediately produce a task, so it doesn't stay text only. */
export function addLesson(actor: UserRow, weekId: number, raw: z.input<typeof lessonSchema>): number {
  const w = getWeek(weekId);
  const input = lessonSchema.parse(raw);
  let id = 0;
  db().tx(() => {
    let taskId: number | null = null;
    if (input.task) {
      const next = nextWeekAfter(w);
      const mayAssign = canManage(actor, w) || input.task.ownerId === actor.id;
      if (!mayAssign) throw forbidden('רק מפקד הקורס או אחראי השבוע יכולים לפתוח משימה לאחרים מתוך לקח');
      [taskId] = createTasks(
        actor,
        {
          title: input.task.title,
          description: `בעקבות לקח מ${w.name}: ${input.body}`,
          ownerIds: [input.task.ownerId],
          deadline: input.task.deadline,
          weekId: input.task.weekId !== undefined ? input.task.weekId : (next?.id ?? undefined),
        },
        { system: true },
      );
    }
    id = db().run(
      'INSERT INTO lessons(week_id, kind, body, created_by, task_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      weekId,
      input.kind,
      input.body,
      actor.id,
      taskId,
      nowIso(),
    ).id;
    logActivity({ weekId, userId: actor.id, action: 'lesson', text: `${actor.display_name} הוסיף לקח ל${w.name}` });
  });
  changed('weeks');
  return id;
}

export function deleteLesson(actor: UserRow, id: number): void {
  const l = db().get<{ created_by: number }>('SELECT created_by FROM lessons WHERE id = ?', id);
  if (!l) throw notFound();
  if (!isCommander(actor) && l.created_by !== actor.id) throw forbidden();
  db().run('DELETE FROM lessons WHERE id = ?', id);
  changed('weeks');
}
