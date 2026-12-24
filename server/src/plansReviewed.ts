// "בוצע אישור תוכניות עם המ"פ": a mark on each course week and each training track that its plans were gone over
// with the company commander - marked by hand (by the commander, whoever keeps the plans, or the week's or track's
// lead), and by itself once the week's or the track's plan document is approved (plans.ts). Taken off by hand.
// Before it, on a week: the CR - an experienced מפק"צ, chosen for the week, goes over the plans of the one running
// it, writes what to fix and marks it done.

import { z } from 'zod';
import { commanderIds, getUserRow, type UserRow } from './auth';
import { badRequest, forbidden, notFound, nowIso } from './core';
import { db } from './db';
import { may } from './abilities';
import { changed, logActivity, notify } from './journal';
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

const crSchema = z
  .object({
    /** who goes over the plans (null: no one yet) */
    reviewerId: z.number().int().positive().nullable(),
    notes: z.string().trim().max(4000, 'ההערות ארוכות מדי'),
    /** the notes go to the one running the week, to fix by them */
    send: z.literal(true),
    done: z.boolean(),
  })
  .partial()
  .strict();

interface CrRow {
  name: string;
  lead_id: number | null;
  lead_name: string | null;
  plans_cr_reviewer: number | null;
  plans_cr_at: string | null;
  plans_cr_notes: string;
}

/**
 * The CR of a week's plans. The reviewer is chosen by the commander, whoever keeps the plans or the week's lead -
 * anyone on the staff but the lead: no one goes over their own plans. The notes and "done" are the reviewer's (or the
 * commander's). The reviewer hears they were chosen; the lead - of notes sent and of the CR done; the commander - that
 * the plans are ready for them.
 */
export function setPlansCr(actor: UserRow, weekId: number, raw: unknown): void {
  const p = crSchema.parse(raw);
  const w = db().get<CrRow>(
    'SELECT w.name, w.lead_id, l.display_name AS lead_name, w.plans_cr_reviewer, w.plans_cr_at, w.plans_cr_notes FROM weeks w LEFT JOIN users l ON l.id = w.lead_id WHERE w.id = ?',
    weekId,
  );
  if (!w) throw notFound('השבוע לא נמצא');
  const link = `/weeks/${weekId}`;
  const ref = `plans-cr:${weekId}`;
  const current = !w.plans_cr_at && w.plans_cr_reviewer === w.lead_id ? null : w.plans_cr_reviewer;

  const choosing = p.reviewerId !== undefined && p.reviewerId !== current;
  if (choosing) {
    if (!isCommander(actor) && !may(actor, 'plans') && w.lead_id !== actor.id) throw forbidden('את מי שעושה CR בוחרים מפקד הקורס, מי שמחזיק את אישורי התוכניות ואחראי השבוע');
    if (w.plans_cr_at) throw badRequest('ה-CR כבר בוצע - כדי לבחור מישהו אחר מבטלים קודם את הסימון');
    if (p.reviewerId) {
      const u = getUserRow(p.reviewerId);
      if (!u || !u.active || u.role !== 'staff') throw badRequest('מי שנבחר אינו בסגל הקורס');
      if (u.id === w.lead_id) throw badRequest('CR עושה מפק"צ אחר, לא מי שמריץ את השבוע');
    }
  }
  const reviewer = choosing ? p.reviewerId! : current;
  const reviewing = p.notes !== undefined || p.send !== undefined || p.done !== undefined;
  if (reviewing && !isCommander(actor) && reviewer !== actor.id) throw forbidden('את ה-CR ממלא מי שנבחר לעשות אותו');
  if (p.done && !reviewer) throw badRequest('קודם בוחרים מי עושה את ה-CR');
  const notes = p.notes ?? w.plans_cr_notes;
  if (p.send && !notes) throw badRequest('אין עדיין הערות לשליחה');

  const wasDone = !!w.plans_cr_at;
  const done = p.done ?? wasDone;
  db().tx(() => {
    db().run('UPDATE weeks SET plans_cr_reviewer = ?, plans_cr_at = ?, plans_cr_notes = ? WHERE id = ?', reviewer, done ? (w.plans_cr_at ?? nowIso()) : null, notes, weekId);
    const of = w.lead_name ? `התוכניות של ${w.lead_name}` : 'תוכניות השבוע';
    if (choosing && reviewer) notify([reviewer], { type: 'plans_cr', category: 'action', title: `CR ל${w.name}`, body: `נבחרת לעבור על ${of} לפני אישור התוכניות עם המ"פ`, link, ref }, actor.id);
    if (p.send && !done) notify([w.lead_id], { type: 'plans_cr_notes', category: 'action', title: `הערות CR ל${w.name}`, body: notes, link, ref }, actor.id);
    if (done && !wasDone) {
      notify([w.lead_id, ...commanderIds()], { type: 'plans_cr_done', category: 'info', title: `בוצע CR ל${w.name}`, body: 'אפשר לעבור לאישור התוכניות עם המ"פ', link, ref }, actor.id);
      logActivity({ weekId, userId: actor.id, action: 'plans_cr', text: `${actor.display_name}: בוצע CR לתוכניות - ${w.name}` });
    } else if (wasDone && !done) logActivity({ weekId, userId: actor.id, action: 'plans_cr', text: `${actor.display_name}: הוסר הסימון של CR לתוכניות - ${w.name}` });
  });
  changed('weeks', 'plans');
}
