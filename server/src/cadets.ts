// Section 31 (version 3) - cadets: teams, notes, personal talks, discipline,
// evaluations, development tracking; and experiences (role, goals, mentor,
// tasks, feedback, evaluation).

import { z } from 'zod';
import {
  CADET_STATUS_LABELS,
  CADET_STATUSES,
  committeeTo,
  DISCIPLINE_COMMITTEE_KIND,
  DISCIPLINE_NOTE_LIMIT,
  MANAGER_RECORD_KINDS,
  RECORD_KINDS,
  RESTRICTED_RECORD_KINDS,
  type CadetStatus,
  type CommitteeDecision,
  type RecordKind,
} from '../../shared/constants';
import { addDays, isDateKey, localDateKey, zonedIso } from '../../shared/dates';
import { byHe, byTeamAndName } from '../../shared/sort';
import { axisTraits, FEEDBACK_POINTS, FEEDBACK_POINTS_MAX, feedbackMissing, feedbackText, pointProblem, pointName, pointsText, readFeedbackForm, SCORE_MAX, scoreText, tidyFeedback, type ExperienceFeedbackForm, type FeedbackPoint } from '../../shared/experienceFeedback';
import { traitPlace } from '../../shared/evaluationTraits';
import { phoneKey, resolveColumns, tidyPhone, type CadetColumn } from '../../shared/cadetColumns';
import { DRESS_ITEMS, isCaseOf, WEAPON_LEFT_WORDS, PROCEDURE_KINDS, PROCEDURE_LIMITS, PROCEDURE_SUBJECT, procedureBody, procedureMissing, procedureOffense, procedureTitle, procedureWhat, readProcedure, timeWord, type ProcedureEntry, type ProcedureOverview, type ProcedureSaved } from '../../shared/procedures';
import { placeAxis } from '../../shared/traitSuggest';
import { BROAD_EXPERIENCES, EXPERIENCE_KINDS, EXPERIENCE_SPANS, experienceName, type ExperienceKind, type ExperienceSpan } from '../../shared/experiences';
import type { Cadet, CadetDetail, CadetRecord, DisciplinePreview, Exemption, Experience, Team, CadetPunishments, WeekPunishment, WeekPunishments } from '../../shared/types';
import { commanderIds, getUserRow, staffIds, type UserRow } from './auth';
import { badRequest, clock, HttpError, forbidden, getSettings, notFound, nowIso, patchSchema, tz } from './core';
import { cadetAbsences } from './cadetAbsences';
import { db } from './db';
import { enforcedCase, inThresholdWeek, ladderStepOn, THRESHOLD_WHY, WEAPON_LEFT_WHY } from './discipline';
import { referForDiscipline } from './evaluations';
import { changed, logActivity, notify } from './journal';
import { isCommander, visibleTasks } from './taskRepo';
import { matchesSearch } from '../../shared/search';
import { cleanAnswers, isTalkType, talkText } from '../../shared/talks';
import { createTasks, isoDateTime, updateTask, weekForDate } from './taskService';
import { may } from './abilities';
import { weaponFormsOf } from './weaponForms';
import { experienceTracks } from './takpatz';

const today = () => localDateKey(clock.now(), tz());

// ---------------- teams ----------------

interface TeamRow {
  id: number;
  name: string;
  commander_id: number | null;
  commander_name: string | null;
  sort: number;
  cadet_count: number;
}

export function listTeams(): Team[] {
  return db()
    .all<TeamRow>(
      `SELECT t.*, u.display_name AS commander_name,
        (SELECT count(*) FROM cadets c WHERE c.team_id = t.id AND c.status = 'active') AS cadet_count
       FROM teams t LEFT JOIN users u ON u.id = t.commander_id`,
    )
    .map((r) => ({ id: r.id, name: r.name, commanderId: r.commander_id, commanderName: r.commander_name, sort: r.sort, cadetCount: r.cadet_count }))
    .sort((a, b) => a.sort - b.sort || byHe(a.name, b.name)); // teams are listed and offered by their number (1, 2, 3...)
}

export const teamSchema = z.object({
  name: z.string().trim().min(1, 'חובה לתת שם לצוות').max(60),
  commanderId: z.number().int().positive().nullable().optional().default(null),
  sort: z.number().int().min(0).max(100).optional(),
});

/** a new team's number: the one in its name ("צוות 3 - אלון") if no team has it yet, else after the last */
function newTeamNumber(name: string): number {
  const used = new Set(db().all<{ sort: number }>('SELECT sort FROM teams').map((r) => r.sort));
  const n = Number(/\d+/.exec(name)?.[0] ?? NaN);
  return Number.isInteger(n) && n >= 1 && n <= 100 && !used.has(n) ? n : Math.max(0, ...used) + 1;
}

export function saveTeam(actor: UserRow, raw: z.input<typeof teamSchema>, id?: number): number {
  const t = teamSchema.parse(raw);
  if (t.commanderId && !getUserRow(t.commanderId)?.active) throw badRequest('המפקד שנבחר אינו פעיל');
  if (id) {
    if (!db().get('SELECT 1 FROM teams WHERE id = ?', id)) throw notFound('הצוות לא נמצא');
    db().run('UPDATE teams SET name = ?, commander_id = ?, sort = coalesce(?, sort) WHERE id = ?', t.name, t.commanderId, t.sort ?? null, id);
  } else {
    const sort = t.sort ?? newTeamNumber(t.name);
    id = db().run('INSERT INTO teams(name, commander_id, sort, created_at) VALUES (?, ?, ?, ?)', t.name, t.commanderId, sort, nowIso()).id;
  }
  logActivity({ userId: actor.id, action: 'team', text: `${actor.display_name} עדכן את הצוות "${t.name}"` });
  changed('cadets');
  return id;
}

export function deleteTeam(id: number): void {
  db().run('DELETE FROM teams WHERE id = ?', id);
  changed('cadets');
}

// ---------------- cadets ----------------

export interface CadetRow {
  id: number;
  first_name: string;
  last_name: string;
  personal_number: string;
  team_id: number | null;
  team_name: string | null;
  team_commander_id: number | null;
  phone: string;
  emergency_name: string;
  emergency_relation: string;
  emergency_phone: string;
  emergency_address: string;
  notes: string;
  status: CadetStatus;
  status_reason: string;
}

const CADET_BASE = `
SELECT c.*, t.name AS team_name, t.commander_id AS team_commander_id
FROM cadets c LEFT JOIN teams t ON t.id = c.team_id
`;

export interface RecordRow {
  id: number;
  cadet_id: number;
  kind: RecordKind;
  title: string;
  body: string;
  category: string;
  score: number | null;
  follow_up: string;
  private: number;
  task_id: number | null;
  task_title: string | null;
  week_id: number | null;
  week_name: string | null;
  author_id: number;
  author_name: string;
  occurred_on: string;
  created_at: string;
  offense: string;
  formal: number;
  form: string | null;
  note_talk_at?: string | null;
  note_talk_by_name?: string | null;
}

export const RECORD_BASE = `
SELECT r.*, u.display_name AS author_name, t.title AS task_title, w.name AS week_name, (SELECT display_name FROM users WHERE id = r.note_talk_by) AS note_talk_by_name
FROM cadet_records r JOIN users u ON u.id = r.author_id
LEFT JOIN tasks t ON t.id = r.task_id LEFT JOIN weeks w ON w.id = r.week_id
`;

/** The cadet's personal file (talks, restricted records, notes, evaluation, committees): the commander, the
 *  commander of the cadet's team - or the staff, where the commander opened every team's files to them. */
export function canManageCadet(actor: UserRow, c: Pick<CadetRow, 'team_commander_id'>): boolean {
  return may(actor, 'cadetFiles') || (c.team_commander_id !== null && c.team_commander_id === actor.id);
}

/** The cadet's details (name, phone, team, status), exemptions and experiences: whoever manages the file - or
 *  the staff, where the commander lets them handle the cadets of every team. */
export function canEditCadet(actor: UserRow, c: Pick<CadetRow, 'team_commander_id'>): boolean {
  return canManageCadet(actor, c) || may(actor, 'cadets');
}

/** whose team commander the actor is: the cadet is theirs to move to another team, or to delete */
const commandsTeamOf = (actor: UserRow, c: Pick<CadetRow, 'team_commander_id'>) => c.team_commander_id !== null && c.team_commander_id === actor.id;

/** Moving the cadet to another team: the commander (and the staff he lets handle every team), or the cadet's team commander. */
export function canMoveCadet(actor: UserRow, c: Pick<CadetRow, 'team_commander_id'>): boolean {
  return may(actor, 'cadets') || commandsTeamOf(actor, c);
}

/** Deleting the cadet and every file of theirs: the course commander, or the cadet's team commander. */
export function canDeleteCadet(actor: UserRow, c: Pick<CadetRow, 'team_commander_id'>): boolean {
  return isCommander(actor) || commandsTeamOf(actor, c);
}

/** The cadet whose talk the actor may write (from a recording too): their team commander, or the course commander. */
export function talkCadet(actor: UserRow, cadetId: number | undefined): CadetRow {
  const c = cadetRow(cadetId ?? 0);
  if (!canManageCadet(actor, c)) throw forbidden('שיחות אישיות נרשמות על ידי מפקד הצוות או מפקד הקורס');
  return c;
}

/** Talks are always restricted; any record can be marked private. Discipline (the notes and every record of it) is
 * seen by the whole staff, every cadet's - unless marked private. */
export function canViewRecord(actor: UserRow, r: Pick<RecordRow, 'author_id' | 'private' | 'kind'>, c: Pick<CadetRow, 'team_commander_id'>): boolean {
  if (canManageCadet(actor, c) || r.author_id === actor.id) return true;
  if (r.private) return false;
  return r.kind === 'discipline' || !RESTRICTED_RECORD_KINDS.includes(r.kind);
}

export function cadetRow(id: number): CadetRow {
  const c = db().get<CadetRow>(`${CADET_BASE} WHERE c.id = ?`, id);
  if (!c) throw notFound('הצוער לא נמצא');
  return c;
}

