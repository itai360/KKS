// The staff's checklist for each cadet (shared/staffChecks.ts): a table for each team - its cadets, and what the
// staff did with each (the opening talk, the experience, the feedback, the sociometric...). A square is marked
// once it happened. The assignment's needs its grade: it goes into the cadet's evaluation file (one of the
// course's grades) and into the course's grade sheet in Google (gradeSheet.ts).

import { z } from 'zod';
import { splitByHeadings, talkDetailsLocal, staffCheckData, staffCheckItem, STAFF_CHECK_ITEMS } from '../../shared/staffChecks';
import { splitIntoFields, talkAiStatus } from './talkAi';
import type { StaffCheckMark, StaffChecksBoard, StaffChecksTeam } from '../../shared/types';
import type { UserRow } from './auth';
import { badRequest, forbidden, getSettings, notFound, nowIso } from './core';
import { db } from './db';
import { fillEmptyDetails, gradeValue, setGrade, touched } from './evaluations';
import { gradeSheetStatus, writeGradeToSheet } from './gradeSheet';
import { changed, logActivity } from './journal';
import { may } from './abilities';
import { asFeedbackForm, feedbackText } from '../../shared/experienceFeedback';
import { experienceName, type ExperienceKind, type ExperienceSpan } from '../../shared/experiences';

interface MarkRow {
  cadet_id: number;
  item: string;
  done_at: string;
  by_name: string | null;
  grade: number | null;
  sheet_state: StaffCheckMark['sheet'];
  sheet_note: string;
  data: string;
}

function readData(raw: string): Record<string, string> {
  try {
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string'));
  } catch {
    return {};
  }
}

const toMark = (m: MarkRow): StaffCheckMark => ({ at: m.done_at, byName: m.by_name ?? '', grade: m.grade, sheet: m.sheet_state, sheetNote: m.sheet_note, data: readData(m.data) });

/** may mark a cadet's squares: the commander, the cadet's team commander, and whoever may handle every team's cadets */
function canMark(actor: UserRow, commanderId: number | null): boolean {
  return actor.role === 'commander' || may(actor, 'cadets') || (commanderId !== null && commanderId === actor.id);
}

interface ExperienceMarkRow {
  cadet_id: number;
  kind: ExperienceKind;
  role: string;
  span: ExperienceSpan | null;
  goals: string;
  start_date: string;
  created_at: string;
  created_name: string | null;
  evaluated_at: string | null;
  evaluated_name: string | null;
  feedback_form: string | null;
  strengths: string;
  improvements: string;
  feedback: string;
  score: number | null;
}

/** an experience's feedback as text: its form, or what an older one wrote */
function experienceFeedbackText(x: ExperienceMarkRow): string {
  let form = null;
  try {
    form = x.feedback_form ? asFeedbackForm(JSON.parse(x.feedback_form)) : null;
  } catch {
    form = null;
  }
  if (form) return feedbackText(form, x.score);
  return [x.feedback.trim() && `התייחסות כללית: ${x.feedback.trim()}`, x.strengths.trim() && `לשימור: ${x.strengths.trim()}`, x.improvements.trim() && `לשיפור: ${x.improvements.trim()}`, x.score !== null && `ציון: ${x.score}`]
    .filter(Boolean)
    .join('\n');
}

/** The experience's squares come from the experiences screen: the plan (its goals set) and the feedback after it
 * (given there) - marked by them, what was written in them shown in the square. Who may not read the cadet's
 * feedback sees which experiences only. */
function experienceMarks(cadetIds: number[], out: Map<number, Record<string, StaffCheckMark>>, seeText: (cadetId: number) => boolean): void {
  const rows = db().all<ExperienceMarkRow>(
    `SELECT x.cadet_id, x.kind, x.role, x.span, x.goals, x.start_date, x.created_at, cu.display_name AS created_name, x.evaluated_at, eu.display_name AS evaluated_name,
            x.feedback_form, x.strengths, x.improvements, x.feedback, x.score
     FROM experiences x LEFT JOIN users cu ON cu.id = x.created_by LEFT JOIN users eu ON eu.id = x.evaluated_by
     WHERE x.cadet_id IN (${cadetIds.map(() => '?').join(',')}) ORDER BY x.start_date, x.id`,
    ...cadetIds,
  );
  const name = (x: ExperienceMarkRow) => experienceName(x.kind, x.role, x.span);
  const derive = (cadetId: number, key: string, list: ExperienceMarkRow[], at: (x: ExperienceMarkRow) => string, by: (x: ExperienceMarkRow) => string | null, text: (x: ExperienceMarkRow) => string, field: string) => {
    if (!list.length) return;
    const marks = out.get(cadetId) ?? {};
    const own = marks[key];
    const first = [...list].sort((a, b) => at(a).localeCompare(at(b)))[0];
    const data: Record<string, string> = { ...(own?.data ?? {}), experience: list.map(name).join('\n') };
    if (seeText(cadetId)) data[field] = list.length === 1 ? text(list[0]) : list.map((x) => `${name(x)}:\n${text(x)}`).join('\n\n');
    else delete data[field];
    marks[key] = { at: own?.at ?? at(first), byName: own?.byName || by(first) || '', grade: own?.grade ?? null, sheet: own?.sheet ?? '', sheetNote: own?.sheetNote ?? '', data, synced: true };
    out.set(cadetId, marks);
  };
  for (const cadetId of cadetIds) {
    const mine = rows.filter((x) => x.cadet_id === cadetId);
    derive(cadetId, 'experience_plan', mine.filter((x) => x.goals.trim()), (x) => x.created_at, (x) => x.created_name, (x) => x.goals.trim(), 'goals');
    derive(cadetId, 'experience_feedback', mine.filter((x) => x.evaluated_at), (x) => x.evaluated_at!, (x) => x.evaluated_name, experienceFeedbackText, 'main');
  }
}

