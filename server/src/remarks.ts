// Remarks (התייחסויות) on a week or a track: free text anyone on the staff writes there - what they think of it,
// what they noticed, what should be kept in mind. Each with its writer and when; the writer changes or takes back
// their own, and the commander may take any out. The week's or the track's lead hears of one written by someone else.

import { z } from 'zod';
import type { Remark, RemarkSubject } from '../../shared/types';
import type { UserRow } from './auth';
import { forbidden, notFound, nowIso } from './core';
import { db } from './db';
import { changed, notify } from './journal';
import { isCommander } from './taskRepo';

interface RemarkRow {
  id: number;
  subject: RemarkSubject;
  subject_id: number;
  body: string;
  created_by: number | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
}

const ROWS = 'SELECT r.*, u.display_name AS created_by_name FROM remarks r LEFT JOIN users u ON u.id = r.created_by';

const mayChange = (actor: UserRow, r: Pick<RemarkRow, 'created_by'>) => r.created_by === actor.id;
const mayRemove = (actor: UserRow, r: Pick<RemarkRow, 'created_by'>) => mayChange(actor, r) || isCommander(actor);

function toRemark(r: RemarkRow, actor: UserRow): Remark {
  return {
    id: r.id,
    body: r.body,
    createdById: r.created_by,
    createdByName: r.created_by_name,
    createdAt: r.created_at,
    edited: r.updated_at !== r.created_at,
    canEdit: mayChange(actor, r),
    canDelete: mayRemove(actor, r),
  };
}

/** the week or track itself: its name and lead (it must exist) */
function subjectOf(subject: RemarkSubject, id: number): { name: string; lead: number | null; link: string } {
  const row =
    subject === 'week'
      ? db().get<{ name: string; lead_id: number | null }>('SELECT name, lead_id FROM weeks WHERE id = ?', id)
      : db().get<{ name: string; lead_id: number | null }>('SELECT name, lead_id FROM tracks WHERE id = ?', id);
  if (!row) throw notFound(subject === 'week' ? 'השבוע לא נמצא' : 'הציר לא נמצא');
  return { name: subject === 'week' ? row.name : `ציר ${row.name}`, lead: row.lead_id, link: `/${subject === 'week' ? 'weeks' : 'tracks'}/${id}#remarks` };
}

export function remarksOf(actor: UserRow, subject: RemarkSubject, id: number): Remark[] {
  subjectOf(subject, id);
  return db().all<RemarkRow>(`${ROWS} WHERE r.subject = ? AND r.subject_id = ? ORDER BY r.created_at, r.id`, subject, id).map((r) => toRemark(r, actor));
}

export const subjectSchema = z.enum(['week', 'track']);
const bodySchema = z.string().trim().min(1, 'מה רוצים לכתוב?').max(4000, 'ההתייחסות ארוכה מדי');
export const newRemarkSchema = z.object({ subject: subjectSchema, subjectId: z.number().int().positive(), body: bodySchema });

export function addRemark(actor: UserRow, raw: unknown): Remark[] {
  const p = newRemarkSchema.parse(raw);
  const s = subjectOf(p.subject, p.subjectId);
  const now = nowIso();
  db().run('INSERT INTO remarks(subject, subject_id, body, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', p.subject, p.subjectId, p.body, actor.id, now, now);
  // its lead hears - not of their own
  if (s.lead && s.lead !== actor.id)
    notify([s.lead], { type: 'remark', category: 'info', title: `${actor.display_name} כתב התייחסות ב${s.name}`, body: p.body.slice(0, 200), link: s.link }, actor.id);
  changed('weeks');
  return remarksOf(actor, p.subject, p.subjectId);
}

function remarkRow(id: number): RemarkRow {
  const r = db().get<RemarkRow>(`${ROWS} WHERE r.id = ?`, id);
  if (!r) throw notFound('ההתייחסות לא נמצאה');
  return r;
}

export function editRemark(actor: UserRow, id: number, raw: unknown): Remark[] {
  const body = z.object({ body: bodySchema }).parse(raw).body;
  const r = remarkRow(id);
  if (!mayChange(actor, r)) throw forbidden('רק מי שכתב את ההתייחסות משנה אותה');
  db().run('UPDATE remarks SET body = ?, updated_at = ? WHERE id = ?', body, nowIso(), id);
  changed('weeks');
  return remarksOf(actor, r.subject, r.subject_id);
}

export function deleteRemark(actor: UserRow, id: number): Remark[] {
  const r = remarkRow(id);
  if (!mayRemove(actor, r)) throw forbidden('רק מי שכתב את ההתייחסות, או מפקד הקורס, מוחקים אותה');
  db().run('DELETE FROM remarks WHERE id = ?', id);
  changed('weeks');
  return remarksOf(actor, r.subject, r.subject_id);
}
