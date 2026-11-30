// The tasks someone else gives, waiting for their time in one's own calendar (taskSlots.ts places them) - kept apart
// so that giving a task (taskService.ts) only marks it, without what placing it needs.

import type { TaskSlotTarget } from '../../shared/types';
import { nowIso } from './core';
import { db } from './db';

/** one's personal calendar for the tasks others give, and the block's length - none chosen: null */
export function slotTarget(userId: number): TaskSlotTarget | null {
  const r = db().get<{ calendar_id: string; calendar_name: string; minutes: number }>('SELECT calendar_id, calendar_name, minutes FROM task_slot_targets WHERE user_id = ?', userId);
  return r ? { calendarId: r.calendar_id, name: r.calendar_name, minutes: r.minutes } : null;
}

/** a task given to someone by someone else: its block waits to be placed (when they chose a calendar for it) */
export function queueTaskSlot(taskId: number, ownerId: number, actorId: number): void {
  if (ownerId === actorId || !slotTarget(ownerId)) return;
  const now = nowIso();
  db().run(
    `INSERT INTO task_slots(task_id, user_id, state, tries, created_at, updated_at) VALUES (?, ?, 'pending', 0, ?, ?)
     ON CONFLICT(task_id, user_id) DO UPDATE SET state = 'pending', tries = 0, next_try = NULL, error = NULL, updated_at = excluded.updated_at`,
    taskId,
    ownerId,
    now,
    now,
  );
}