const marksOf = (cadetIds: number[], seeText: (cadetId: number) => boolean = () => true) => {
  const out = new Map<number, Record<string, StaffCheckMark>>();
  if (!cadetIds.length) return out;
  for (const m of db().all<MarkRow>(
    `SELECT s.cadet_id, s.item, s.done_at, u.display_name AS by_name, s.grade, s.sheet_state, s.sheet_note, s.data
     FROM staff_checks s LEFT JOIN users u ON u.id = s.done_by WHERE s.cadet_id IN (${cadetIds.map(() => '?').join(',')})`,
    ...cadetIds,
  )) {
    const list = out.get(m.cadet_id) ?? {};
    list[m.item] = toMark(m);
    out.set(m.cadet_id, list);
  }
  experienceMarks(cadetIds, out, seeText);
  return out;
};

/** every team's table, by the teams' numbers (1, 2, 3...) */
export function staffChecksBoard(actor: UserRow): StaffChecksBoard {
  const teams = db().all<{ id: number; name: string; commander_id: number | null; commander_name: string | null }>(
    'SELECT t.id, t.name, t.commander_id, u.display_name AS commander_name FROM teams t LEFT JOIN users u ON u.id = t.commander_id ORDER BY t.sort, t.name',
  );
  const cadets = db().all<{ id: number; first_name: string; last_name: string; team_id: number | null }>(
    "SELECT id, first_name, last_name, team_id FROM cadets WHERE status = 'active' ORDER BY first_name, last_name",
  );
  const commanderOf = new Map(teams.map((t) => [t.id, t.commander_id]));
  const files = may(actor, 'cadetFiles');
  const tracker = getSettings().experienceTrackers.includes(actor.id);
  const teamOf = new Map(cadets.map((c) => [c.id, c.team_id]));
  const marks = marksOf(
    cadets.map((c) => c.id),
    // the experience's feedback: as the experiences screen shows it - the cadets' files, the team's commander, the trackers
    (id) => files || tracker || actor.role === 'commander' || (commanderOf.get(teamOf.get(id) ?? -1) ?? null) === actor.id,
  );
  const row = (c: (typeof cadets)[number]) => ({ id: c.id, name: `${c.first_name} ${c.last_name}`.trim(), marks: marks.get(c.id) ?? {} });
  const out: StaffChecksTeam[] = teams.map((t) => ({
    id: t.id,
    name: t.name,
    commanderName: t.commander_name,
    canMark: canMark(actor, t.commander_id),
    mine: t.commander_id === actor.id,
    cadets: cadets.filter((c) => c.team_id === t.id).map(row),
  }));
  const loose = cadets.filter((c) => c.team_id === null || !teams.some((t) => t.id === c.team_id));
  if (loose.length) out.push({ id: null, name: 'ללא צוות', commanderName: null, canMark: canMark(actor, null), mine: false, cadets: loose.map(row) });
  return { teams: out, sheet: gradeSheetStatus(actor) };
}

export const markSchema = z.object({
  done: z.boolean(),
  grade: z.number().min(0, 'ציון בין 0 ל-100').max(100, 'ציון בין 0 ל-100').nullable().optional(),
  /** what was written in its form - each field up to 4000 characters */
  data: z.record(z.string(), z.string().max(4000, 'עד 4000 תווים בכל שדה')).optional(),
  /** what the talk told of the cadet's file: filled there where still empty */
  details: z.object({ city: z.string().max(120), unit: z.string().max(120), militaryPath: z.string().max(4000) }).partial().optional(),
});

