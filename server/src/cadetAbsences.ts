// A cadet's absences (חיסורים), shared/absences.ts: anyone of the staff writes one from the "+", of a kind (ב׳,
// ג׳, הצ״ח, or אחר with its details); the cadet's file and evaluation file show them, and the weekly shows the
// absences of its days as the cadets' status. Taken away by whoever wrote it, or the course commander.

import { z } from 'zod';
import { ABSENCE_KINDS, ABSENCE_NOTE_MAX, absenceDays, absenceTotals, type AbsenceKind, type AbsenceSummary, type CadetAbsence, type CadetAbsenceListed } from '../../shared/absences';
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
  kind: AbsenceKind | null;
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
  // none from a screen opened before there were kinds
  kind: z.enum(ABSENCE_KINDS).nullable().default(null),
  note: z.string().trim().max(ABSENCE_NOTE_MAX).default(''),
});

/** manage: whether the viewer may open the cadet's file - taking one away is done only there */
const toAbsence = (viewer: UserRow, r: Row, manage = true): CadetAbsence => ({
  id: r.id,
  cadetId: r.cadet_id,
  startDate: r.start_date,
  endDate: r.end_date,
  days: absenceDays(r.start_date, r.end_date),
  kind: ABSENCE_KINDS.includes(r.kind as AbsenceKind) ? r.kind : null,
  note: r.note,
  authorName: r.author_name ?? '',
  createdAt: r.created_at,
  canDelete: manage && (isCommander(viewer) || r.created_by === viewer.id),
});

/** a cadet's absences, the latest first */
export function cadetAbsences(viewer: UserRow, cadetId: number, manage = true): CadetAbsence[] {
  return db()
    .all<Row>(`${BASE} WHERE a.cadet_id = ? ORDER BY a.start_date DESC, a.id DESC`, cadetId)
    .map((r) => toAbsence(viewer, r, manage));
}

/** the absences on any day from one date to another, each with its cadet - the weekly's cadets' status: by team,
 *  then cadet, then the first day */
export function absencesBetween(viewer: UserRow, from: string, to: string): CadetAbsenceListed[] {
  if (to < from) return [];
  return db()
    .all<Row & { cadet_name: string; team_name: string | null; team_commander_id: number | null }>(
      `SELECT a.*, u.display_name AS author_name, trim(c.first_name || ' ' || c.last_name) AS cadet_name, t.name AS team_name, t.commander_id AS team_commander_id
       FROM cadet_absences a JOIN cadets c ON c.id = a.cadet_id LEFT JOIN teams t ON t.id = c.team_id LEFT JOIN users u ON u.id = a.created_by
       WHERE a.start_date <= ? AND a.end_date >= ?
       ORDER BY t.name IS NULL, t.name, c.last_name, c.first_name, a.start_date, a.id`,
      to,
      from,
    )
    .map((r) => ({ ...toAbsence(viewer, r, canManageCadet(viewer, r)), cadetName: r.cadet_name, teamName: r.team_name }));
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
  // details are of "אחר" alone - ב׳, ג׳ and הצ״ח say it all
  const note = a.kind && a.kind !== 'other' ? '' : a.note;
  const id = db().run('INSERT INTO cadet_absences(cadet_id, start_date, end_date, kind, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', a.cadetId, a.startDate, a.endDate, a.kind, note, actor.id, nowIso()).id;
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
