// A cadet's absences (חיסורים), shared/absences.ts: anyone of the staff writes one from the "+"; the evaluation
// file shows them. Taken away there by whoever wrote it, or the course commander.

import { z } from 'zod';
import { ABSENCE_NOTE_MAX, absenceDays, absenceTotals, type AbsenceSummary, type CadetAbsence } from '../../shared/absences';
import { isDateKey } from '../../shared/dates';
import type { UserRow } from './auth';
import { cadetRow, canManageCadet } from './cadets';
import { badRequest, forbidden, notFound, nowIso } from './core';
import { db } from './db';
import { changed } from './journal';
import { isCommander } from './taskRepo';

interface Row {
  id: number;
  cadet_id: number;
  start_date: string;
  end_date: string;
  note: string;
  created_by: number | null;
  author_name: string | null;
  created_at: string;
}

const BASE = 'SELECT a.*, u.display_name AS author_name FROM cadet_absences a LEFT JOIN users u ON u.id = a.created_by';
const dateKey = z.string().refine(isDateKey, 'תאריך לא תקין');
const schema = z.object({
  cadetId: z.number().int().positive(),
  startDate: dateKey,
  endDate: dateKey,
  note: z.string().trim().max(ABSENCE_NOTE_MAX).default(''),
});

const toAbsence = (viewer: UserRow, r: Row): CadetAbsence => ({
  id: r.id,
  cadetId: r.cadet_id,
  startDate: r.start_date,
  endDate: r.end_date,
  days: absenceDays(r.start_date, r.end_date),
  note: r.note,
  authorName: r.author_name ?? '',
  createdAt: r.created_at,
  canDelete: isCommander(viewer) || r.created_by === viewer.id,
});

/** a cadet's absences, the latest first */
export function cadetAbsences(viewer: UserRow, cadetId: number): CadetAbsence[] {
  return db()
    .all<Row>(`${BASE} WHERE a.cadet_id = ? ORDER BY a.start_date DESC, a.id DESC`, cadetId)
    .map((r) => toAbsence(viewer, r));
}

/** how many so far - for the "+" form, as the cadet is picked */
export function absenceSummary(cadetId: number): AbsenceSummary {
  cadetRow(cadetId);
  const ranges = db().all<{ startDate: string; endDate: string }>('SELECT start_date AS startDate, end_date AS endDate FROM cadet_absences WHERE cadet_id = ? ORDER BY start_date', cadetId);
  return { ...absenceTotals(ranges), ranges };
}

export function addCadetAbsence(actor: UserRow, raw: unknown): { absence: CadetAbsence; totals: AbsenceSummary } {
  const a = schema.parse(raw);
  if (a.endDate < a.startDate) throw badRequest('תאריך הסיום לפני תאריך ההתחלה');
  if (absenceDays(a.startDate, a.endDate) > 366) throw badRequest('חיסור ארוך משנה');
  cadetRow(a.cadetId);
  const id = db().run('INSERT INTO cadet_absences(cadet_id, start_date, end_date, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)', a.cadetId, a.startDate, a.endDate, a.note, actor.id, nowIso()).id;
  changed('cadets');
  const row = db().get<Row>(`${BASE} WHERE a.id = ?`, id)!;
  return { absence: toAbsence(actor, row), totals: absenceSummary(a.cadetId) };
}

export function deleteCadetAbsence(actor: UserRow, id: number): number {
  const r = db().get<Row>(`${BASE} WHERE a.id = ?`, id);
  if (!r) throw notFound('החיסור לא נמצא');
  // taken away from the evaluation file - by whoever wrote it there, or the commander
  if (!canManageCadet(actor, cadetRow(r.cadet_id))) throw forbidden('תיק ההערכה פתוח רק למ"פ ולמפק"צ האחראי על הצוער');
  if (!isCommander(actor) && r.created_by !== actor.id) throw forbidden('חיסור נמחק בידי מי שהזין אותו או המ"פ');
  db().run('DELETE FROM cadet_absences WHERE id = ?', id);
  changed('cadets');
  return r.cadet_id;
}