/** the grade as one of the course's grades in the cadet's evaluation file (kept in its history) */
function gradeIntoFile(actor: UserRow, cadetId: number, name: string, value: number): void {
  const item = db().get<{ id: number }>('SELECT id FROM grade_items WHERE name = ?', name)?.id ?? db().run('INSERT INTO grade_items(name, created_at) VALUES (?, ?)', name, nowIso()).id;
  if (setGrade(actor, cadetId, item, gradeValue(cadetId, item), value)) touched(actor, cadetId);
}

function cadetOf(cadetId: number) {
  const c = db().get<{ id: number; first_name: string; last_name: string; commander_id: number | null }>(
    "SELECT c.id, c.first_name, c.last_name, t.commander_id FROM cadets c LEFT JOIN teams t ON t.id = c.team_id WHERE c.id = ? AND c.status = 'active'",
    cadetId,
  );
  if (!c) throw notFound('הצוער לא נמצא');
  return c;
}

/** a square marked (with its grade, where one is asked for) or cleared; the grade written into the sheet */
export async function markStaffCheck(actor: UserRow, cadetId: number, key: string, raw: unknown): Promise<{ mark: StaffCheckMark | null; filled: string[] }> {
  const item = staffCheckItem(key);
  if (!item) throw notFound('המשימה לא נמצאה');
  const c = cadetOf(cadetId);
  if (!canMark(actor, c.commander_id)) throw forbidden('רק מפקד הצוות או מפקד הקורס מסמנים לצוער הזה');
  const p = markSchema.parse(raw);
  if (!p.done) {
    db().run('DELETE FROM staff_checks WHERE cadet_id = ? AND item = ?', cadetId, key);
    changed('cadets');
    return { mark: null, filled: [] };
  }
  const grade = item.grade ? (p.grade ?? null) : null;
  if (item.grade && grade === null) throw badRequest(`כדי לסמן "${item.label}" צריך לרשום את הציון`);
  const before = db().get<{ grade: number | null; data: string }>('SELECT grade, data FROM staff_checks WHERE cadet_id = ? AND item = ?', cadetId, key);
  // what was written: sent - as sent; not sent (a square tapped) - as it was
  const data = p.data !== undefined ? staffCheckData(item, p.data) : before ? readData(before.data) : {};
  db().run(
    `INSERT INTO staff_checks(cadet_id, item, done_at, done_by, grade, sheet_state, sheet_note, sheet_at, data) VALUES (?, ?, ?, ?, ?, '', '', NULL, ?)
     ON CONFLICT(cadet_id, item) DO UPDATE SET done_by = excluded.done_by, grade = excluded.grade, data = excluded.data,
       sheet_state = CASE WHEN staff_checks.grade IS excluded.grade THEN staff_checks.sheet_state ELSE '' END,
       sheet_note = CASE WHEN staff_checks.grade IS excluded.grade THEN staff_checks.sheet_note ELSE '' END,
       sheet_at = CASE WHEN staff_checks.grade IS excluded.grade THEN staff_checks.sheet_at ELSE NULL END`,
    cadetId,
    key,
    nowIso(),
    actor.id,
    grade,
    JSON.stringify(data),
  );
  const filled = p.details ? fillEmptyDetails(actor, cadetId, p.details) : [];
  touched(actor, cadetId);
  if (item.grade && grade !== null && grade !== before?.grade) {
    gradeIntoFile(actor, cadetId, item.grade.item, grade);
    logActivity({ userId: actor.id, action: 'staff_check', text: `${actor.display_name} רשם ציון ${grade} ב"${item.label}" ל${`${c.first_name} ${c.last_name}`.trim()}` });
    await toSheet(cadetId, key);
  }
  changed('cadets');
  return { mark: markOf(cadetId, key), filled };
}

/**
 * A square marked from the course's grade sheet (its "פ"א מפ" column marked V): marked as done, by the one who
 * uploaded it, with nothing written in its form - only where they may mark the cadet's squares, and only where it is
 * not marked yet (a mark stays as it was; an empty cell clears nothing). No one (null): the sheet read live, which
 * the commander set. Whether it was marked now.
 */
export function markFromSheet(actor: UserRow | null, cadetId: number, key: string): boolean {
  if (!staffCheckItem(key)) return false;
  const c = db().get<{ commander_id: number | null }>("SELECT t.commander_id FROM cadets c LEFT JOIN teams t ON t.id = c.team_id WHERE c.id = ? AND c.status = 'active'", cadetId);
  if (!c || (actor && !canMark(actor, c.commander_id))) return false;
  if (db().get('SELECT 1 FROM staff_checks WHERE cadet_id = ? AND item = ?', cadetId, key)) return false;
  db().run("INSERT INTO staff_checks(cadet_id, item, done_at, done_by, data) VALUES (?, ?, ?, ?, '{}')", cadetId, key, nowIso(), actor?.id ?? null);
  return true;
}

