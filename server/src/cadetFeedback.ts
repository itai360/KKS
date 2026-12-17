// The mid and end feedback (משוב אמצע, משוב סוף) to each cadet, in the same format as the feedback after an
// experience (shared/experienceFeedback.ts): the general reference, the points to keep and to improve with their
// axes, a score out of 100 and what it says. Written - and changed - by the cadet's team commander or the company
// commander, the ones who open the cadet's evaluation file; one of each kind for a cadet. Given to the cadet as a
// Word file in the course's format (shared/feedbackDocx.ts).

import type { CadetFeedback, CadetFeedbackKind } from '../../shared/types';
import { markFeedbackWritten } from './staffChecks';
import { readFeedbackForm } from '../../shared/experienceFeedback';
import type { UserRow } from './auth';
import { cadetRow, canManageCadet, catalogForm, feedbackSchema } from './cadets';
import { clock, forbidden, notFound, nowIso, tz } from './core';
import { db } from './db';
import { changed, logActivity } from './journal';
import { localDateKey } from '../../shared/dates';
import { touched } from './evaluations';

export const CADET_FEEDBACK_KINDS: CadetFeedbackKind[] = ['mid', 'end'];
const NAMES: Record<CadetFeedbackKind, string> = { mid: 'משוב אמצע', end: 'משוב סוף' };

interface Row {
  kind: CadetFeedbackKind;
  form: string;
  score: number;
  given_on: string;
  author_name: string | null;
  updated_at: string;
}

/** a cadet's mid and end feedback (null: not written yet) */
export function cadetFeedbacks(cadetId: number): Record<CadetFeedbackKind, CadetFeedback | null> {
  const rows = db().all<Row>('SELECT f.kind, f.form, f.score, f.given_on, f.updated_at, u.display_name AS author_name FROM cadet_feedbacks f LEFT JOIN users u ON u.id = f.author_id WHERE f.cadet_id = ?', cadetId);
  const of = (kind: CadetFeedbackKind): CadetFeedback | null => {
    const r = rows.find((x) => x.kind === kind);
    const form = r ? readFeedbackForm(r.form) : null;
    return r && form ? { kind, form, score: r.score, givenOn: r.given_on, byName: r.author_name, updatedAt: r.updated_at } : null;
  };
  return { mid: of('mid'), end: of('end') };
}

function mayWrite(actor: UserRow, cadetId: number): void {
  if (!canManageCadet(actor, cadetRow(cadetId))) throw forbidden('את משוב האמצע והסוף כותבים מפקד הצוות של הצוער ומפקד הקורס');
}

export function asKind(raw: string): CadetFeedbackKind {
  if (raw !== 'mid' && raw !== 'end') throw notFound('אין משוב כזה');
  return raw;
}

/** written, or written again: the same format and checks as the feedback after an experience */
export function saveCadetFeedback(actor: UserRow, cadetId: number, kind: CadetFeedbackKind, raw: unknown): Record<CadetFeedbackKind, CadetFeedback | null> {
  mayWrite(actor, cadetId);
  const f = feedbackSchema.parse(raw);
  const form = catalogForm(f);
  const now = nowIso();
  const today = localDateKey(clock.now(), tz());
  db().run(
    `INSERT INTO cadet_feedbacks(cadet_id, kind, form, score, given_on, author_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(cadet_id, kind) DO UPDATE SET form = excluded.form, score = excluded.score, author_id = excluded.author_id, updated_at = excluded.updated_at`,
    cadetId,
    kind,
    JSON.stringify(form),
    f.score,
    today,
    actor.id,
    now,
    now,
  );
  markFeedbackWritten(actor, cadetId, kind);
  const c = cadetRow(cadetId);
  logActivity({ userId: actor.id, action: 'cadet_feedback', text: `${actor.display_name}: ${NAMES[kind]} ל${c.first_name} ${c.last_name}` });
  touched(actor, cadetId);
  changed('cadets');
  return cadetFeedbacks(cadetId);
}

export function deleteCadetFeedback(actor: UserRow, cadetId: number, kind: CadetFeedbackKind): Record<CadetFeedbackKind, CadetFeedback | null> {
  mayWrite(actor, cadetId);
  db().run('DELETE FROM cadet_feedbacks WHERE cadet_id = ? AND kind = ?', cadetId, kind);
  touched(actor, cadetId);
  changed('cadets');
  return cadetFeedbacks(cadetId);
}