export function toCadet(actor: UserRow, c: CadetRow, records: RecordRow[]): Cadet {
  const visible = records.filter((r) => canViewRecord(actor, r, c));
  const scores = visible.filter((r) => r.kind === 'evaluation' && r.score !== null).map((r) => r.score as number);
  return {
    id: c.id,
    firstName: c.first_name,
    lastName: c.last_name,
    fullName: `${c.first_name} ${c.last_name}`.trim(),
    personalNumber: c.personal_number,
    teamId: c.team_id,
    teamName: c.team_name,
    phone: c.phone,
    emergency: { name: c.emergency_name ?? '', relation: c.emergency_relation ?? '', phone: c.emergency_phone ?? '', address: c.emergency_address ?? '' },
    notes: canManageCadet(actor, c) ? c.notes : '',
    status: c.status,
    statusReason: c.status === 'active' ? '' : (c.status_reason ?? ''),
    recordCount: visible.length,
    lastRecordAt: visible.reduce<string | null>((m, r) => (m && m > r.created_at ? m : r.created_at), null),
    avgScore: scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10 : null,
    disciplineCount: visible.filter((r) => r.kind === 'discipline').length,
    disciplineNotes: visible.filter((r) => r.kind === 'discipline' && r.formal).length,
    exemptions: [
      ...new Set(
        db()
          .all<{ subject: string; until: string | null }>('SELECT subject, until FROM exemptions WHERE cadet_id = ? ORDER BY created_at', c.id)
          .filter((x) => exemptionActive(x.until))
          .map((x) => x.subject),
      ),
    ],
    notesCommittee: canManageCadet(actor, c)
      ? (db().get<{ id: number; decision: CommitteeDecision | null }>('SELECT id, decision FROM committees WHERE cadet_id = ? AND from_record IS NOT NULL ORDER BY referred_at DESC, id DESC LIMIT 1', c.id) ?? null)
      : null,
    talkCount: visible.filter((r) => r.kind === 'talk').length,
    canManage: canManageCadet(actor, c),
    canEdit: canEditCadet(actor, c),
    canMove: canMoveCadet(actor, c),
    canDelete: canDeleteCadet(actor, c),
  };
}

/**
 * For each discipline record: which time its offense happened to that cadet,
 * and its number among the cadet's discipline notes - counted over the whole
 * file, by date. Works on one cadet's records or on many cadets' at once.
 */
export function disciplineOrder(rows: RecordRow[]): Map<number, { occurrence: number | null; noteNumber: number | null }> {
  const sorted = rows.filter((r) => r.kind === 'discipline').sort((a, b) => a.occurred_on.localeCompare(b.occurred_on) || a.id - b.id);
  const seen = new Map<string, number>();
  const notes = new Map<number, number>();
  const out = new Map<number, { occurrence: number | null; noteNumber: number | null }>();
  // a weapon left is one offense however it was recorded (from the "+", by the ladder's case, in words)
  const weapon = new Map<string, boolean>();
  const isWeapon = (r: RecordRow) => {
    const k = `${r.offense}\u0000${r.title}`;
    if (!weapon.has(k)) weapon.set(k, isWeaponLeft(r.offense, r.title));
    return weapon.get(k)!;
  };
  for (const r of sorted) {
    const w = isWeapon(r);
    const key = `${r.cadet_id}|${w ? 'weapon_left' : r.offense}`;
    const occurrence = r.offense || w ? (seen.get(key) ?? 0) + 1 : null;
    if (r.offense || w) seen.set(key, occurrence!);
    const noteNumber = r.formal ? (notes.get(r.cadet_id) ?? 0) + 1 : null;
    if (noteNumber) notes.set(r.cadet_id, noteNumber);
    out.set(r.id, { occurrence, noteNumber });
  }
  return out;
}

export function toRecord(actor: UserRow, r: RecordRow, order?: Map<number, { occurrence: number | null; noteNumber: number | null }>): CadetRecord {
  return {
    id: r.id,
    cadetId: r.cadet_id,
    kind: r.kind,
    title: r.title,
    body: r.body,
    category: r.category,
    score: r.score,
    followUp: r.follow_up,
    private: !!r.private,
    taskId: r.task_id,
    taskTitle: r.task_title,
    weekId: r.week_id,
    weekName: r.week_name,
    authorId: r.author_id,
    authorName: r.author_name,
    occurredOn: r.occurred_on,
    createdAt: r.created_at,
    canDelete: isCommander(actor) || r.author_id === actor.id,
    offense: r.offense,
    occurrence: order?.get(r.id)?.occurrence ?? null,
    formal: !!r.formal,
    noteNumber: order?.get(r.id)?.noteNumber ?? null,
    noteTalk: r.kind === 'discipline' && r.formal && r.note_talk_at ? { at: r.note_talk_at, byName: r.note_talk_by_name ?? '' } : null,
    talk: r.kind === 'talk' ? talkAnswers(r.form) : null,
    canEdit: r.kind === 'talk' && (isCommander(actor) || r.author_id === actor.id),
  };
}

function talkAnswers(form: string | null): Record<string, string> | null {
  if (!form) return null;
  try {
    const v = JSON.parse(form) as { answers?: Record<string, string> };
    return v.answers && typeof v.answers === 'object' ? v.answers : null;
  } catch {
    return null;
  }
}

/** a talk filled in as a form: its text for search and the evaluation file, and what was agreed */
function talkForm(category: string, raw: Record<string, string>): { body: string; form: string; next: string } {
  if (!isTalkType(category)) throw badRequest('בחרו את סוג השיחה');
  const answers = cleanAnswers(category, raw);
  if (!Object.keys(answers).length) throw badRequest('השיחה ריקה - מלאו לפחות סעיף אחד');
  const body = talkText(category, answers);
  if (body.length > 30_000) throw badRequest('השיחה ארוכה מדי');
  return { body, form: JSON.stringify({ answers }), next: answers.next ?? '' };
}

/** a cadet row as lists order it */
const alphaKey = (r: { team_name: string | null; last_name: string; first_name: string }) => ({ team: r.team_name, last: r.last_name, first: r.first_name });

export function listCadets(actor: UserRow, filter: { teamId?: number; status?: string; q?: string } = {}): Cadet[] {
  const rows = db().all<CadetRow>(CADET_BASE).sort((x, y) => byTeamAndName(alphaKey(x), alphaKey(y)));
  const records = db().all<RecordRow>(`${RECORD_BASE}`);
  const byCadet = new Map<number, RecordRow[]>();
  for (const r of records) byCadet.set(r.cadet_id, [...(byCadet.get(r.cadet_id) ?? []), r]);
  const q = filter.q?.trim();
  return rows
    .filter((c) => !filter.teamId || c.team_id === filter.teamId)
    .filter((c) => !filter.status || filter.status === 'all' || c.status === filter.status)
    .filter((c) => !q || matchesSearch(q, c.first_name, c.last_name, c.personal_number, c.team_name))
    .map((c) => toCadet(actor, c, byCadet.get(c.id) ?? []));
}

export const cadetSchema = z.object({
  firstName: z.string().trim().min(1, 'חובה למלא שם פרטי').max(60),
  lastName: z.string().trim().max(60).optional().default(''),
  personalNumber: z.string().trim().max(20).optional().default(''),
  teamId: z.number().int().positive().nullable().optional().default(null),
  phone: z.string().trim().max(30).optional().default(''),
  emergency: z
    .object({
      name: z.string().trim().max(80).optional(),
      relation: z.string().trim().max(40).optional(),
      phone: z.string().trim().max(30).optional(),
      address: z.string().trim().max(200).optional(),
    })
    .optional(),
  notes: z.string().max(4000).optional().default(''),
  status: z.enum(CADET_STATUSES).optional().default('active'),
  statusReason: z.string().trim().max(1000).optional(),
});

function teamCommander(teamId: number | null | undefined): number | null {
  if (!teamId) return null;
  const t = db().get<{ commander_id: number | null }>('SELECT commander_id FROM teams WHERE id = ?', teamId);
  if (!t) throw badRequest('הצוות לא נמצא');
  return t.commander_id;
}

/** the cadet's status, as news to every staff member's phone (besides who changed it) */
function tellStaff(actor: UserRow, cadetId: number): void {
  const c = cadetRow(cadetId);
  const name = `${c.first_name} ${c.last_name}`.trim();
  const title =
    c.status === 'active' ? `${name} חזר לסטטוס פעיל` : c.status === 'dropped' ? `${name} - ${CADET_STATUS_LABELS.dropped}` : `${name} סיים את הקורס`;
  const body = [c.team_name, c.status !== 'active' && c.status_reason].filter(Boolean).join(' · ');
  notify([...commanderIds(), ...staffIds()], { type: 'cadet_status', category: 'info', title, body, link: `/cadets/${cadetId}`, ref: `cadet:${cadetId}` }, actor.id);
}

/** many cadets' status at once (the list's bulk action): one message, not one a cadet */
export function tellStaffMany(actor: UserRow, cadetIds: number[]): void {
  if (cadetIds.length === 1) return tellStaff(actor, cadetIds[0]);
  if (!cadetIds.length) return;
  const rows = cadetIds.map(cadetRow);
  const status = rows[0].status;
  const names = rows.map((c) => `${c.first_name} ${c.last_name}`.trim());
  const title = `${cadetIds.length} צוערים - ${status === 'active' ? 'חזרו לסטטוס פעיל' : status === 'graduated' ? 'סיימו את הקורס' : CADET_STATUS_LABELS.dropped}`;
  const body = names.length > 8 ? `${names.slice(0, 8).join(', ')} ועוד ${names.length - 8}` : names.join(', ');
  notify([...commanderIds(), ...staffIds()], { type: 'cadet_status', category: 'info', title, body, link: '/cadets' }, actor.id);
}

/** says the cadet's status to the staff again - e.g. once the reason is written */
export function announceCadetStatus(actor: UserRow, cadetId: number): number {
  const c = cadetRow(cadetId);
  if (!canEditCadet(actor, c)) throw forbidden();
  tellStaff(actor, cadetId);
  return [...new Set([...commanderIds(), ...staffIds()])].filter((u) => u !== actor.id).length;
}

export function createCadet(actor: UserRow, raw: z.input<typeof cadetSchema>): number {
  const c = cadetSchema.parse(raw);
  if (!may(actor, 'cadets') && teamCommander(c.teamId) !== actor.id) throw forbidden('ניתן להוסיף צוערים רק לצוות שבפיקודך');
  const at = nowIso();
  const id = db().run(
    'INSERT INTO cadets(first_name, last_name, personal_number, team_id, phone, emergency_name, emergency_relation, emergency_phone, emergency_address, notes, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    c.firstName,
    c.lastName,
    c.personalNumber,
    c.teamId,
    c.phone,
    c.emergency?.name ?? '',
    c.emergency?.relation ?? '',
    c.emergency?.phone ?? '',
    c.emergency?.address ?? '',
    c.notes,
    c.status,
    at,
    at,
  ).id;
  changed('cadets');
  return id;
}