/** a whole text (a talk as written, or its transcript) sorted into a square's fields - by Claude where the server
 * has its key, else by the form's headings in the text - and what it tells of the cadet's file */
export async function splitStaffCheck(actor: UserRow, cadetId: number, key: string, raw: unknown): Promise<{ data: Record<string, string>; details: Record<string, string> }> {
  const item = staffCheckItem(key);
  if (!item || !item.fields.length) throw notFound('לטופס הזה אין שדות');
  const c = cadetOf(cadetId);
  if (!canMark(actor, c.commander_id)) throw forbidden('רק מפקד הצוות או מפקד הקורס מסמנים לצוער הזה');
  const { text } = z.object({ text: z.string().trim().min(1, 'אין טקסט לחלק').max(200_000, 'הטקסט ארוך מדי') }).parse(raw);
  const local = splitByHeadings(item, text);
  if (talkAiStatus().summarize) {
    try {
      const r = await splitIntoFields(item.label, item.fields, text, c.first_name);
      const data = staffCheckData(item, r.data);
      if (Object.keys(data).length) return { data, details: Object.fromEntries(Object.entries(r.details).filter(([, v]) => v)) };
    } catch (e) {
      if (!Object.keys(local).length) throw e;
    }
  }
  if (!Object.keys(local).length) throw badRequest('לא מצאתי בטקסט את כותרות הטופס. כתבו לפי הסעיפים (למשל "1. האדם שמחוץ למדים") או מלאו ידנית');
  return { data: local, details: key === 'company_talk' ? (talkDetailsLocal(local) as Record<string, string>) : {} };
}

/** the grade of a marked square into the sheet (again) */
async function toSheet(cadetId: number, key: string): Promise<void> {
  const item = staffCheckItem(key);
  const m = db().get<{ grade: number | null }>('SELECT grade FROM staff_checks WHERE cadet_id = ? AND item = ?', cadetId, key);
  if (!item?.grade || m?.grade === null || m?.grade === undefined) return;
  const r = await writeGradeToSheet(cadetId, item.grade.column, m.grade);
  db().run('UPDATE staff_checks SET sheet_state = ?, sheet_note = ?, sheet_at = ? WHERE cadet_id = ? AND item = ?', r.state, r.note, nowIso(), cadetId, key);
}

function markOf(cadetId: number, key: string): StaffCheckMark | null {
  return marksOf([cadetId]).get(cadetId)?.[key] ?? null;
}

/** a grade that did not reach the sheet, tried again */
export async function retrySheet(actor: UserRow, cadetId: number, key: string): Promise<StaffCheckMark | null> {
  const c = cadetOf(cadetId);
  if (!canMark(actor, c.commander_id)) throw forbidden();
  if (!markOf(cadetId, key)) throw notFound('הסימון לא נמצא');
  await toSheet(cadetId, key);
  changed('cadets');
  return markOf(cadetId, key);
}

/** every grade that did not reach the sheet yet (connected now, or fixed): tried again */
export async function retryAllSheet(actor: UserRow): Promise<{ written: number; failed: number }> {
  if (actor.role !== 'commander') throw forbidden();
  const keys = STAFF_CHECK_ITEMS.filter((i) => i.grade).map((i) => i.key);
  if (!keys.length) return { written: 0, failed: 0 };
  const rows = db().all<{ cadet_id: number; item: string }>(
    `SELECT cadet_id, item FROM staff_checks WHERE grade IS NOT NULL AND sheet_state <> 'written' AND item IN (${keys.map(() => '?').join(',')})`,
    ...keys,
  );
  let written = 0;
  for (const r of rows) {
    await toSheet(r.cadet_id, r.item);
    if (markOf(r.cadet_id, r.item)?.sheet === 'written') written++;
  }
  changed('cadets');
  return { written, failed: rows.length - written };
}

/** the squares marked for a cadet, in the table's order, with what was written in them - for the evaluation file */
export function staffChecksOf(cadetId: number): NonNullable<import('../../shared/types').EvaluationFile['staffChecks']> {
  const marks = marksOf([cadetId]).get(cadetId) ?? {};
  return STAFF_CHECK_ITEMS.filter((i) => marks[i.key]).map((i) => {
    const m = marks[i.key];
    return { key: i.key, label: i.label, at: m.at, byName: m.byName, grade: m.grade, data: m.data };
  });
}

/** the mid or end feedback written: its square marked (once - its date the first time) */
export function markFeedbackWritten(actor: UserRow, cadetId: number, kind: 'mid' | 'end'): void {
  const item = STAFF_CHECK_ITEMS.find((i) => i.feedback === kind);
  if (!item) return;
  db().run("INSERT OR IGNORE INTO staff_checks(cadet_id, item, done_at, done_by, data) VALUES (?, ?, ?, ?, '{}')", cadetId, item.key, nowIso(), actor.id);
}
