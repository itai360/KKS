// "בוצע אישור תוכניות עם המ"פ": a mark on each course week and each training track that its plans were gone over
// with the company commander - marked by hand (by the commander, whoever keeps the plans, or the week's or track's
// lead), and by itself once the week's or the track's plan document is approved (plans.ts). Taken off by hand.

import { z } from 'zod';
import type { UserRow } from './auth';
import { forbidden, notFound, nowIso } from './core';
import { db } from './db';
import { may } from './abilities';
import { changed, logActivity } from './journal';
import { isCommander } from './taskRepo';

export type ReviewedOf = 'week' | 'track';
const TABLE: Record<ReviewedOf, 'weeks' | 'tracks'> = { week: 'weeks', track: 'tracks' };

/** marked by itself, as its plan document is approved - once (a mark already there stays as it was) */
export function markPlansReviewed(of: ReviewedOf, id: number, actorId: number): void {
  db().run(`UPDATE ${TABLE[of]} SET plans_reviewed_at = ?, plans_reviewed_by = ? WHERE id = ? AND plans_reviewed_at IS NULL`, nowIso(), actorId, id);
}

/** marked or taken off by hand: the commander, whoever keeps the plans, the week's or the track's lead */
export function setPlansReviewed(actor: UserRow, of: ReviewedOf, id: number, raw: unknown): void {
  const { done } = z.object({ done: z.boolean() }).strict().parse(raw);
  const row = db().get<{ name: string; lead_id: number | null }>(`SELECT name, lead_id FROM ${TABLE[of]} WHERE id = ?`, id);
  if (!row) throw notFound(of === 'week' ? 'השבוע לא נמצא' : 'הציר לא נמצא');
  if (!isCommander(actor) && !may(actor, 'plans') && row.lead_id !== actor.id) throw forbidden('את אישור התוכניות מסמנים מפקד הקורס, מי שמחזיק את אישורי התוכניות והאחראי');
  db().run(`UPDATE ${TABLE[of]} SET plans_reviewed_at = ?, plans_reviewed_by = ? WHERE id = ?`, done ? nowIso() : null, done ? actor.id : null, id);
  logActivity({ userId: actor.id, action: 'plans_reviewed', text: `${actor.display_name}: ${done ? 'בוצע' : 'הוסר הסימון של'} אישור תוכניות עם המ"פ - ${row.name}` });
  // the tracks are read with the weeks
  changed('weeks', 'plans');
}