/** returns whether the status changed; `quiet` leaves the news to the staff to the caller (a bulk change says it once) */
export function updateCadet(actor: UserRow, id: number, raw: Partial<z.input<typeof cadetSchema>>, { quiet = false } = {}): boolean {
  const cur = cadetRow(id);
  if (!canEditCadet(actor, cur)) throw forbidden();
  const p = patchSchema(cadetSchema).parse(raw);
  // the notes are the file's: whoever does not see them does not overwrite them either
  if (!canManageCadet(actor, cur)) delete p.notes;
  // moving a cadet between teams: the commander (and the staff he lets), or the cadet's team commander - to
  // another team; leaving a cadet with no team is the commander's
  if (p.teamId !== undefined && p.teamId !== cur.team_id) {
    if (!canMoveCadet(actor, cur)) throw forbidden('העברת צוער בין צוותים - למפקד הצוות שלו או למפקד הקורס');
    if (p.teamId === null && !may(actor, 'cadets')) throw forbidden('צוער בלי צוות - רק מפקד הקורס');
  }
  if (p.teamId) teamCommander(p.teamId);
  db().run(
    'UPDATE cadets SET first_name = ?, last_name = ?, personal_number = ?, team_id = ?, phone = ?, emergency_name = ?, emergency_relation = ?, emergency_phone = ?, emergency_address = ?, notes = ?, status = ?, updated_at = ? WHERE id = ?',
    p.firstName ?? cur.first_name,
    p.lastName ?? cur.last_name,
    p.personalNumber ?? cur.personal_number,
    p.teamId !== undefined ? p.teamId : cur.team_id,
    p.phone ?? cur.phone,
    p.emergency?.name ?? cur.emergency_name,
    p.emergency?.relation ?? cur.emergency_relation,
    p.emergency?.phone ?? cur.emergency_phone,
    p.emergency?.address ?? cur.emergency_address,
    p.notes ?? cur.notes,
    p.status ?? cur.status,
    nowIso(),
    id,
  );
  const status = p.status ?? cur.status;
  // why he left: kept while he is out of the course, gone once he is back
  const reason = status === 'active' ? '' : (p.statusReason ?? cur.status_reason ?? '');
  if (reason !== (cur.status_reason ?? '')) db().run('UPDATE cadets SET status_reason = ? WHERE id = ?', reason, id);
  if (status !== cur.status) {
    logActivity({ userId: actor.id, action: 'cadet_status', text: `${actor.display_name} עדכן את סטטוס הצוער ${cur.first_name} ${cur.last_name}` });
    if (!quiet) tellStaff(actor, id);
  }
  if (p.teamId !== undefined && p.teamId !== cur.team_id) {
    const to = p.teamId ? db().get<{ name: string }>('SELECT name FROM teams WHERE id = ?', p.teamId)?.name : null;
    logActivity({ userId: actor.id, action: 'cadet_team', text: `${actor.display_name} העביר את הצוער ${cur.first_name} ${cur.last_name} ${to ? `לצוות ${to}` : 'אל מחוץ לצוותים'}` });
  }
  changed('cadets');
  return status !== cur.status;
}

export function deleteCadet(actor: UserRow, id: number): void {
  const c = cadetRow(id);
  if (!canDeleteCadet(actor, c)) throw forbidden('מחיקת צוער - למפקד הצוות שלו או למפקד הקורס');
  db().run('DELETE FROM cadets WHERE id = ?', id);
  logActivity({ userId: actor.id, action: 'cadet_delete', text: `${actor.display_name} מחק את הצוער ${c.first_name} ${c.last_name}${c.team_name ? ` (${c.team_name})` : ''}` });
  changed('cadets', 'tasks');
}

export const importSchema = z.object({
  text: z.string().max(100_000),
  teamId: z.number().int().positive().nullable().optional(),
  /** a list of contacts for an emergency (pages/EmergencyPage.tsx): it fills the cadets there are, and adds none */
  contactsOnly: z.boolean().optional(),
});

const cleanNumber = (s: string) => s.replace(/\.0+$/, '').trim(); // 9397319.0 from a spreadsheet

/** A team name as written in a list, against the teams that exist: "אלון" finds "צוות 1 - אלון" and the other way round. */
function findTeam(teams: Map<string, number>, name: string): number | null {
  const exact = teams.get(name);
  if (exact) return exact;
  const parts = (n: string) => n.split(/\s+[-–]\s+/).map((p) => p.trim()).filter(Boolean);
  const wanted = parts(name);
  const hits = [...teams].filter(([t]) => parts(t).some((p) => wanted.includes(p)));
  return hits.length === 1 ? hits[0][1] : null;
}

export interface ImportResult {
  imported: number;
  /** already listed, with missing details filled from the list */
  updated: number;
  /** already listed as is */
  skipped: number;
  /** a row with no name whose phone or personal number is no cadet's: the contact it gave has no one to go to */
  unmatched: number;
  /** a list of contacts only: the rows whose cadet was not found, as the list names them */
  unmatchedNames: string[];
}

