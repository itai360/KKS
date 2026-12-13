// What the company commander writes on the staff - the instruction observations (תצפית הדרכה,
// shared/observation.ts) and the feedback at the middle or end of the cycle (shared/staffFeedback.ts) - and the
// company roles' experiences the commander follows directly (ס' מ"פ, קב"ט). The company commander's alone.

import { z } from 'zod';
import { ITEM_KEYS, emptyObservation, scoreAverage, type ObservationForm, type StaffObservation, type StaffReviewKind } from '../../shared/observation';
import { FEEDBACK_ITEM_KEYS, FEEDBACK_PERIODS, emptyStaffFeedback, overLimit, type StaffFeedbackForm } from '../../shared/staffFeedback';
import { badRequest, forbidden, notFound, nowIso } from './core';
import type { UserRow } from './auth';
import { db } from './db';
import { changed } from './journal';
import { isCommander } from './taskRepo';

const requireCommanderUser = (actor: UserRow) => {
  if (!isCommander(actor)) throw forbidden('משובי הסגל שמורים למ"פ');
};

const text = (max: number) => z.string().max(max).default('');
const person = z.object({ name: text(120), rank: text(40), number: text(20), role: text(120) }).strict();
const phen = z.object({ phenomenon: text(1000), examples: text(2000) }).strict();
const score = z.number().int().min(0).max(5);

const formSchema = z
  .object({
    observer: person,
    staff: person,
    lessonType: text(200),
    date: z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).default(''),
    place: text(200),
    scores: z.partialRecord(z.enum(ITEM_KEYS as [string, ...string[]]), score).default({}),
    notes: z.partialRecord(z.enum(ITEM_KEYS as [string, ...string[]]), text(1500)).default({}),
    reflection: z.tuple([text(2000), text(2000)]).default(['', '']),
    strengths: z.tuple([phen, phen]),
    strengthsTodo: text(2000),
    improve: z.tuple([phen, phen]),
    improveTodo: text(2000),
    free: text(5000),
  })
  .strict();

const day = z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).default('');
const feedbackSchema = z
  .object({
    period: z.enum(FEEDBACK_PERIODS),
    staff: z.object({ name: text(120), number: text(20), rank: text(40), role: text(120), branch: text(120) }).strict(),
    course: text(120),
    months: text(20),
    scores: z.partialRecord(z.enum(FEEDBACK_ITEM_KEYS as [string, ...string[]]), score).default({}),
    notes: z.partialRecord(z.enum(FEEDBACK_ITEM_KEYS as [string, ...string[]]), text(1500)).default({}),
    cadets: text(5000),
    staffView: text(5000),
    summary: text(5000),
    tasks: text(5000),
    date: day,
  })
  .strict();

const saveSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('observation').default('observation'), staffId: z.number().int().positive(), form: formSchema }).strict(),
  z.object({ kind: z.literal('feedback'), staffId: z.number().int().positive(), form: feedbackSchema }).strict(),
]);

/** the form checked: a feedback gives 5 to five criteria at most, and 4 to ten */
function parseSave(raw: unknown) {
  const body = raw && typeof raw === 'object' && !('kind' in raw) ? { ...raw, kind: 'observation' } : raw;
  const x = saveSchema.parse(body);
  if (x.kind === 'feedback') {
    const over = overLimit(x.form.scores as Record<string, number>);
    if (over) throw badRequest(`ציון ${over.score} ניתן ל־${over.limit} קריטריונים לכל היותר (סומן ב־${over.count})`);
  }
  return x;
}

interface Row {
  id: number;
  kind: StaffReviewKind;
  staff_id: number;
  staff_name: string;
  form: string;
  created_at: string;
  updated_at: string;
  updated_by_name: string | null;
}

const BASE = `SELECT o.id, o.kind, o.staff_id, s.display_name AS staff_name, o.form, o.created_at, o.updated_at, u.display_name AS updated_by_name
  FROM staff_observations o JOIN users s ON s.id = o.staff_id LEFT JOIN users u ON u.id = o.updated_by`;

/** a form as kept, over the empty one - a field added to the form later reads empty */
function parsed<T>(raw: string): Partial<T> {
  try {
    return JSON.parse(raw) as Partial<T>;
  } catch {
    return {};
  }
}
function observationForm(raw: string): ObservationForm {
  const base = emptyObservation();
  const f = parsed<ObservationForm>(raw);
  return { ...base, ...f, observer: { ...base.observer, ...f.observer }, staff: { ...base.staff, ...f.staff } };
}
function feedbackForm(raw: string): StaffFeedbackForm {
  const base = emptyStaffFeedback();
  const f = parsed<StaffFeedbackForm>(raw);
  return { ...base, ...f, staff: { ...base.staff, ...f.staff } };
}

function toObservation(r: Row): StaffObservation {
  const base = { id: r.id, staffId: r.staff_id, staffName: r.staff_name, createdAt: r.created_at, updatedAt: r.updated_at, updatedByName: r.updated_by_name };
  if (r.kind === 'feedback') {
    const form = feedbackForm(r.form);
    return { ...base, kind: 'feedback', form, average: scoreAverage(form.scores, FEEDBACK_ITEM_KEYS) };
  }
  const form = observationForm(r.form);
  return { ...base, kind: 'observation', form, average: scoreAverage(form.scores) };
}

export function listObservations(actor: UserRow): StaffObservation[] {
  requireCommanderUser(actor);
  return db().all<Row>(`${BASE} ORDER BY o.date DESC, o.id DESC`).map(toObservation);
}

function observationRow(id: number): Row {
  const r = db().get<Row>(`${BASE} WHERE o.id = ?`, id);
  if (!r) throw notFound('התצפית לא נמצאה');
  return r;
}

function requireStaff(id: number): void {
  if (!db().get('SELECT 1 AS x FROM users WHERE id = ?', id)) throw notFound('איש הסגל לא נמצא');
}

export function createObservation(actor: UserRow, raw: unknown): StaffObservation {
  requireCommanderUser(actor);
  const x = parseSave(raw);
  requireStaff(x.staffId);
  const now = nowIso();
  const id = db().run(
    'INSERT INTO staff_observations(kind, staff_id, date, form, created_by, created_at, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    x.kind,
    x.staffId,
    x.form.date,
    JSON.stringify(x.form),
    actor.id,
    now,
    actor.id,
    now,
  ).id;
  changed('users');
  return toObservation(observationRow(id));
}

export function updateObservation(actor: UserRow, id: number, raw: unknown): StaffObservation {
  requireCommanderUser(actor);
  const was = observationRow(id);
  const x = parseSave(raw);
  if (x.kind !== was.kind) throw badRequest('אי אפשר להחליף את סוג הטופס');
  requireStaff(x.staffId);
  db().run('UPDATE staff_observations SET staff_id = ?, date = ?, form = ?, updated_by = ?, updated_at = ? WHERE id = ?', x.staffId, x.form.date, JSON.stringify(x.form), actor.id, nowIso(), id);
  changed('users');
  return toObservation(observationRow(id));
}

export function deleteObservation(actor: UserRow, id: number): void {
  requireCommanderUser(actor);
  observationRow(id);
  db().run('DELETE FROM staff_observations WHERE id = ?', id);
  changed('users');
}