/** a name to compare: quotes, hyphens and spaces as one ("בן-דוד" and "בן דוד", "אבו ג'בל" and "אבו ג׳בל") */
const nameKey = (s: string) =>
  s
    .replace(/["'״׳`]/g, '')
    .replace(/[-־–]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Paste a list, one cadet per line. With a header row (e.g. "שם פרטי, שם משפחה,
 * מספר אישי, צוות") the columns are read by their titles; without one each line
 * is "full name [, personal number] [, phone] [, team]". Tabs, commas or
 * semicolons separate columns, so rows copied from Excel work. Teams that do not
 * exist are created. A cadet already listed (same personal number, or the same
 * name without a personal number) is not added again: only missing details are filled.
 * Each appended file may start a new header row with a different column order.
 */
export function importCadets(actor: UserRow, raw: z.input<typeof importSchema>): ImportResult {
  const { text, teamId, contactsOnly } = importSchema.parse(raw);
  const teams = new Map(listTeams().map((t) => [t.name.trim(), t.id]));
  type Existing = { id: number; first_name: string; last_name: string; personal_number: string; phone: string; team_id: number | null };
  const existing = db().all<Existing>('SELECT id, first_name, last_name, personal_number, phone, team_id FROM cadets');
  const byPn = new Map(existing.filter((c) => c.personal_number).map((c) => [c.personal_number, c]));
  const byPhone = (phone: string) => {
    const key = phoneKey(phone);
    const hits = key ? existing.filter((c) => phoneKey(c.phone) === key) : [];
    return hits.length === 1 ? hits[0] : undefined;
  };
  const fullName = (first: string, last: string) => `${first} ${last}`.replace(/\s+/g, ' ').trim();
  /**
   * The cadet of a name: a row with a personal number finds by name only one listed without a number (the same
   * name with another number is someone else); a row without one finds the one cadet of that name.
   */
  const byName = (name: string, pn: string) => {
    const key = nameKey(name);
    const hits = key ? existing.filter((c) => nameKey(fullName(c.first_name, c.last_name)) === key) : [];
    if (pn) return hits.find((c) => !c.personal_number);
    return hits.length === 1 ? hits[0] : undefined;
  };
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const split = (line: string) => line.split(line.includes('\t') ? '\t' : /;|,/).map((c) => c.trim());

  // a header row: at least two cells are known column titles (the contact's read around its "קרבה")
  let columns: (CadetColumn | null)[] | null = null;
  let previous: string[] | undefined;

  const result: ImportResult = { imported: 0, updated: 0, skipped: 0, unmatched: 0, unmatchedNames: [] };
  db().tx(() => {
    for (const line of lines) {
      const cols = split(line);
      const titles = resolveColumns(cols, previous);
      previous = cols;
      if (titles.filter(Boolean).length >= 2) {
        columns = titles;
        continue;
      }
      const get = (key: CadetColumn) => (columns && columns.indexOf(key) >= 0 ? (cols[columns.indexOf(key)] ?? '') : '');
      let first: string;
      let last: string;
      let pn: string;
      let phone: string;
      let teamName: string;
      if (columns) {
        const full = get('full').split(/\s+/).filter(Boolean);
        first = get('first') || full[0] || '';
        last = get('last') || (get('first') ? '' : full.slice(1).join(' '));
        pn = cleanNumber(get('pn'));
        phone = tidyPhone(get('phone'));
        teamName = get('team');
      } else {
        if (!cols[0] || /^(שם|name)/i.test(cols[0])) continue;
        const parts = cols[0].split(/\s+/);
        first = parts[0];
        last = parts.slice(1).join(' ');
        pn = cleanNumber(cols[1] ?? '');
        phone = cols[2] ?? '';
        teamName = cols[3] ?? '';
      }
      // the contact for an emergency, where the list has it
      const emergency = { name: get('cName'), relation: get('cRelation'), phone: tidyPhone(get('cPhone')), address: get('cAddress') };
      const hasEmergency = Object.values(emergency).some(Boolean);
      const name = fullName(first, last);
      const found = (pn && byPn.get(pn)) || (name ? byName(name, pn) : undefined) || (phone ? byPhone(phone) : undefined);

      // a list of contacts adds no cadet: a row whose cadet is not here is said by its name, to be put right
      if (contactsOnly && !found) {
        if (!first && !hasEmergency) continue;
        result.unmatched++;
        if (result.unmatchedNames.length < 100) result.unmatchedNames.push(name || phone || pn);
        continue;
      }

      // a row of a contact only - no name: it goes to the cadet of that phone or personal number
      if (!first) {
        if (!hasEmergency) continue;
        if (!found) {
          result.unmatched++;
          continue;
        }
      }

      let team = contactsOnly ? null : (teamId ?? null);
      if (first && !team && teamName && !contactsOnly) {
        team = findTeam(teams, teamName);
        if (!team) {
          team = db().run('INSERT INTO teams(name, sort, created_at) VALUES (?, ?, ?)', teamName, newTeamNumber(teamName), nowIso()).id;
          teams.set(teamName, team);
        }
      }

      if (found) {
        const changes: string[] = [];
        const values: (string | number | null)[] = [];
        if (team && !found.team_id) changes.push('team_id = ?'), values.push(team);
        if (pn && !found.personal_number) changes.push('personal_number = ?'), values.push(pn);
        if (phone && !found.phone) changes.push('phone = ?'), values.push(phone);
        // the contact as the list has it now
        if (hasEmergency) {
          const now = db().get<Record<string, string>>('SELECT emergency_name, emergency_relation, emergency_phone, emergency_address FROM cadets WHERE id = ?', found.id)!;
          for (const [k, v] of Object.entries(emergency))
            if (v && now[`emergency_${k}`] !== v) changes.push(`emergency_${k} = ?`), values.push(v);
        }
        if (changes.length) {
          db().run(`UPDATE cadets SET ${changes.join(', ')}, updated_at = ? WHERE id = ?`, ...values, nowIso(), found.id);
          Object.assign(found, { team_id: found.team_id ?? team, personal_number: found.personal_number || pn, phone: found.phone || phone });
          if (pn) byPn.set(pn, found);
          result.updated++;
        } else result.skipped++;
        continue;
      }
      const id = createCadet(actor, { firstName: first, lastName: last, personalNumber: pn, phone, teamId: team, emergency });
      const created = { id, first_name: first, last_name: last, personal_number: pn, phone, team_id: team };
      existing.push(created);
      if (pn) byPn.set(pn, created);
      result.imported++;
    }
    logActivity({
      userId: actor.id,
      action: 'cadets_import',
      text: contactsOnly
        ? `${actor.display_name} ייבא כתובות למקרה אסון: ${result.updated} צוערים עודכנו`
        : `${actor.display_name} ייבא רשימת צוערים: ${result.imported} חדשים, ${result.updated} עודכנו`,
    });
  });
  changed('cadets');
  return result;
}

// ---------------- records ----------------

export const recordSchema = z
  .object({
    kind: z.enum(RECORD_KINDS),
    title: z.string().trim().max(200).optional().default(''),
    body: z.string().trim().max(5000).optional().default(''),
    category: z.string().trim().max(60).optional().default(''),
    score: z.number().int().min(1).max(5).nullable().optional().default(null),
    followUp: z.string().trim().max(2000).optional().default(''),
    private: z.boolean().optional().default(false),
    occurredOn: z.string().refine(isDateKey, 'תאריך לא תקין').optional(),
    /** discipline: the offense from the enforcement ladder */
    offense: z.string().trim().max(300).optional().default(''),
    /** discipline: a discipline note (הערת משמעת) */
    formal: z.boolean().optional().default(false),
    followUpTask: z
      .object({ title: z.string().trim().min(1).max(200), deadline: isoDateTime, ownerId: z.number().int().positive().optional() })
      .optional(),
    /** a personal talk filled in as a form: the answers by field (shared/talks.ts) */
    answers: z.record(z.string(), z.string().max(4000)).optional(),
  })
  .refine((r) => r.kind !== 'evaluation' || r.score !== null, { message: 'יש לתת ציון להערכה (1-5)', path: ['score'] })
  .refine((r) => r.body || r.title || (r.kind === 'discipline' && r.offense) || (r.kind === 'talk' && r.answers), { message: 'יש לכתוב תוכן', path: ['body'] });

/** what a discipline record is for, in a few words: "טלפון", "איחור למסדר" */
export function disciplineWhat(r: { offense: string; title: string }): string {
  const proc = readProcedure(r.offense, r.title);
  return proc ? procedureWhat(proc) : r.offense ? r.offense.split(' · ').slice(-1)[0] : r.title || 'משמעת';
}

const formalNotes = (cadetId: number) =>
  db().get<{ n: number }>("SELECT count(*) AS n FROM cadet_records WHERE cadet_id = ? AND kind = 'discipline' AND formal = 1", cadetId)!.n;

/** a weapon left (הפקרת נשק): reported from the "+", recorded as the ladder's case, or written in the file by its name */
export function isWeaponLeft(offense: string, title: string): boolean {
  if (offense === procedureOffense({ kind: 'weapon_left' })) return true;
  const lc = enforcedCase(offense);
  if (lc && isCaseOf('weapon_left', lc.offense)) return true;
  return WEAPON_LEFT_WORDS.test(`${offense} ${title}`);
}

/** the cadet's first weapon left - no discipline note for it, whoever records it and however (the commander's
 * word): no other weapon left of theirs before it (on its day, one written before it) */
function firstWeaponLeft(cadetId: number, offense: string, title: string, day: string, id?: number): boolean {
  if (!isWeaponLeft(offense, title)) return false;
  return !db()
    .all<{ id: number; offense: string; title: string; occurred_on: string }>("SELECT id, offense, title, occurred_on FROM cadet_records WHERE cadet_id = ? AND kind = 'discipline'", cadetId)
    .some((r) => r.id !== id && isWeaponLeft(r.offense, r.title) && (r.occurred_on < day || (r.occurred_on === day && (id === undefined || r.id < id))));
}

/** told: how the team commander hears of it, when not as the kind's own word ("רישום משמעת") */
/**
 * A discipline note (הערת משמעת - the three that send a cadet to a committee) is the course commander's alone:
 * anyone else's record is kept as discipline, and the commander is asked - he turns it into a note (noteFromRecord)
 * `suggest`: the ladder says a note for this time
 */
export function addRecord(actor: UserRow, cadetId: number, raw: z.input<typeof recordSchema>, opts: { told?: string; suggest?: boolean; byLadder?: boolean } = {}): number {
  const c = cadetRow(cadetId);
  const r = recordSchema.parse(raw);
  const manage = canManageCadet(actor, c);
  if (MANAGER_RECORD_KINDS.includes(r.kind) && !manage) throw forbidden('שיחות אישיות נרשמות על ידי מפקד הצוות או מפקד הקורס');
  const occurredOn = r.occurredOn ?? today();
  const name = `${c.first_name} ${c.last_name}`.trim();
  const discipline = r.kind === 'discipline';
  const offense = discipline ? r.offense : '';
  const firstWeapon = discipline && firstWeaponLeft(cadetId, offense, r.title, occurredOn);
  // a discipline note: the course commander's, or the ladder's word on a report of not keeping to procedures
  const formal = discipline && !firstWeapon && ((r.formal && isCommander(actor)) || !!opts.byLadder);
  const askCommander = discipline && !formal && !isCommander(actor) && !firstWeapon && (r.formal || !!opts.suggest);
  const talk = r.kind === 'talk' && r.answers ? talkForm(r.category, r.answers) : null;
  let id = 0;
  db().tx(() => {
    let taskId: number | null = null;
    if (r.followUpTask) {
      const owner = r.followUpTask.ownerId ?? actor.id;
      if (owner !== actor.id && !manage) throw forbidden('ניתן לפתוח משימת המשך רק לעצמך');
      [taskId] = createTasks(
        actor,
        {
          title: r.followUpTask.title,
          description: `בעקבות ${r.kind === 'talk' ? 'שיחה אישית' : 'רישום'} עם הצוער ${name}`,
          ownerIds: [owner],
          deadline: r.followUpTask.deadline,
          domain: 'צוערים',
          cadetId,
          visibility: RESTRICTED_RECORD_KINDS.includes(r.kind) || r.private ? 'private' : 'normal',
        },
        { system: manage },
      );
    }
    id = db().run(
      `INSERT INTO cadet_records(cadet_id, kind, title, body, category, score, follow_up, private, task_id, week_id, author_id, occurred_on, created_at, offense, formal, form)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      cadetId,
      r.kind,
      r.title || (offense ? offense.split(' · ').pop()! : ''),
      talk ? talk.body : r.body,
      r.category,
      r.kind === 'evaluation' ? r.score : null,
      talk ? talk.next : r.followUp,
      r.private,
      taskId,
      weekForDate(occurredOn),
      actor.id,
      occurredOn,
      nowIso(),
      offense,
      formal,
      talk?.form ?? null,
    ).id;
    if (formal) disciplineNoteGiven(actor, c, name, id);
    if (askCommander) {
      notify(
        commanderIds(),
        { type: 'cadet_record', category: 'action', title: `${actor.display_name} ממליץ על הערת משמעת ל${name}`, body: `${r.title || offense.split(' · ').pop() || 'רישום משמעת'} - בתיק הצוער אפשר להפוך את הרישום להערת משמעת`, link: `/cadets/${cadetId}` },
        actor.id,
      );
    }
    // someone else wrote in the file of a cadet of the team: its commander hears (a discipline note, above, already)
    const told = r.kind === 'evaluation' ? 'הערכה' : r.kind === 'note' ? 'הערה' : discipline && !formal ? (opts.told ?? 'רישום משמעת') : null;
    if (told && c.team_commander_id && c.team_commander_id !== actor.id) {
      notify([c.team_commander_id], { type: 'cadet_record', category: 'info', title: `${actor.display_name} הוסיף ${told} על ${name}`, link: `/cadets/${cadetId}` }, actor.id);
    }
  });
  changed('cadets');
  return id;
}

const procedureSchema = z
  .object({
    cadetId: z.number().int().positive(),
    kind: z.enum(PROCEDURE_KINDS),
    other: z.string().trim().max(PROCEDURE_LIMITS.other, `מה לא נשמר - עד ${PROCEDURE_LIMITS.other} תווים`).optional().default(''),
    situation: z.string().trim().max(PROCEDURE_LIMITS.situation, `הסיטואציה - עד ${PROCEDURE_LIMITS.situation} תווים`).optional().default(''),
    dress: z.array(z.enum(DRESS_ITEMS)).max(DRESS_ITEMS.length).optional().default([]),
    details: z.string().trim().max(PROCEDURE_LIMITS.details, `פירוט - עד ${PROCEDURE_LIMITS.details} תווים`).optional().default(''),
    /** the case on the course's enforcement ladder it is reported as ("קטגוריה · מקרה") */
    ladder: z.string().trim().max(300).optional().default(''),
    /** saved as a discipline note (הערת משמעת) - as the ladder says, or as the one reporting chose */
    formal: z.boolean().optional().default(false),
  })
  .superRefine((r, ctx) => {
    const missing = procedureMissing(r);
    if (missing.length) ctx.addIssue({ code: 'custom', message: `חסר: ${missing.join(', ')}` });
  });

/**
 * Not keeping to procedures (shared/procedures.ts), reported by any staff member: a discipline record in the
 * cadet's file - seen, as all discipline, by its writer, the team commander and the course commander - its
 * kind counted on its own. The answer says which time this is.
 */
/**
 * A report from the "+": kept in the cadet's file as discipline. Reported as a case of the ladder, it is counted
 * with that case's own records too (written in the cadet's file by its name), the step the ladder gives for this
 * time - on this day: the course's rule for the week - is written with it, and what to do now goes back to the
 * one reporting.
 */
export function reportProcedure(actor: UserRow, raw: unknown): ProcedureSaved {
  const r = procedureSchema.parse(raw);
  const offense = procedureOffense(r);
  const p = disciplinePreview(r.cadetId, offense, r.ladder);
  const step = p.step ?? null;
  // the threshold week, or a weapon left the first time: no discipline note, whoever reports
  if (p.threshold || p.noNote) r.formal = false;
  // the ladder says a discipline note: into the file as one, whoever reports (the commander may choose otherwise)
  const byLadder = !p.threshold && !p.noNote && !!step?.note && !isCommander(actor);
  const body = [procedureBody(r), p.threshold && !step ? 'שבוע סף: ללא עונש' : '', step ? `לפי מדרג האכיפה (${timeWord(p.occurrence)}): ${step.text.replace(/\n/g, ' · ')}` : ''].filter(Boolean).join('\n');
  const recordId = addRecord(actor, r.cadetId, { kind: 'discipline', offense, title: procedureTitle(r), body, formal: r.formal }, { told: `רישום אי עמידה בנהלים (${procedureWhat(r)})`, suggest: !!step?.note, byLadder });
  const formal = !!db().get<{ formal: number }>('SELECT formal FROM cadet_records WHERE id = ?', recordId)?.formal;
  return {
    recordId,
    occurrence: p.occurrence,
    offense: p.step !== undefined ? r.ladder : null,
    step,
    beyond: !!p.beyond,
    why: p.why ?? null,
    formal,
    notes: formalNotes(r.cadetId),
    committee: formal && !!db().get('SELECT 1 FROM committees WHERE cadet_id = ? AND decision IS NULL', r.cadetId),
  };
}

/**
 * Every report of not keeping to procedures the user may see - as with all discipline: the commander (or
 * the staff, where every file is open to them) every report; a team commander those on the cadets of their
 * teams, and their own; anyone else their own. Each with which time its kind was for the cadet.
 */
export function procedureOverview(actor: UserRow): ProcedureOverview {
  const cadets = new Map(db().all<CadetRow>(CADET_BASE).map((c) => [c.id, c]));
  const rows = db().all<RecordRow>(`${RECORD_BASE} WHERE r.kind = 'discipline' AND r.offense LIKE ? ORDER BY r.occurred_on DESC, r.id DESC`, `${PROCEDURE_SUBJECT} · %`);
  const order = disciplineOrder(rows);
  const entries: ProcedureEntry[] = [];
  for (const r of rows) {
    const c = cadets.get(r.cadet_id);
    const p = readProcedure(r.offense, r.title);
    if (!c || !p || !canViewRecord(actor, r, c)) continue;
    entries.push({
      id: r.id,
      cadetId: c.id,
      cadetName: `${c.first_name} ${c.last_name}`.trim(),
      teamId: c.team_id,
      teamName: c.team_name,
      cadetStatus: c.status,
      occurredOn: r.occurred_on,
      ...p,
      body: r.body,
      authorName: r.author_name,
      occurrence: order.get(r.id)?.occurrence ?? null,
      canDelete: isCommander(actor) || r.author_id === actor.id,
    });
  }
  // discipline is seen by the whole staff
  const scope = 'all' as const;
  void cadets;
  return { scope, entries };
}

/** the step a report wrote into its body: "לפי מדרג האכיפה (פעם שנייה): ריתוק · הערת משמעת" */
const STEP_LINE = /^לפי מדרג האכיפה \([^)]*\): (.*)$/m;
/** what V102/V109 wrote into a cadet's first weapon left */
const FIRST_WEAPON_MARK = /\s*\(הפקרת נשק ראשונה - ללא הערת משמעת\)/;

/**
 * Who gets a punishment for what happened between two days (the weekly's window): every discipline record the
 * user may see, with the step the enforcement ladder gives - written into a report from the "+", or worked out
 * from the ladder for a record written in the cadet's file. By team, then by name, then by day.
 */
/** a cadet's discipline so far (the weekly page's window): each record with its punishment, the notes and the committee */
export function cadetPunishments(actor: UserRow, cadetId: number): CadetPunishments {
  const c = db().get<CadetRow>(`${CADET_BASE} WHERE c.id = ?`, cadetId);
  if (!c) throw notFound('הצוער לא נמצא');
  const rows = weekPunishments(actor, '0000-01-01', '9999-12-31', cadetId).rows.sort((a, b) => a.occurredOn.localeCompare(b.occurredOn) || a.recordId - b.recordId);
  return {
    cadetId,
    cadetName: `${c.first_name} ${c.last_name}`.trim(),
    teamName: c.team_name,
    rows,
    notes: formalNotes(cadetId),
    limit: DISCIPLINE_NOTE_LIMIT,
    committeeOpen: !!db().get('SELECT 1 FROM committees WHERE cadet_id = ? AND decision IS NULL', cadetId),
  };
}

export function weekPunishments(actor: UserRow, since: string, until: string, onlyCadet?: number): WeekPunishments {
  const cadets = new Map(db().all<CadetRow>(CADET_BASE).map((c) => [c.id, c]));
  const all = db().all<RecordRow>(`${RECORD_BASE} WHERE r.kind = 'discipline' ORDER BY r.occurred_on, r.id`);
  const order = disciplineOrder(all);
  const rows: WeekPunishment[] = [];
  for (const r of all) {
    if (r.occurred_on < since || r.occurred_on > until || (onlyCadet !== undefined && r.cadet_id !== onlyCadet)) continue;
    const c = cadets.get(r.cadet_id);
    if (!c || !canViewRecord(actor, r, c)) continue;
    const occurrence = order.get(r.id)?.occurrence ?? null;
    const proc = readProcedure(r.offense, r.title);
    const what = disciplineWhat(r);
    let punishment = '';
    let note = !!r.formal;
    let committee = false;
    let none = false;
    const weaponLeft = isWeaponLeft(r.offense, r.title);
    let written = r.body.match(STEP_LINE)?.[1]?.trim();
    // a weapon left taken for the first when it was not (an earlier one recorded in other words): its "first time"
    // words are not its punishment
    if (written && weaponLeft && occurrence !== null && occurrence >= 2 && FIRST_WEAPON_MARK.test(written))
      written = written.replace(FIRST_WEAPON_MARK, '').replace(/^(?:ללא עונש נוסף|ללא הערת משמעת)$/, '').trim() || undefined;
    if (/^שבוע סף: ללא עונש$/m.test(r.body) || written?.includes('ללא עונש')) {
      none = true;
      punishment = 'ללא עונש - שבוע סף';
    } else if (written) {
      punishment = written;
      note = note || /הערת משמעת/.test(written.replace(/ללא הערת משמעת/g, ''));
    } else if (!proc && r.offense && occurrence) {
      const lc = enforcedCase(r.offense);
      const step = lc ? ladderStepOn(lc.offense, lc.letters, occurrence, r.occurred_on).step : null;
      if (step) {
        none = step.text.includes('ללא עונש');
        punishment = step.text.replace(/\n/g, ' · ');
        note = note || step.note;
        committee = step.committee;
      }
    }
    if (!punishment && r.formal) punishment = 'הערת משמעת';
    // a weapon left: a discipline note from the second time on, whatever was written when it was reported (a step
    // written before the rule, or counted apart from a weapon left recorded another way)
    if (!none && occurrence !== null && occurrence >= 2 && !note && weaponLeft) note = true;
    // a discipline note is said in the punishment, whatever was written with it
    if (note && !/הערת משמעת/.test(punishment.replace(/ללא הערת משמעת/g, ''))) punishment = punishment ? `${punishment} · הערת משמעת` : 'הערת משמעת';
    rows.push({
      recordId: r.id,
      cadetId: c.id,
      cadetName: `${c.first_name} ${c.last_name}`.trim(),
      teamName: c.team_name,
      occurredOn: r.occurred_on,
      what,
      occurrence,
      punishment,
      note,
      committee: committee || /ועדה/.test(punishment),
      none,
      authorName: r.author_name,
    });
  }
  rows.sort((a, b) => byHe(a.teamName ?? '', b.teamName ?? '') || byHe(a.cadetName, b.cadetName) || a.occurredOn.localeCompare(b.occurredOn) || a.recordId - b.recordId);
  // discipline is seen by the whole staff
  const scope = 'all' as const;
  return { scope, rows };
}

/**
 * A discipline note was recorded: the commanders hear of it, and the note that
 * reaches the limit sends an active cadet to an evaluation committee - unless
 * one is already open. The committee remembers the note, so that deleting a
 * note (a mistake) before it decides cancels the referral.
 */
function disciplineNoteGiven(actor: UserRow, c: CadetRow, name: string, recordId: number): void {
  const notes = formalNotes(c.id);
  const to = [...commanderIds(), c.team_commander_id];
  if (notes >= DISCIPLINE_NOTE_LIMIT && c.status === 'active' && !db().get('SELECT 1 FROM committees WHERE cadet_id = ? AND decision IS NULL', c.id)) {
    referForDiscipline(actor, c.id, recordId, notes);
    notify(
      to,
      { type: 'committee', category: 'exception', title: `${name} קיבל הערת משמעת ${notes} מתוך ${DISCIPLINE_NOTE_LIMIT} ועולה ${committeeTo(DISCIPLINE_COMMITTEE_KIND)}`, link: `/evaluations/${c.id}` },
      actor.id,
    );
    return;
  }
  notify(to, { type: 'cadet_record', category: 'exception', title: `${actor.display_name} נתן הערת משמעת ל${name} (${notes} מתוך ${DISCIPLINE_NOTE_LIMIT})`, link: `/cadets/${c.id}` }, actor.id);
}

const talkEditSchema = z.object({
  category: z.string().trim().max(60),
  occurredOn: z.string().refine(isDateKey, 'תאריך לא תקין').optional(),
  answers: z.record(z.string(), z.string().max(4000)),
});

/** a talk completed after it was first written: by its writer, or the course commander */
export function updateTalk(actor: UserRow, id: number, raw: unknown): number {
  const r = db().get<{ author_id: number; cadet_id: number; kind: string }>('SELECT author_id, cadet_id, kind FROM cadet_records WHERE id = ?', id);
  if (!r || r.kind !== 'talk') throw notFound('השיחה לא נמצאה');
  if (!isCommander(actor) && r.author_id !== actor.id) throw forbidden('את השיחה משלים מי שכתב אותה, או מפקד הקורס');
  const p = talkEditSchema.parse(raw);
  const talk = talkForm(p.category, p.answers);
  const on = p.occurredOn;
  db().run(
    `UPDATE cadet_records SET category = ?, body = ?, form = ?, follow_up = ?${on ? ', occurred_on = ?, week_id = ?' : ''} WHERE id = ?`,
    ...[p.category, talk.body, talk.form, talk.next, ...(on ? [on, weekForDate(on)] : []), id],
  );
  changed('cadets');
  return r.cadet_id;
}

/** the course commander turns a discipline record (his or another's) into a discipline note */
export function noteFromRecord(actor: UserRow, id: number): number {
  if (!isCommander(actor)) throw forbidden('הערת משמעת ניתנת רק על ידי מפקד הקורס');
  const r = db().get<{ cadet_id: number; kind: string; formal: number; offense: string; title: string; occurred_on: string }>('SELECT cadet_id, kind, formal, offense, title, occurred_on FROM cadet_records WHERE id = ?', id);
  if (!r) throw notFound();
  if (r.kind !== 'discipline') throw badRequest('רק רישום משמעת אפשר להפוך להערת משמעת');
  if (r.formal) return r.cadet_id;
  if (firstWeaponLeft(r.cadet_id, r.offense, r.title, r.occurred_on, id)) throw badRequest(`${WEAPON_LEFT_WHY} - זו הפעם הראשונה של הצוער`);
  const c = cadetRow(r.cadet_id);
  db().tx(() => {
    db().run('UPDATE cadet_records SET formal = 1 WHERE id = ?', id);
    disciplineNoteGiven(actor, c, `${c.first_name} ${c.last_name}`.trim(), id);
  });
  changed('cadets');
  return r.cadet_id;
}

export function deleteRecord(actor: UserRow, id: number): void {
  const r = db().get<{ author_id: number; cadet_id: number; formal: number }>('SELECT author_id, cadet_id, formal FROM cadet_records WHERE id = ?', id);
  if (!r) throw notFound();
  if (!isCommander(actor) && r.author_id !== actor.id) throw forbidden();
  db().tx(() => {
    db().run('DELETE FROM cadet_records WHERE id = ?', id);
    // fewer notes than the limit: a committee the notes opened, still undecided, is cancelled
    if (r.formal && formalNotes(r.cadet_id) < DISCIPLINE_NOTE_LIMIT) {
      const c = cadetRow(r.cadet_id);
      if (db().run('DELETE FROM committees WHERE cadet_id = ? AND from_record IS NOT NULL AND decision IS NULL', c.id).changes) {
        logActivity({ userId: actor.id, action: 'committee_referral', text: `הערת משמעת של ${c.first_name} ${c.last_name} נמחקה - ההעברה ${committeeTo(DISCIPLINE_COMMITTEE_KIND)} בוטלה` });
      }
    }
  });
  changed('cadets');
}

/**
 * Discipline is recorded by any staff member, but seen only by its writer, the team commander and the course
 * commander. Whoever records it without seeing the rest is told what the record shows once saved: which
 * time the offense is, and the discipline notes so far (and whether a note now goes to a committee).
 */
export function disciplinePreview(cadetId: number, offense: string, ladder?: string, day?: string): DisciplinePreview {
  const c = cadetRow(cadetId);
  // as a case of the ladder (a report from the "+"): counted with the case's own records too
  const lc = enforcedCase(ladder);
  const weaponLeft = lc ? isCaseOf('weapon_left', lc.offense) : isWeaponLeft(offense, '');
  // a weapon left: every one before it, however it was recorded
  const prior = weaponLeft
    ? db()
        .all<{ offense: string; title: string }>("SELECT offense, title FROM cadet_records WHERE cadet_id = ? AND kind = 'discipline' AND occurred_on <= ?", cadetId, day ?? today())
        .filter((r) => isWeaponLeft(r.offense, r.title)).length
    : offense
      ? db().get<{ n: number }>("SELECT count(*) AS n FROM cadet_records WHERE cadet_id = ? AND kind = 'discipline' AND offense IN (?, ?)", cadetId, offense, lc?.offense.key ?? offense)!.n
      : 0;
  const notes = formalNotes(cadetId);
  const open = !!db().get('SELECT 1 FROM committees WHERE cadet_id = ? AND decision IS NULL', cadetId);
  const out: DisciplinePreview = { occurrence: prior + 1, notes, refers: c.status === 'active' && notes + 1 >= DISCIPLINE_NOTE_LIMIT && !open };
  // not keeping to procedures in the threshold week: recorded and counted, not punished
  if ((lc || offense.startsWith(`${PROCEDURE_SUBJECT} · `)) && inThresholdWeek(day ?? today())) Object.assign(out, { threshold: true, why: THRESHOLD_WHY });
  // a weapon left the first time: no discipline note - it is the second time's
  if (weaponLeft && out.occurrence === 1) Object.assign(out, { noNote: true, why: out.why ?? WEAPON_LEFT_WHY });
  return lc ? { ...out, ...ladderStepOn(lc.offense, lc.letters, out.occurrence, day ?? today()) } : out;
}

export function cadetDetail(actor: UserRow, id: number): CadetDetail {
  const c = cadetRow(id);
  const rows = db().all<RecordRow>(`${RECORD_BASE} WHERE r.cadet_id = ? ORDER BY r.occurred_on DESC, r.id DESC`, id);
  const visible = rows.filter((r) => canViewRecord(actor, r, c));
  const order = disciplineOrder(rows);
  return {
    cadet: toCadet(actor, c, rows),
    exemptions: listExemptions(actor, { cadetId: id }),
    records: visible.map((r) => toRecord(actor, r, order)),
    experiences: listExperiences(actor, { cadetId: id }),
    tasks: visibleTasks(actor, 't.cadet_id = ?', id),
    scores: visible
      .filter((r) => r.kind === 'evaluation' && r.score !== null)
      .map((r) => ({ date: r.occurred_on, criterion: r.category || 'כללי', score: r.score as number }))
      .sort((a, b) => a.date.localeCompare(b.date)),
    weaponForms: weaponFormsOf(actor, c),
    absences: cadetAbsences(actor, id, canManageCadet(actor, c)),
  };
}

// ---------------- exemptions ----------------

interface ExemptionRow {
  id: number;
  cadet_id: number;
  cadet_name: string;
  team_name: string | null;
  team_commander_id: number | null;
  subject: string;
  details: string;
  reason: string;
  until: string | null;
  created_by_name: string | null;
  created_at: string;
}

const EXEMPTION_BASE = `
SELECT x.*, trim(c.first_name || ' ' || c.last_name) AS cadet_name, t.name AS team_name, t.commander_id AS team_commander_id, u.display_name AS created_by_name
FROM exemptions x JOIN cadets c ON c.id = x.cadet_id LEFT JOIN teams t ON t.id = c.team_id LEFT JOIN users u ON u.id = x.created_by
`;

/** an exemption counts through its last day; without one, until further notice */
function exemptionActive(until: string | null): boolean {
  return !until || until >= today();
}

function toExemption(actor: UserRow, r: ExemptionRow): Exemption {
  const manage = canManageCadet(actor, r);
  return {
    id: r.id,
    cadetId: r.cadet_id,
    cadetName: r.cadet_name,
    teamName: r.team_name,
    subject: r.subject,
    details: r.details,
    reason: manage ? r.reason : '',
    until: r.until,
    active: exemptionActive(r.until),
    createdByName: r.created_by_name,
    createdAt: r.created_at,
    canDelete: manage,
  };
}

/** One cadet's exemptions (current first), or the current ones of all active cadets. */
export function listExemptions(actor: UserRow, filter: { cadetId?: number } = {}): Exemption[] {
  const rows = filter.cadetId
    ? db().all<ExemptionRow>(`${EXEMPTION_BASE} WHERE x.cadet_id = ? ORDER BY x.created_at DESC`, filter.cadetId)
    : db()
        .all<ExemptionRow>(`${EXEMPTION_BASE} WHERE c.status = 'active' ORDER BY x.created_at`)
        .filter((r) => exemptionActive(r.until))
        .sort((x, y) => byTeamAndName({ team: x.team_name, last: x.cadet_name, first: '' }, { team: y.team_name, last: y.cadet_name, first: '' }));
  return rows.map((r) => toExemption(actor, r)).sort((a, b) => Number(b.active) - Number(a.active));
}

export const exemptionSchema = z.object({
  subject: z.string().trim().min(1, 'ממה הצוער פטור?').max(80),
  details: z.string().trim().max(300).optional().default(''),
  reason: z.string().trim().max(1000).optional().default(''),
  until: z.string().refine(isDateKey, 'תאריך לא תקין').nullable().optional().default(null),
});

/** Records an exemption; every staff member hears of it, so nobody remarks on what was allowed. */
export function addExemption(actor: UserRow, cadetId: number, raw: z.input<typeof exemptionSchema>): number {
  const c = cadetRow(cadetId);
  if (!canEditCadet(actor, c)) throw forbidden('פטורים נרשמים על ידי מפקד הצוות או מפקד הקורס');
  const x = exemptionSchema.parse(raw);
  if (x.until && x.until < today()) throw badRequest('תאריך הסיום כבר עבר');
  const name = `${c.first_name} ${c.last_name}`.trim();
  const id = db().tx(() => {
    const id = db().run('INSERT INTO exemptions(cadet_id, subject, details, reason, until, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', cadetId, x.subject, x.details, x.reason, x.until, actor.id, nowIso()).id;
    const when = x.until ? ` עד ${x.until.split('-').reverse().slice(0, 2).join('.')}` : '';
    logActivity({ userId: actor.id, action: 'exemption', text: `${actor.display_name} רשם פטור ל${name}: ${x.subject}${when}` });
    const staff = db().all<{ id: number }>('SELECT id FROM users WHERE active = 1').map((u) => u.id);
    notify(staff, { type: 'exemption', category: 'info', title: `פטור: ${name} - ${x.subject}${when}`, body: x.details, link: `/cadets/${cadetId}` }, actor.id);
    return id;
  });
  changed('cadets');
  return id;
}

export function deleteExemption(actor: UserRow, id: number): number {
  const r = db().get<ExemptionRow>(`${EXEMPTION_BASE} WHERE x.id = ?`, id);
  if (!r) throw notFound('הפטור לא נמצא');
  if (!canEditCadet(actor, r)) throw forbidden();
  db().run('DELETE FROM exemptions WHERE id = ?', id);
  changed('cadets');
  return r.cadet_id;
}

// ---------------- experiences ----------------

interface ExperienceRow {
  id: number;
  cadet_id: number;
  cadet_name: string;
  team_name: string | null;
  team_commander_id: number | null;
  kind: ExperienceKind;
  span: ExperienceSpan | null;
  /** the takpatz final placement it follows (takpatzWeeks.ts) */
  placement_id?: number | null;
  role: string;
  week_id: number | null;
  week_name: string | null;
  event_id: number | null;
  event_title: string | null;
  start_date: string;
  end_date: string;
  goals: string;
  mentor_id: number | null;
  mentor_name: string | null;
  status: 'planned' | 'done';
  strengths: string;
  improvements: string;
  feedback: string;
  /** feedback in the course's format, as JSON (shared/experienceFeedback.ts) */
  feedback_form: string | null;
  score: number | null;
  evaluated_by_name: string | null;
  evaluated_at: string | null;
  feedback_record_id: number | null;
  created_by: number;
  feedback_task_id: number | null;
  marked_at: string | null;
  marked_by_name: string | null;
}

const EXP_BASE = `
SELECT x.*, trim(c.first_name || ' ' || c.last_name) AS cadet_name, tm.name AS team_name, tm.commander_id AS team_commander_id,
  w.name AS week_name, e.title AS event_title, m.display_name AS mentor_name, ev.display_name AS evaluated_by_name, mk.display_name AS marked_by_name,
  (SELECT t.id FROM tasks t WHERE t.experience_id = x.id ORDER BY t.id LIMIT 1) AS feedback_task_id
FROM experiences x
JOIN cadets c ON c.id = x.cadet_id
LEFT JOIN teams tm ON tm.id = c.team_id
LEFT JOIN weeks w ON w.id = x.week_id
LEFT JOIN events e ON e.id = x.event_id AND e.deleted_at IS NULL
LEFT JOIN users m ON m.id = x.mentor_id
LEFT JOIN users ev ON ev.id = x.evaluated_by
LEFT JOIN users mk ON mk.id = x.marked_by
`;

function phaseOf(x: Pick<ExperienceRow, 'status' | 'start_date' | 'end_date'>): Experience['phase'] {
  if (x.status === 'done') return 'done';
  const t = today();
  if (t < x.start_date) return 'planned';
  if (t <= x.end_date) return 'active';
  return 'awaiting_feedback';
}

/** whom the commander chose to follow the experiences of every team (settings) */
export const isExperienceTracker = (actor: UserRow) => getSettings().experienceTrackers.includes(actor.id);

function experiencePerms(actor: UserRow, x: ExperienceRow) {
  const teamCmd = x.team_commander_id === actor.id;
  // the feedback is the cadet's file; the placement is the cadets' handling
  const files = may(actor, 'cadetFiles');
  const tracker = isExperienceTracker(actor);
  const seeFeedback = files || teamCmd || tracker || x.mentor_id === actor.id || x.created_by === actor.id;
  return {
    canSeeFeedback: seeFeedback,
    canEdit: teamCmd || x.created_by === actor.id || may(actor, 'cadets'),
    canGiveFeedback: files || teamCmd || x.mentor_id === actor.id,
    canMark: isCommander(actor) || tracker || teamCmd || x.mentor_id === actor.id,
  };
}

function toExperience(actor: UserRow, x: ExperienceRow): Experience {
  const p = experiencePerms(actor, x);
  return {
    id: x.id,
    cadetId: x.cadet_id,
    cadetName: x.cadet_name,
    teamName: x.team_name,
    kind: x.kind,
    span: x.span,
    role: x.role,
    weekId: x.week_id,
    weekName: x.week_name,
    eventId: x.event_id,
    eventTitle: x.event_title,
    startDate: x.start_date,
    endDate: x.end_date,
    goals: x.goals,
    mentorId: x.mentor_id,
    mentorName: x.mentor_name,
    status: x.status,
    phase: phaseOf(x),
    strengths: p.canSeeFeedback ? x.strengths : '',
    improvements: p.canSeeFeedback ? x.improvements : '',
    feedback: p.canSeeFeedback ? x.feedback : '',
    feedbackForm: p.canSeeFeedback ? readFeedbackForm(x.feedback_form) : null,
    score: p.canSeeFeedback ? x.score : null,
    evaluatedByName: x.evaluated_by_name,
    evaluatedAt: x.evaluated_at,
    feedbackTaskId: x.feedback_task_id,
    markedAt: x.marked_at,
    markedByName: x.marked_by_name,
    ...p,
  };
}

/** marked in the tracking (or the mark taken off) - by the cadet's team commander, the mentor, the commander or a tracker */
export function markExperience(actor: UserRow, id: number, marked: boolean): void {
  const x = experienceRow(id);
  if (!experiencePerms(actor, x).canMark) throw forbidden('מסמנים במעקב: מפקד הצוות, החונך, מפקד הקורס ומי שהמפקד בחר לעקוב');
  db().run('UPDATE experiences SET marked_at = ?, marked_by = ? WHERE id = ?', marked ? nowIso() : null, marked ? actor.id : null, id);
  changed('cadets');
}

/**
 * An event in the schedule moved to another day: the roles cadets hold in it still to happen move with it,
 * their feedback tasks too (in the caller's transaction).
 */
export function followEvent(actor: UserRow, eventId: number, days: number): number {
  if (!days) return 0;
  const moved = db().all<ExperienceRow>(`${EXP_BASE} WHERE x.event_id = ? AND x.status = 'planned'`, eventId);
  for (const x of moved) {
    const start = addDays(x.start_date, days);
    const end = addDays(x.end_date, days);
    db().run('UPDATE experiences SET start_date = ?, end_date = ?, week_id = ? WHERE id = ?', start, end, weekForDate(start), x.id);
    keepFeedbackTask(actor, x.id, x.mentor_id, end, end !== x.end_date);
  }
  if (moved.length) changed('cadets', 'tasks');
  return moved.length;
}

/** the open feedback task of an experience in step with its mentor and its end; then it may open now */
function keepFeedbackTask(actor: UserRow, id: number, mentor: number | null, end: string, endMoved: boolean): void {
  const task = db().get<{ id: number; status: string; owner_id: number; deadline: string }>(
    "SELECT id, status, owner_id, deadline FROM tasks WHERE experience_id = ? AND status NOT IN ('done', 'cancelled') ORDER BY id LIMIT 1",
    id,
  );
  if (task) {
    const patch: { ownerId?: number; deadline?: string } = {};
    if (mentor && mentor !== task.owner_id) patch.ownerId = mentor;
    if (endMoved) patch.deadline = zonedIso(end, getSettings().defaultDeadlineTime, tz());
    if (Object.keys(patch).length) updateTask(actor, task.id, patch, true, 'עדכון התנסות');
  }
  // its end moved within a week, or it was given a mentor: the feedback task may open now
  openFeedbackTask(actor, experienceRow(id));
}

export function listExperiences(actor: UserRow, f: { cadetId?: number; mentorId?: number; weekId?: number } = {}): Experience[] {
  const where: string[] = [];
  const params: number[] = [];
  if (f.cadetId) (where.push('x.cadet_id = ?'), params.push(f.cadetId));
  if (f.mentorId) (where.push('x.mentor_id = ?'), params.push(f.mentorId));
  if (f.weekId) (where.push('x.week_id = ?'), params.push(f.weekId));
  const list = db()
    .all<ExperienceRow>(`${EXP_BASE} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY x.start_date DESC, x.id DESC`, ...params)
    .map((x) => toExperience(actor, x));
  // each with its stages, as the takpatz's tracking has them
  const tracks = experienceTracks(actor, list);
  return list.map((x) => ({ ...x, track: tracks[x.id] ?? null }));
}

function experienceRow(id: number): ExperienceRow {
  const x = db().get<ExperienceRow>(`${EXP_BASE} WHERE x.id = ?`, id);
  if (!x) throw notFound('ההתנסות לא נמצאה');
  return x;
}

export const experienceSchema = z
  .object({
    cadetId: z.number().int().positive(),
    kind: z.enum(EXPERIENCE_KINDS).optional().default('role'),
    span: z.enum(EXPERIENCE_SPANS).nullable().optional().default(null),
    role: z.string().trim().min(1, 'חובה לציין תפקיד').max(80),
    startDate: z.string().refine(isDateKey, 'תאריך לא תקין'),
    endDate: z.string().refine(isDateKey, 'תאריך לא תקין'),
    goals: z.string().max(4000).optional().default(''),
    mentorId: z.number().int().positive().nullable().optional().default(null),
    eventId: z.number().int().positive().nullable().optional().default(null),
  })
  .refine((x) => x.endDate >= x.startDate, { message: 'תאריך הסיום לפני תאריך ההתחלה', path: ['endDate'] });

/** a broad experience is one of the listed types, for half the course or all of it */
function checkBroad(kind: ExperienceKind, role: string, span: ExperienceSpan | null): void {
  if (kind !== 'broad') return;
  if (!BROAD_EXPERIENCES.includes(role)) throw badRequest(`סוג התנסות רוחב לא מוכר. האפשרויות: ${BROAD_EXPERIENCES.join(', ')}`);
  if (!span) throw badRequest('בחרו לאיזו תקופה ההתנסות: חצי ראשון, חצי שני או כל הקורס');
}

/** the mentor's feedback task opens this many days before the experience ends */
export const FEEDBACK_TASK_DAYS = 7;

/**
 * The feedback task of an experience, once: from a week before it ends (at once for a shorter one),
 * for its mentor - or, with no mentor, the cadet's team commander; with neither, it waits for one.
 * Due on its last day. An experience already given its feedback gets none.
 */
function openFeedbackTask(actor: UserRow | null, x: ExperienceRow, now: string = today()): boolean {
  if (x.status === 'done' || addDays(x.end_date, -FEEDBACK_TASK_DAYS) > now) return false;
  if (db().get('SELECT 1 FROM experience_feedback_tasks WHERE experience_id = ?', x.id)) return false;
  const owner = getUserRow(x.mentor_id ?? x.team_commander_id ?? 0);
  if (!owner?.active) return false;
  const by = actor ?? getUserRow(commanderIds()[0] ?? 0) ?? owner;
  const [taskId] = createTasks(
    by,
    {
      title: `משוב התנסות: ${x.cadet_name} - ${experienceName(x.kind, x.role, x.span)}`,
      description: [
        `ההתנסות של ${x.cadet_name} מסתיימת ב-${x.end_date.split('-').reverse().join('.')}: להוריד משוב על ההתנסות בפורמט המשוב - התייחסות כללית, נקודה לשימור ונקודה לשיפור - ועוד אם צריך (כל אחת עם הציר שלה) וציון 0-100. המשימה נסגרת מעצמה כשהמשוב נמסר.`,
        x.goals && `מטרות ההתנסות:\n${x.goals}`,
      ]
        .filter(Boolean)
        .join('\n\n'),
      ownerIds: [owner.id],
      deadline: zonedIso(x.end_date < now ? now : x.end_date, getSettings().defaultDeadlineTime, tz()),
      domain: 'הערכה',
      cadetId: x.cadet_id,
      experienceId: x.id,
      visibility: 'private',
    },
    { system: true },
  );
  db().run('INSERT OR IGNORE INTO experience_feedback_tasks(experience_id, task_id, created_at) VALUES (?, ?, ?)', x.id, taskId ?? null, nowIso());
  return true;
}

/** The automation: each experience ending within a week whose mentor has no feedback task yet gets it. */
export function experienceFeedbackTasks(now: Date = clock.now()): number {
  const day = localDateKey(now, tz());
  const due = db().all<{ id: number }>(
    `SELECT x.id FROM experiences x WHERE x.status <> 'done' AND x.end_date <= ?
       AND NOT EXISTS (SELECT 1 FROM experience_feedback_tasks f WHERE f.experience_id = x.id)`,
    addDays(day, FEEDBACK_TASK_DAYS),
  );
  let opened = 0;
  for (const { id } of due) if (db().tx(() => openFeedbackTask(null, experienceRow(id), day))) opened++;
  if (opened) changed('cadets', 'tasks');
  return opened;
}

export function createExperience(actor: UserRow, raw: z.input<typeof experienceSchema>): number {
  const x = experienceSchema.parse(raw);
  const c = cadetRow(x.cadetId);
  if (!canEditCadet(actor, c)) throw forbidden('רק מפקד הצוות או מפקד הקורס יכולים לשבץ התנסות');
  checkBroad(x.kind, x.role, x.span);
  const span = x.kind === 'broad' ? x.span : null;
  if (x.mentorId && !getUserRow(x.mentorId)?.active) throw badRequest('המפקד החונך אינו פעיל');
  const name = `${c.first_name} ${c.last_name}`.trim();
  let id = 0;
  db().tx(() => {
    id = db().run(
      `INSERT INTO experiences(cadet_id, kind, span, role, week_id, event_id, start_date, end_date, goals, mentor_id, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      x.cadetId,
      x.kind,
      span,
      x.role,
      weekForDate(x.startDate),
      x.eventId,
      x.startDate,
      x.endDate,
      x.goals,
      x.mentorId,
      actor.id,
      nowIso(),
    ).id;
    // the mentor's feedback task: now if the experience ends within a week, else a week before it ends
    openFeedbackTask(actor, experienceRow(id));
    logActivity({ userId: actor.id, action: 'experience', text: `${actor.display_name} שיבץ את ${name} ${x.kind === 'broad' ? `להתנסות ${experienceName(x.kind, x.role, span)}` : `להתנסות כ${x.role}`}` });
  });
  changed('cadets', 'tasks');
  return id;
}

export function updateExperience(actor: UserRow, id: number, raw: Partial<z.input<typeof experienceSchema>>): void {
  const cur = experienceRow(id);
  if (!experiencePerms(actor, cur).canEdit) throw forbidden();
  const p = z
    .object({
      role: z.string().trim().min(1).max(80),
      span: z.enum(EXPERIENCE_SPANS).nullable(),
      startDate: z.string().refine(isDateKey),
      endDate: z.string().refine(isDateKey),
      goals: z.string().max(4000),
      mentorId: z.number().int().positive().nullable(),
      eventId: z.number().int().positive().nullable(),
    })
    .partial()
    .parse(raw);
  const next = {
    role: p.role ?? cur.role,
    span: cur.kind === 'broad' ? (p.span !== undefined ? p.span : cur.span) : null,
    start: p.startDate ?? cur.start_date,
    end: p.endDate ?? cur.end_date,
    goals: p.goals ?? cur.goals,
    mentor: p.mentorId !== undefined ? p.mentorId : cur.mentor_id,
    event: p.eventId !== undefined ? p.eventId : cur.event_id,
  };
  if (next.end < next.start) throw badRequest('תאריך הסיום לפני תאריך ההתחלה');
  // a broad experience from the takpatz keeps its own name there (not one of the list's)
  checkBroad(cur.kind, next.role === cur.role && cur.placement_id ? BROAD_EXPERIENCES[0] : next.role, next.span);
  db().tx(() => {
    db().run(
      'UPDATE experiences SET role = ?, span = ?, start_date = ?, end_date = ?, goals = ?, mentor_id = ?, event_id = ?, week_id = ? WHERE id = ?',
      next.role,
      next.span,
      next.start,
      next.end,
      next.goals,
      next.mentor,
      next.event,
      weekForDate(next.start),
      id,
    );
    // keep the open feedback task in step with the mentor and the end date
    keepFeedbackTask(actor, id, next.mentor, next.end, next.end !== cur.end_date);
  });
  changed('cadets', 'tasks');
}

const pointSchema = z.object({
  // אופן המימוש: the trait's name under the axis - and its id in the catalog, when the form sends it
  title: z.string().trim().max(300, 'אופן המימוש - עד 300 תווים'),
  axis: z.string().trim().max(120, 'ציר - עד 120 תווים'),
  text: z.string().trim().max(2000, 'פירוט נקודה - עד 2000 תווים').optional().default(''),
  trait: z.string().trim().max(80).optional(),
});
const points = z
  .array(pointSchema)
  .min(FEEDBACK_POINTS, 'במשוב לפחות נקודה אחת לשימור ונקודה אחת לשיפור')
  .max(FEEDBACK_POINTS_MAX, `במשוב עד ${FEEDBACK_POINTS_MAX} נקודות לשימור ועד ${FEEDBACK_POINTS_MAX} לשיפור`);

/** the feedback in the course's format (shared/experienceFeedback.ts): nothing of it may be missing but the words under a point */
export const feedbackSchema = z
  .object({
    general: z.string().trim().max(4000, 'ההתייחסות הכללית - עד 4000 תווים'),
    keep: points,
    improve: points,
    score: z.number().int('ציון שלם בין 0 ל-100').min(0, 'ציון בין 0 ל-100').max(SCORE_MAX, 'ציון בין 0 ל-100'),
    scoreReason: z.string().trim().max(2000, 'ההסבר לציון - עד 2000 תווים').optional().default(''),
  })
  .superRefine((f, ctx) => {
    const missing = feedbackMissing(f, f.score);
    if (missing.length) return ctx.addIssue({ code: 'custom', message: `חסר במשוב: ${missing.join(', ')}` });
    // each point's axis and how it shows: only the catalog's own (shared/evaluationTraits.ts)
    const form = tidyFeedback(f);
    for (const kind of ['keep', 'improve'] as const) {
      form[kind].forEach((p, i) => {
        const problem = pointProblem(p);
        if (problem) ctx.addIssue({ code: 'custom', message: `${pointName(kind, i, form[kind].length)}: ${problem}` });
      });
    }
  });

/** a point as kept: its trait - sent, or found by its name under the axis - with the name and place the catalog gives it */
function catalogPoint(p: FeedbackPoint): FeedbackPoint {
  const id = p.trait ?? axisTraits(p.axis).find((t) => t.name === p.title.trim())?.id;
  const t = id ? traitPlace(id) : undefined;
  return t ? { title: t.trait.name, axis: placeAxis(t), text: p.text, trait: t.trait.id } : { title: p.title, axis: p.axis, text: p.text };
}

/** a feedback as kept: a point added and left empty dropped, each point as the catalog names it, the score's reason when written */
export function catalogForm(f: z.output<typeof feedbackSchema>): ExperienceFeedbackForm {
  const tidy = tidyFeedback({ general: f.general, keep: f.keep, improve: f.improve });
  return { ...tidy, keep: tidy.keep.map(catalogPoint), improve: tidy.improve.map(catalogPoint), ...(f.scoreReason ? { scoreReason: f.scoreReason } : {}) };
}

/** who may ask for a recommendation on a feedback's points: whoever may give it */
export function assertFeedbackGiver(actor: UserRow, id: number): void {
  if (!experiencePerms(actor, experienceRow(id)).canGiveFeedback) throw forbidden('רק החונך, מפקד הצוות או מפקד הקורס נותנים משוב');
}

/** the axes already used in the course's feedback - offered beside the evaluation criteria */
export function feedbackAxes(): string[] {
  const axes = new Set<string>();
  for (const r of db().all<{ feedback_form: string }>('SELECT feedback_form FROM experiences WHERE feedback_form IS NOT NULL')) {
    const f = readFeedbackForm(r.feedback_form);
    for (const p of f ? [...f.keep, ...f.improve] : []) if (p.axis.trim()) axes.add(p.axis.trim());
  }
  return [...axes].sort(byHe);
}

/** Feedback closes the experience, completes the mentor's task and feeds the cadet's development record. */
export function giveFeedback(actor: UserRow, id: number, raw: z.input<typeof feedbackSchema>): void {
  const x = experienceRow(id);
  if (!experiencePerms(actor, x).canGiveFeedback) throw forbidden('רק החונך, מפקד הצוות או מפקד הקורס נותנים משוב');
  const f = feedbackSchema.parse(raw);
  // a point added and left empty is not kept
  const form = catalogForm(f);
  const at = nowIso();
  // feedback already given is edited: what was added over time replaces it, in the same record of the cadet's file
  const editing = x.status === 'done' && !!x.evaluated_at;
  // its record in the cadet's file - for feedback given before the record was kept, the one it wrote by its title
  const recordId = !editing
    ? undefined
    : (db().get<{ id: number }>("SELECT id FROM cadet_records WHERE id = ? AND kind = 'evaluation'", x.feedback_record_id ?? -1)?.id ??
      db().get<{ id: number }>(
        "SELECT id FROM cadet_records WHERE cadet_id = ? AND kind = 'evaluation' AND category = 'התנסות' AND title = ? AND id NOT IN (SELECT feedback_record_id FROM experiences WHERE feedback_record_id IS NOT NULL) ORDER BY id DESC LIMIT 1",
        x.cadet_id,
        `משוב התנסות: ${experienceName(x.kind, x.role, x.span)}`,
      )?.id);
  db().tx(() => {
    // the form whole, and its parts as text where feedback was read before it (the evaluation file, search)
    db().run(
      `UPDATE experiences SET status = 'done', strengths = ?, improvements = ?, feedback = ?, feedback_form = ?, score = ?${editing ? '' : ', evaluated_by = ?, evaluated_at = ?'} WHERE id = ?`,
      pointsText(form.keep),
      pointsText(form.improve),
      f.general,
      JSON.stringify(form),
      f.score,
      ...(editing ? [] : [actor.id, at]),
      id,
    );
    if (recordId) {
      db().run('UPDATE cadet_records SET body = ? WHERE id = ?', feedbackText(form, f.score), recordId);
      db().run('UPDATE experiences SET feedback_record_id = ? WHERE id = ?', recordId, id);
      return;
    }
    for (const t of db().all<{ id: number; deadline: string }>("SELECT id, deadline FROM tasks WHERE experience_id = ? AND status NOT IN ('done', 'cancelled')", id)) {
      const late = Date.parse(t.deadline) < clock.now().getTime() ? 1 : 0;
      db().run("UPDATE tasks SET status = 'done', completed_at = ?, completed_late = ?, needs_commander = 0 WHERE id = ?", at, late, t.id);
      logActivity({ taskId: t.id, userId: actor.id, action: 'done', text: `${actor.display_name} מסר משוב - המשימה הושלמה` });
    }
    // in the cadet's file: the whole feedback as text. Its score (out of 100) is in the text and not the
    // record's score, which is out of 5 and averaged with the other evaluations
    const rec = db().run(
      `INSERT INTO cadet_records(cadet_id, kind, title, body, category, score, private, week_id, author_id, occurred_on, created_at)
       VALUES (?, 'evaluation', ?, ?, 'התנסות', NULL, 1, ?, ?, ?, ?)`,
      x.cadet_id,
      `משוב התנסות: ${experienceName(x.kind, x.role, x.span)}`,
      feedbackText(form, f.score),
      x.week_id,
      actor.id,
      x.end_date < today() ? x.end_date : today(),
      at,
    );
    db().run('UPDATE experiences SET feedback_record_id = ? WHERE id = ?', rec.id, id);
    if (editing) return;
    if (x.team_commander_id) {
      notify([x.team_commander_id], { type: 'experience_feedback', category: 'info', title: `התקבל משוב על ההתנסות של ${x.cadet_name} (${x.role}): ${scoreText(f.score)}`, link: `/cadets/${x.cadet_id}` }, actor.id);
    }
  });
  changed('cadets', 'tasks');
}

export function deleteExperience(actor: UserRow, id: number): void {
  const x = experienceRow(id);
  if (!isCommander(actor) && x.created_by !== actor.id) throw forbidden();
  const placed = db().get("SELECT 1 AS x FROM experiences e JOIN takpatz_placements p ON p.id = e.placement_id WHERE e.id = ? AND p.status = 'final'", id);
  if (placed) throw new HttpError(409, 'ההתנסות משובצת סופית בתקפ"צ - כדי להסיר אותה מוציאים אותה מהשיבוץ הסופי בתקפ"צ');
  db().tx(() => {
    db().run("UPDATE tasks SET status = 'cancelled', cancel_reason = 'ההתנסות בוטלה' WHERE experience_id = ? AND status NOT IN ('done', 'cancelled')", id);
    db().run('DELETE FROM experiences WHERE id = ?', id);
  });
  changed('cadets', 'tasks');
}

/** a discipline note's talk with the cadet: marked done (or not) - by whoever keeps the cadet's file */
export function setNoteTalk(actor: UserRow, recordId: number, raw: unknown): CadetRecord {
  const { done } = z.object({ done: z.boolean() }).parse(raw);
  const r = db().get<RecordRow>(`${RECORD_BASE} WHERE r.id = ?`, recordId);
  if (!r || r.kind !== 'discipline' || !r.formal) throw notFound('הערת המשמעת לא נמצאה');
  if (!canManageCadet(actor, cadetRow(r.cadet_id))) throw forbidden('רק מפקד הצוות או מי שמנהל את תיקי הצוערים מסמנים');
  db().run('UPDATE cadet_records SET note_talk_at = ?, note_talk_by = ? WHERE id = ?', done ? nowIso() : null, done ? actor.id : null, recordId);
  logActivity({ userId: actor.id, action: 'discipline_talk', text: `${actor.display_name} ${done ? 'סימן' : 'ביטל סימון'} שיחה על הערת משמעת של ${cadetRow(r.cadet_id).first_name}` });
  changed('cadets');
  const records = db().all<RecordRow>(`${RECORD_BASE} WHERE r.cadet_id = ? AND r.kind = 'discipline'`, r.cadet_id);
  return toRecord(actor, db().get<RecordRow>(`${RECORD_BASE} WHERE r.id = ?`, recordId)!, disciplineOrder(records));
}
