// The takpatz (תקפ"צ) of each team (shared/takpatz.ts): a team commander keeps their own team's, the
// course commander - and whoever on the staff they chose to run the takpatz (settings.takpatzManagers, e.g. the
// training officer) - sees and keeps every team's, and nobody else, in any read, change or export: each
// one is checked here against the team of the cadet it touches, whatever the screen shows. The cadets
// are the course's own (one list); what the takpatz adds to each is theirs by the cadet's id.

import { planWeeksOf } from './takpatzWeeks';
import { isCompanyRole } from '../../shared/observation';
import { z } from 'zod';
import { isDateKey } from '../../shared/dates';
import { broadName, experienceName, type ExperienceKind, type ExperienceSpan } from '../../shared/experiences';
import {
  BOARD_LABELS,
  CATALOG_KINDS,
  CATEGORY_INFO,
  emptyStages,
  FIRST_WEEK,
  HALF_WEEKS,
  halfOfWeek,
  LAST_WEEK,
  OPTION_COLORS,
  PLACEMENT_STATUSES,
  slotCategory,
  STAGE_KEYS,
  STATUS_NAMES,
  STAGE_STATUSES,
  STATUS_LABELS,
  TAKPATZ_BOARDS,
  TAKPATZ_CATEGORIES,
  TAKPATZ_WEEKS,
  takpatzMetrics,
  TRACK_STAGES,
  weekClashes,
  slotWeeks,
  weekOfSlot,
  weekRange,
  type PlacementStatus,
  type StageKey,
  type TakpatzBoard,
  type TakpatzCadet,
  type TakpatzCatalogItem,
  type TakpatzCategory,
  type TakpatzHistoryItem,
  type TakpatzOption,
  type TakpatzOverview,
  type TakpatzPlacement,
  type TakpatzStages,
  type TakpatzTeamView,
  type TakpatzCompanyRow,
  type TakpatzTrackRow,
  type TakpatzWeek,
  type Third,
} from '../../shared/takpatz';
import type { UserRow } from './auth';
import { badRequest, forbidden, getSettings, HttpError, notFound, nowIso } from './core';
import { db } from './db';
import { driveAvailable } from './googleDrive';
import { changed } from './journal';
import { isSynced, takpatzSource } from './takpatzSync';
import { isCommander } from './taskRepo';

// ---------------- who may ----------------

interface TeamRow {
  id: number;
  name: string;
  commander_id: number | null;
  commander_name: string | null;
}

const TEAM_BASE = 'SELECT t.id, t.name, t.commander_id, u.display_name AS commander_name FROM teams t LEFT JOIN users u ON u.id = t.commander_id';
export const NO_ACCESS = 'התקפ"צ של צוות פתוח למפקד הצוות, למפקד הקורס ולמי שהוא בחר לנהל את התקפ"צים';

/** runs the takpatz of the whole course: every team's, the catalog of experiences and the thirds' options - the
 * commander, and whoever on the staff the commander chose for it */
export const runsTakpatz = (actor: Pick<UserRow, 'id' | 'role'>): boolean => isCommander(actor) || (actor.role === 'staff' && (getSettings().takpatzManagers ?? []).includes(actor.id));

/** whoever runs the takpatz every team's; a team commander their own team's - nobody else */
export const canKeepTeam = (actor: Pick<UserRow, 'id' | 'role'>, commanderId: number | null): boolean => (commanderId !== null && commanderId === actor.id) || runsTakpatz(actor);

function teamRow(id: number): TeamRow {
  const t = db().get<TeamRow>(`${TEAM_BASE} WHERE t.id = ?`, id);
  if (!t) throw notFound('הצוות לא נמצא');
  return t;
}

/** the team, for someone who may keep its takpatz */
export function requireTeam(actor: UserRow, teamId: number): TeamRow {
  const t = teamRow(teamId);
  if (!canKeepTeam(actor, t.commander_id)) throw forbidden(NO_ACCESS);
  return t;
}

interface CadetRef {
  id: number;
  name: string;
  team_id: number | null;
  status: string;
  commander_id: number | null;
}

/** the cadet, for someone who may keep their team's takpatz (a cadet in no team is in none) */
function requireCadet(actor: UserRow, cadetId: number): CadetRef {
  const c = db().get<CadetRef>(
    `SELECT c.id, trim(c.first_name || ' ' || c.last_name) AS name, c.team_id, c.status, t.commander_id
       FROM cadets c LEFT JOIN teams t ON t.id = c.team_id WHERE c.id = ?`,
    cadetId,
  );
  if (!c) throw notFound('הצוער לא נמצא');
  if (c.team_id === null) throw runsTakpatz(actor) ? badRequest('הצוער אינו משויך לצוות') : forbidden(NO_ACCESS);
  if (!canKeepTeam(actor, c.commander_id)) throw forbidden(NO_ACCESS);
  requireKeptHere(c.team_id);
  return c;
}

/** a takpatz kept in a spreadsheet in Google is changed there: here it would be gone at the next read */
function requireKeptHere(teamId: number | null): void {
  if (isSynced(teamId)) throw new HttpError(409, 'התקפ"צ של הצוות מתעדכן מהגיליון המקושר - שינויים עושים בגיליון, והם יופיעו כאן תוך דקה');
}

// ---------------- history ----------------

const HISTORY_KEEP = 300;

function log(actor: UserRow, teamId: number | null, cadetId: number | null, text: string): number {
  const entry = db().run('INSERT INTO takpatz_history(team_id, cadet_id, actor_id, text, at) VALUES (?, ?, ?, ?, ?)', teamId, cadetId, actor.id, text, nowIso());
  db().run(`DELETE FROM takpatz_history WHERE team_id = ? AND id NOT IN (SELECT id FROM takpatz_history WHERE team_id = ? ORDER BY id DESC LIMIT ${HISTORY_KEEP})`, teamId, teamId);
  changed('takpatz');
  return entry.id;
}

// ---------------- reading ----------------

interface ProfileRow {
  id: number;
  name: string;
  goal1: string | null;
  goal2: string | null;
  goal3: string | null;
  notes: string | null;
  ideas: string | null;
  first_third: Third | null;
  third: Third | null;
  rank: number | null;
  third_updated_at: string | null;
  third_by: string | null;
  updated_at: string | null;
  updated_by_name: string | null;
}

interface PlacementRow {
  id: number;
  cadet_id: number;
  board: TakpatzBoard;
  category: TakpatzCategory;
  catalog_id: number | null;
  label: string;
  week_from: number | null;
  week_to: number | null;
  span: number;
  notes: string;
  status: PlacementStatus;
  slot_sort: number;
  updated_at: string;
  updated_by_name: string | null;
  created_by: number | null;
  created_at: string;
}

interface TrackingRow {
  id: number;
  cadet_id: number;
  placement_id: number | null;
  /** kept for an experience of the experiences screen with no placement in the plan (ס' מ"פ, קב"ט) */
  experience_id: number | null;
  label: string;
  week: number | null;
  stages: string;
  updated_at: string;
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'he');

function teamCadets(teamId: number): TakpatzCadet[] {
  return db()
    .all<ProfileRow>(
      `SELECT c.id, trim(c.first_name || ' ' || c.last_name) AS name, p.goal1, p.goal2, p.goal3, p.notes, p.ideas, p.first_third, p.third, p.rank,
              p.third_updated_at, tu.display_name AS third_by, p.updated_at, uu.display_name AS updated_by_name
         FROM cadets c
         LEFT JOIN takpatz_profiles p ON p.cadet_id = c.id
         LEFT JOIN users tu ON tu.id = p.third_updated_by
         LEFT JOIN users uu ON uu.id = p.updated_by
        WHERE c.team_id = ? AND c.status = 'active'`,
      teamId,
    )
    .map((r) => ({
      id: r.id,
      name: r.name,
      goals: [r.goal1 ?? '', r.goal2 ?? '', r.goal3 ?? ''] as [string, string, string],
      notes: r.notes ?? '',
      ideas: r.ideas ?? '',
      firstThird: r.first_third,
      third: r.third,
      rank: r.rank,
      thirdUpdatedAt: r.third_updated_at,
      thirdUpdatedByName: r.third_by,
      updatedAt: r.updated_at,
      updatedByName: r.updated_by_name,
    }))
    .sort(byName);
}

const toPlacement = (r: PlacementRow): TakpatzPlacement => ({
  id: r.id,
  cadetId: r.cadet_id,
  board: r.board,
  category: r.category,
  catalogId: r.catalog_id,
  label: r.label,
  weekFrom: r.week_from,
  weekTo: r.week_to,
  span: r.span,
  notes: r.notes,
  status: r.status ?? 'planned',
  slotSort: r.slot_sort ?? 0,
  updatedAt: r.updated_at,
  updatedByName: r.updated_by_name,
});

const PLACEMENT_BASE = `SELECT p.*, u.display_name AS updated_by_name FROM takpatz_placements p JOIN cadets c ON c.id = p.cadet_id LEFT JOIN users u ON u.id = p.updated_by`;

function teamPlacements(teamId: number): TakpatzPlacement[] {
  return db()
    .all<PlacementRow>(`${PLACEMENT_BASE} WHERE c.team_id = ? AND c.status = 'active' ORDER BY p.week_from IS NULL, p.week_from, p.id`, teamId)
    .map(toPlacement);
}

/** the stages as kept, each one whole whatever the stored text holds */
function readStages(raw: string | null): TakpatzStages {
  const out = emptyStages();
  let got: Record<string, Partial<{ status: string; date: string; note: string }>> = {};
  try {
    got = JSON.parse(raw || '{}') ?? {};
  } catch {
    /* an unreadable value reads as empty */
  }
  for (const k of STAGE_KEYS) {
    const s = got[k];
    if (!s || typeof s !== 'object') continue;
    out[k] = {
      status: (STAGE_STATUSES as readonly string[]).includes(String(s.status)) ? (s.status as TakpatzStages[StageKey]['status']) : null,
      date: isDateKey(s.date) ? s.date : null,
      note: typeof s.note === 'string' ? s.note : '',
    };
  }
  return out;
}

/** a row for each experience of the main plan, and each experience tracked on its own */
function teamTracking(teamId: number, cadets: TakpatzCadet[], placements: TakpatzPlacement[]): TakpatzTrackRow[] {
  const names = new Map(cadets.map((c) => [c.id, c.name]));
  const rows = db().all<TrackingRow>(
    `SELECT k.* FROM takpatz_tracking k JOIN cadets c ON c.id = k.cadet_id WHERE c.team_id = ? AND c.status = 'active'`,
    teamId,
  );
  const ofPlacement = new Map(rows.filter((r) => r.placement_id !== null).map((r) => [r.placement_id!, r]));
  const out: TakpatzTrackRow[] = [];
  for (const p of placements.filter((x) => x.board === 'main')) {
    const r = ofPlacement.get(p.id);
    out.push({
      key: `p${p.id}`,
      trackingId: r?.id ?? null,
      placementId: p.id,
      cadetId: p.cadetId,
      cadetName: names.get(p.cadetId) ?? '',
      label: p.label,
      category: p.category,
      weekFrom: p.weekFrom,
      weekTo: p.weekTo,
      stages: readStages(r?.stages ?? null),
      updatedAt: r?.updated_at ?? null,
    });
  }
  for (const r of rows.filter((x) => x.placement_id === null)) {
    out.push({
      key: `t${r.id}`,
      trackingId: r.id,
      placementId: null,
      cadetId: r.cadet_id,
      cadetName: names.get(r.cadet_id) ?? '',
      label: r.label,
      category: null,
      weekFrom: r.week,
      weekTo: r.week,
      stages: readStages(r.stages),
      updatedAt: r.updated_at,
    });
  }
  const weekOf = (x: TakpatzTrackRow) => (x.weekFrom === null ? 99 : x.weekFrom);
  return out.sort((a, b) => weekOf(a) - weekOf(b) || a.cadetName.localeCompare(b.cadetName, 'he') || a.label.localeCompare(b.label, 'he'));
}

const planWeeks = () => planWeeksOf(db());

function catalog(): TakpatzCatalogItem[] {
  return db()
    .all<TakpatzCatalogItem>('SELECT id, half, kind, name, sort, week, week_to AS weekTo FROM takpatz_catalog ORDER BY half, sort, id');
}

/** the options of a column (the thirds), in their order */
export function columnOptions(field = 'third'): TakpatzOption[] {
  return db()
    .all<{ key: string; label: string; color: string; unset: number }>('SELECT key, label, color, unset FROM takpatz_options WHERE field = ? ORDER BY sort, key', field)
    .map((o) => ({ key: o.key, label: o.label, color: o.color, unset: !!o.unset }));
}

const optionLabel = (key: string | null) => (key ? (columnOptions().find((o) => o.key === key)?.label ?? key) : null);

/** the team's notes on the experiences, by the catalog's id */
function slotNotes(teamId: number): Record<number, string> {
  return Object.fromEntries(db().all<{ catalog_id: number; note: string }>('SELECT catalog_id, note FROM takpatz_slot_notes WHERE team_id = ?', teamId).map((r) => [r.catalog_id, r.note]));
}

function lastChange(teamId: number): string | null {
  return db().get<{ at: string }>('SELECT at FROM takpatz_history WHERE team_id = ? ORDER BY id DESC LIMIT 1', teamId)?.at ?? null;
}

/** the team's takpatz as the screens and the export read it */
export function teamView(actor: UserRow, teamId: number): TakpatzTeamView {
  const t = requireTeam(actor, teamId);
  const cadets = teamCadets(t.id);
  const placements = teamPlacements(t.id);
  const tracking = teamTracking(t.id, cadets, placements);
  const history = db()
    .all<{ at: string; who: string | null; text: string }>(
      'SELECT h.at, u.display_name AS who, h.text FROM takpatz_history h LEFT JOIN users u ON u.id = h.actor_id WHERE h.team_id = ? ORDER BY h.id DESC LIMIT 40',
      t.id,
    )
    .map((h): TakpatzHistoryItem => ({ at: h.at, who: h.who, text: h.text }));
  return {
    team: { id: t.id, name: t.name, commanderId: t.commander_id, commanderName: t.commander_name },
    courseName: getSettings().courseName,
    weeks: planWeeks(),
    catalog: catalog(),
    cadets,
    placements,
    tracking,
    // ס' מ"פ and קב"ט are followed by the company commander (the company commander's page), not by the team
    metrics: takpatzMetrics(cadets, placements, teamOwnTracking(tracking), columnOptions()),
    history,
    updatedAt: history[0]?.at ?? null,
    canManageCatalog: runsTakpatz(actor),
    thirdOptions: columnOptions(),
    slotNotes: slotNotes(t.id),
    driveAvailable: driveAvailable(),
    source: takpatzSource(t.id),
  };
}

/** the tracking rows a team follows itself: all but the company roles the company commander follows */
const teamOwnTracking = (rows: TakpatzTrackRow[]) => rows.filter((r) => !isCompanyRole(r.label));

/** the company roles (ס' מ"פ, קב"ט) of every team's plan and tracking, with their team - the company commander's */
export function companyRoleTracking(actor: UserRow): TakpatzCompanyRow[] {
  if (!isCommander(actor)) throw forbidden('מעקב ס\' מ"פ וקב"ט שמור למ"פ');
  return db()
    .all<TeamRow>(`${TEAM_BASE} ORDER BY t.sort, t.name`)
    .flatMap((t) => {
      const cadets = teamCadets(t.id);
      return teamTracking(t.id, cadets, teamPlacements(t.id))
        .filter((r) => isCompanyRole(r.label))
        .map((r) => ({ ...r, teamId: t.id, teamName: t.name }));
    });
}

/** the teams the actor keeps, each with its numbers - for whoever runs the takpatz, the whole company */
export function overview(actor: UserRow): TakpatzOverview {
  const teams = db()
    .all<TeamRow>(`${TEAM_BASE} ORDER BY t.sort, t.name`)
    .filter((t) => canKeepTeam(actor, t.commander_id));
  return {
    scope: runsTakpatz(actor) ? 'all' : teams.length ? 'team' : 'none',
    teams: teams.map((t) => {
      const cadets = teamCadets(t.id);
      const placements = teamPlacements(t.id);
      return { id: t.id, name: t.name, commanderName: t.commander_name, metrics: takpatzMetrics(cadets, placements, teamOwnTracking(teamTracking(t.id, cadets, placements)), columnOptions()), updatedAt: lastChange(t.id) };
    }),
  };
}

// ---------------- a cadet's own: goals, notes, ideas, third and rank ----------------

const text = (max: number) => z.string().max(max, `עד ${max} תווים`).transform((s) => s.trim());

export const profileSchema = z
  .object({
    goals: z.tuple([text(300), text(300), text(300)]).optional(),
    notes: text(2000).optional(),
    ideas: text(2000).optional(),
    firstThird: z.string().max(40).nullable().optional(),
    third: z.string().max(40).nullable().optional(),
    rank: z.number().int().positive().max(999).nullable().optional(),
    /** a rank another cadet of the team holds: given anyway, once asked */
    allowDuplicateRank: z.boolean().optional(),
  })
  .strict();

export function saveProfile(actor: UserRow, cadetId: number, raw: unknown): TakpatzCadet {
  const p = profileSchema.parse(raw);
  // a third is one of the column's options
  const keys = new Set(columnOptions().map((o) => o.key));
  for (const k of [p.firstThird, p.third]) if (k && !keys.has(k)) throw badRequest('האפשרות לא נמצאה ברשימת השלישים');
  const c = requireCadet(actor, cadetId);
  const cur = teamCadets(c.team_id!).find((x) => x.id === c.id);
  if (!cur) throw notFound('הצוער לא נמצא בצוות');
  const next = {
    goals: p.goals ?? cur.goals,
    notes: p.notes ?? cur.notes,
    ideas: p.ideas ?? cur.ideas,
    firstThird: p.firstThird !== undefined ? p.firstThird : cur.firstThird,
    third: p.third !== undefined ? p.third : cur.third,
    rank: p.rank !== undefined ? p.rank : cur.rank,
  };
  if (p.rank && p.rank !== cur.rank && !p.allowDuplicateRank) {
    const same = teamCadets(c.team_id!).find((x) => x.id !== c.id && x.rank === p.rank);
    if (same) throw new HttpError(409, `הדירוג ${p.rank} כבר ניתן ל${same.name}`);
  }
  const thirdChanged = next.third !== cur.third || next.rank !== cur.rank;
  const now = nowIso();
  db().run(
    `INSERT INTO takpatz_profiles(cadet_id, goal1, goal2, goal3, notes, ideas, first_third, third, rank, third_updated_at, third_updated_by, updated_at, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(cadet_id) DO UPDATE SET goal1 = excluded.goal1, goal2 = excluded.goal2, goal3 = excluded.goal3, notes = excluded.notes, ideas = excluded.ideas,
       first_third = excluded.first_third, third = excluded.third, rank = excluded.rank,
       third_updated_at = CASE WHEN ? THEN excluded.third_updated_at ELSE takpatz_profiles.third_updated_at END,
       third_updated_by = CASE WHEN ? THEN excluded.third_updated_by ELSE takpatz_profiles.third_updated_by END,
       updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    c.id,
    next.goals[0],
    next.goals[1],
    next.goals[2],
    next.notes,
    next.ideas,
    next.firstThird,
    next.third,
    next.rank,
    thirdChanged ? now : null,
    thirdChanged ? actor.id : null,
    now,
    actor.id,
    thirdChanged ? 1 : 0,
    thirdChanged ? 1 : 0,
  );
  const what: string[] = [];
  if (p.goals && p.goals.join('|') !== cur.goals.join('|')) what.push('יעדים אישיים');
  if (p.notes !== undefined && p.notes !== cur.notes) what.push('הערות');
  if (p.ideas !== undefined && p.ideas !== cur.ideas) what.push('רעיונות ומחשבות');
  if (next.firstThird !== cur.firstThird) what.push(next.firstThird ? `שליש ${optionLabel(next.firstThird)}` : 'הסרת השליש');
  if (next.third !== cur.third) what.push(next.third ? `שליש עדכני ${optionLabel(next.third)}` : 'הסרת השליש העדכני');
  if (next.rank !== cur.rank) what.push(next.rank ? `דירוג ${next.rank}` : 'הסרת הדירוג');
  if (what.length) log(actor, c.team_id, c.id, `${c.name}: ${what.join(', ')}`);
  return teamCadets(c.team_id!).find((x) => x.id === c.id)!;
}

// ---------------- the experiences in the plans ----------------

const week = z.number().int().min(FIRST_WEEK).max(LAST_WEEK).nullable();

const placementFields = {
  board: z.enum(TAKPATZ_BOARDS),
  category: z.enum(TAKPATZ_CATEGORIES),
  catalogId: z.number().int().positive().nullable().optional(),
  label: z.string().trim().min(1, 'חובה לציין את ההתנסות').max(80, 'שם ההתנסות ארוך מדי'),
  weekFrom: week,
  weekTo: week,
  span: z.number().int().min(1).max(TAKPATZ_WEEKS.length).optional(),
  notes: text(1000).optional(),
  status: z.enum(PLACEMENT_STATUSES).optional(),
  slotSort: z.number().int().min(0).max(100000).optional(),
};
export const placementSchema = z.object({ cadetId: z.number().int().positive(), ...placementFields }).strict();
/** a patch may also move the placement to another cadet of the team (the board's drag between rows) */
const placementPatch = z.object({ cadetId: z.number().int().positive(), ...placementFields }).partial().strict();

interface PlacementInput {
  cadetId: number;
  board: TakpatzBoard;
  category: TakpatzCategory;
  catalogId: number | null;
  label: string;
  weekFrom: number | null;
  weekTo: number | null;
  span: number;
  notes: string;
  status: PlacementStatus;
  slotSort: number;
}

/**
 * A whole placement: both weeks or neither, its catalog entry of its kind (a role's is a broad company one). Two
 * experiences of a cadet in one week are allowed - the board is for weighing alternatives; the screens say so.
 */
function checkPlacement(p: PlacementInput): PlacementInput {
  if ((p.weekFrom === null) !== (p.weekTo === null)) throw badRequest('בחרו שבוע התחלה ושבוע סיום - או השאירו את שניהם ריקים להתנסות שעוד לא שובצה');
  if (p.weekFrom !== null && p.weekTo !== null && p.weekTo < p.weekFrom) throw badRequest('שבוע הסיום לפני שבוע ההתחלה');
  if (p.catalogId) {
    const item = db().get<{ kind: string }>('SELECT kind FROM takpatz_catalog WHERE id = ?', p.catalogId);
    if (!item) throw badRequest('ההתנסות לא נמצאה במאגר');
    if (slotCategory(item.kind as TakpatzCatalogItem['kind']) !== p.category) throw badRequest(`ההתנסות מהמאגר היא מסוג אחר מ"${CATEGORY_INFO[p.category].label}"`);
  }
  const span = p.weekFrom !== null ? p.weekTo! - p.weekFrom + 1 : p.span;
  return { ...p, span };
}

function placementRow(id: number): PlacementRow {
  const r = db().get<PlacementRow>(`${PLACEMENT_BASE} WHERE p.id = ?`, id);
  if (!r) throw notFound('השיבוץ לא נמצא');
  return r;
}

const describe = (p: Pick<PlacementInput, 'label' | 'weekFrom' | 'weekTo' | 'board'>) => `"${p.label}" ${weekRange(p.weekFrom, p.weekTo)} (${BOARD_LABELS[p.board]})`;

function requireFreeFinalSlot(p: PlacementInput, except?: number): void {
  if (p.board !== 'main' || !p.catalogId || p.status !== 'final') return;
  const used = db().get(`SELECT 1 FROM takpatz_placements p JOIN cadets c ON c.id = p.cadet_id
    WHERE c.team_id = (SELECT team_id FROM cadets WHERE id = ?) AND p.board = 'main' AND p.catalog_id = ? AND p.status = 'final' AND p.id <> ?`,
    p.cadetId, p.catalogId, except ?? -1);
  if (used) throw new HttpError(409, 'כבר קיים שיבוץ סופי להתנסות. החלפה דורשת אישור בלוח השיבוצים.');
}

function insertPlacement(actor: UserRow, p: PlacementInput, original?: Pick<PlacementRow, 'id' | 'created_by' | 'created_at'>): number {
  requireFreeFinalSlot(p);
  const now = nowIso();
  return db().run(
    `INSERT INTO takpatz_placements(id, cadet_id, board, category, catalog_id, label, week_from, week_to, span, notes, status, slot_sort, created_by, created_at, updated_by, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    original?.id ?? null,
    p.cadetId,
    p.board,
    p.category,
    p.catalogId,
    p.label,
    p.weekFrom,
    p.weekTo,
    p.span,
    p.notes,
    p.status,
    p.slotSort,
    original ? original.created_by : actor.id,
    original?.created_at ?? now,
    actor.id,
    now,
  ).id;
}

export function createPlacement(actor: UserRow, raw: unknown): TakpatzPlacement {
  const x = placementSchema.parse(raw);
  const c = requireCadet(actor, x.cadetId);
  const p = checkPlacement({
    cadetId: c.id,
    board: x.board,
    category: x.category,
    catalogId: x.catalogId ?? null,
    label: x.label,
    weekFrom: x.weekFrom,
    weekTo: x.weekTo,
    span: x.span ?? 1,
    notes: x.notes ?? '',
    status: x.status ?? 'planned',
    slotSort: x.slotSort ?? 0,
  });
  const id = db().tx(() => {
    const newId = insertPlacement(actor, p);
    log(actor, c.team_id, c.id, `${c.name}: נוסף ${describe(p)}`);
    return newId;
  });
  return toPlacement(placementRow(id));
}

/** an experience left out of the main plan takes its tracking with it only when nothing was tracked */
function letGoOfTracking(placementId: number): TrackingRow | null {
  const r = db().get<TrackingRow>('SELECT * FROM takpatz_tracking WHERE placement_id = ?', placementId);
  if (!r) return null;
  const kept = Object.values(readStages(r.stages)).some((s) => s.status || s.date || s.note);
  if (kept) db().run('UPDATE takpatz_tracking SET placement_id = NULL WHERE id = ?', r.id);
  else db().run('DELETE FROM takpatz_tracking WHERE id = ?', r.id);
  return kept ? r : null;
}

export function updatePlacement(actor: UserRow, id: number, raw: unknown): TakpatzPlacement {
  const patch = placementPatch.parse(raw);
  const cur = placementRow(id);
  const was = requireCadet(actor, cur.cadet_id);
  const c = patch.cadetId !== undefined && patch.cadetId !== cur.cadet_id ? requireCadet(actor, patch.cadetId) : was;
  if (c.team_id !== was.team_id) throw badRequest('אפשר להעביר שיבוץ רק לצוער אחר באותו צוות');
  const merged: PlacementInput = {
    cadetId: c.id,
    board: patch.board ?? cur.board,
    category: patch.category ?? cur.category,
    catalogId: patch.catalogId !== undefined ? patch.catalogId : patch.category && patch.category !== cur.category ? null : cur.catalog_id,
    label: patch.label ?? cur.label,
    weekFrom: patch.weekFrom !== undefined ? patch.weekFrom : cur.week_from,
    weekTo: patch.weekTo !== undefined ? patch.weekTo : cur.week_to,
    span: patch.span ?? cur.span,
    notes: patch.notes ?? cur.notes,
    status: patch.status ?? cur.status,
    slotSort: patch.slotSort ?? cur.slot_sort,
  };
  const p = checkPlacement(merged);
  db().tx(() => {
    if (p.status !== cur.status || p.catalogId !== cur.catalog_id || p.board !== cur.board) requireFreeFinalSlot(p, id);
    db().run(
      'UPDATE takpatz_placements SET cadet_id = ?, board = ?, category = ?, catalog_id = ?, label = ?, week_from = ?, week_to = ?, span = ?, notes = ?, status = ?, slot_sort = ?, updated_by = ?, updated_at = ? WHERE id = ?',
      c.id,
      p.board,
      p.category,
      p.catalogId,
      p.label,
      p.weekFrom,
      p.weekTo,
      p.span,
      p.notes,
      p.status,
      p.slotSort,
      actor.id,
      nowIso(),
      id,
    );
    if (p.board !== 'main') letGoOfTracking(id);
    else db().run('UPDATE takpatz_tracking SET cadet_id = ?, label = ?, week = ? WHERE placement_id = ?', c.id, p.label, p.weekFrom, id);
    if (c.id !== was.id) {
      log(actor, c.team_id, c.id, `"${p.label}" עבר מ${was.name} ל${c.name}`);
      return;
    }
    const before = { label: cur.label, weekFrom: cur.week_from, weekTo: cur.week_to, board: cur.board };
    log(actor, c.team_id, c.id, describe(before) === describe(p) ? `${c.name}: עודכן ${describe(p)}` : `${c.name}: ${describe(before)} עכשיו ${describe(p)}`);
  });
  return toPlacement(placementRow(id));
}

interface RemovedPlacement {
  placement: PlacementRow;
  tracking: Pick<TrackingRow, 'id' | 'updated_at'> | null;
}

export function deletePlacement(actor: UserRow, id: number, keepUndo = false): number | null {
  const cur = placementRow(id);
  const c = requireCadet(actor, cur.cadet_id);
  return db().tx(() => {
    const row = letGoOfTracking(id);
    db().run('DELETE FROM takpatz_placements WHERE id = ?', id);
    const entry = log(actor, c.team_id, c.id, `${c.name}: הוסר ${describe({ label: cur.label, weekFrom: cur.week_from, weekTo: cur.week_to, board: cur.board })}`);
    if (!keepUndo) return null;
    const snapshot: RemovedPlacement = { placement: cur, tracking: row && { id: row.id, updated_at: row.updated_at } };
    db().run('UPDATE takpatz_history SET removed_placement = ? WHERE id = ?', JSON.stringify(snapshot), entry);
    return entry;
  });
}

/** Restore the original row and relink the same independent feedback, in one transaction. */
export function restorePlacement(actor: UserRow, teamId: number, entryId: number): TakpatzPlacement {
  requireTeam(actor, teamId);
  requireKeptHere(teamId);
  return db().tx(() => {
    const entry = db().get<{ removed_placement: string }>(
      'SELECT removed_placement FROM takpatz_history WHERE id = ? AND actor_id = ? AND team_id = ? AND removed_placement IS NOT NULL',
      entryId, actor.id, teamId,
    );
    if (!entry) throw notFound('לא נמצאה הסרה שניתן לבטל');
    const { placement: old, tracking } = JSON.parse(entry.removed_placement) as RemovedPlacement;
    const c = requireCadet(actor, old.cadet_id);
    if (c.team_id !== teamId) throw forbidden(NO_ACCESS);
    const conflict = () => new HttpError(409, 'השיבוץ או המעקב השתנו מאז ההסרה. יש לרענן את הלוח.');
    if (db().get('SELECT 1 FROM takpatz_placements WHERE id = ?', old.id)) throw conflict();
    const placement = toPlacement(old);
    insertPlacement(actor, checkPlacement(placement), old);
    if (tracking) {
      const attached = db().run('UPDATE takpatz_tracking SET placement_id = ? WHERE id = ? AND cadet_id = ? AND placement_id IS NULL AND updated_at = ?', old.id, tracking.id, c.id, tracking.updated_at);
      if (!attached.changes) throw conflict();
    }
    db().run('UPDATE takpatz_history SET removed_placement = NULL WHERE id = ?', entryId);
    log(actor, teamId, c.id, `${c.name}: שוחזר השיבוץ ב"${old.label}"`);
    return toPlacement(placementRow(old.id));
  });
}

/** the same experience into the other plan */
export function copyPlacement(actor: UserRow, id: number, to: TakpatzBoard): TakpatzPlacement {
  const cur = placementRow(id);
  const c = requireCadet(actor, cur.cadet_id);
  if (cur.board === to) throw badRequest('ההתנסות כבר בתכנון הזה');
  const p = checkPlacement({ cadetId: c.id, board: to, category: cur.category, catalogId: cur.catalog_id, label: cur.label, weekFrom: cur.week_from, weekTo: cur.week_to, span: cur.span, notes: cur.notes, status: cur.status, slotSort: cur.slot_sort });
  const newId = db().tx(() => {
    const n = insertPlacement(actor, p);
    log(actor, c.team_id, c.id, `${c.name}: הועתק ${describe(p)}`);
    return n;
  });
  return toPlacement(placementRow(newId));
}

/** one plan of the team becomes a copy of the other - the experiences in it before are removed */
export function copyBoard(actor: UserRow, teamId: number, from: TakpatzBoard, to: TakpatzBoard): number {
  const t = requireTeam(actor, teamId);
  requireKeptHere(t.id);
  if (from === to) throw badRequest('בחרו תכנון אחר להעתקה');
  return db().tx(() => {
    const cadetIds = teamCadets(t.id).map((c) => c.id);
    const source = teamPlacements(t.id).filter((p) => p.board === from);
    for (const old of teamPlacements(t.id).filter((p) => p.board === to)) {
      if (to === 'main') letGoOfTracking(old.id);
      db().run('DELETE FROM takpatz_placements WHERE id = ?', old.id);
    }
    for (const p of source.filter((x) => cadetIds.includes(x.cadetId))) insertPlacement(actor, { ...p, board: to });
    log(actor, t.id, null, `${BOARD_LABELS[to]} הוחלף בהעתק של ${BOARD_LABELS[from]} (${source.length} התנסויות)`);
    return source.length;
  });
}

// ---------------- the planning board: cadets placed in the experiences' slots ----------------
// A cadet is placed in a slot (an experience of the catalog) as one more placement of theirs in the main plan -
// in the slot's week where it has one - an option at first, in an order among the slot's candidates. Moving it
// to another slot makes it that slot's (its kind, its name, its week); a slot holds one final placement of the
// team - another final replaces it, once asked. Each one is its own record, so a cadet is in many slots at once.

interface SlotRow {
  id: number;
  half: number;
  kind: TakpatzCatalogItem['kind'];
  name: string;
  week: number | null;
  weekTo: number | null;
}

function slotRow(id: number): SlotRow {
  const r = db().get<SlotRow>('SELECT id, half, kind, name, week, week_to AS weekTo FROM takpatz_catalog WHERE id = ?', id);
  if (!r) throw notFound('ההתנסות לא נמצאה במאגר');
  return r;
}

/** the team's placements in a slot of the main plan, in their order */
const slotPlacements = (teamId: number, slotId: number) =>
  db()
    .all<PlacementRow>(`${PLACEMENT_BASE} WHERE c.team_id = ? AND p.catalog_id = ? AND p.board = 'main' ORDER BY p.slot_sort, p.id`, teamId, slotId)
    .map(toPlacement);

/** the slot's order with this one before another (or last) */
function placeInOrder(teamId: number, slotId: number, id: number, beforeId: number | null | undefined): void {
  const order = slotPlacements(teamId, slotId)
    .map((p) => p.id)
    .filter((x) => x !== id);
  const at = beforeId ? order.indexOf(beforeId) : -1;
  order.splice(at >= 0 ? at : order.length, 0, id);
  order.forEach((x, i) => db().run('UPDATE takpatz_placements SET slot_sort = ? WHERE id = ?', i, x));
}

/** the cadet's other experiences of the main plan in the same week - said, not refused */
function clashesOf(id: number): string[] {
  const me = toPlacement(placementRow(id));
  const mine = db().all<PlacementRow>(`${PLACEMENT_BASE} WHERE p.cadet_id = ? AND p.board = ?`, me.cadetId, me.board).map(toPlacement);
  const clash = weekClashes(mine);
  if (!clash.has(me.id)) return [];
  return mine.filter((o) => o.id !== me.id && clash.has(o.id) && o.weekFrom! <= me.weekTo! && me.weekFrom! <= o.weekTo!).map((o) => `${o.label} (${weekRange(o.weekFrom, o.weekTo)})`);
}

const assignSchema = z
  .object({
    cadetId: z.number().int().positive(),
    catalogId: z.number().int().positive(),
    status: z.enum(PLACEMENT_STATUSES).optional(),
    beforeId: z.number().int().positive().nullable().optional(),
    notes: text(1000).optional(),
  })
  .strict();

export interface SlotResult {
  placement: TakpatzPlacement;
  /** the cadet's other experiences in the same week */
  clashes: string[];
}

/** a cadet into a slot: one more placement of theirs, an option at first */
export function assignToSlot(actor: UserRow, raw: unknown): SlotResult {
  const x = assignSchema.parse(raw);
  const c = requireCadet(actor, x.cadetId);
  const slot = slotRow(x.catalogId);
  const status = x.status ?? 'option';
  const id = db().tx(() => {
    const newId = insertPlacement(
      actor,
      checkPlacement({
        cadetId: c.id,
        board: 'main',
        category: slotCategory(slot.kind),
        catalogId: slot.id,
        label: slot.name,
        weekFrom: slotWeeks(slot)[0],
        weekTo: slotWeeks(slot)[1],
        span: 1,
        notes: x.notes ?? '',
        status,
        slotSort: 0,
      }),
    );
    placeInOrder(c.team_id!, slot.id, newId, x.beforeId);
    log(actor, c.team_id, c.id, `${c.name}: שובץ ב"${slot.name}" (${STATUS_NAMES[status]})`);
    return newId;
  });
  return { placement: toPlacement(placementRow(id)), clashes: clashesOf(id) };
}

const moveSchema = z.object({
  catalogId: z.number().int().positive(),
  beforeId: z.number().int().positive().nullable().optional(),
  replaceFinalId: z.number().int().positive().optional(),
  restoreFinalId: z.number().int().positive().optional(),
}).strict();

/** a placement to another slot (its kind, name and week then), or to another place among the same slot's */
export function moveToSlot(actor: UserRow, id: number, raw: unknown): SlotResult & { demotedId: number | null } {
  const x = moveSchema.parse(raw);
  const cur = placementRow(id);
  const c = requireCadet(actor, cur.cadet_id);
  const slot = slotRow(x.catalogId);
  const demotedId = db().tx(() => {
    let displaced: number | null = null;
    if (cur.catalog_id !== slot.id) {
      const finals = cur.status === 'final' ? slotPlacements(c.team_id!, slot.id).filter((p) => p.status === 'final') : [];
      if (finals.length || x.replaceFinalId !== undefined) {
        // Confirm the specific cadet seen on the board, even if another editor changed it meanwhile.
        if (finals.length !== 1 || finals[0].id !== x.replaceFinalId) throw new HttpError(409, 'השיבוץ הסופי ביעד השתנה. יש לבדוק אותו לפני החלפה.');
        displaced = finals[0].id;
        db().run("UPDATE takpatz_placements SET status = 'planned', updated_by = ?, updated_at = ? WHERE id = ?", actor.id, nowIso(), displaced);
      }
      if (x.restoreFinalId !== undefined) {
        const previous = cur.catalog_id !== null ? slotPlacements(c.team_id!, cur.catalog_id) : [];
        if (cur.status !== 'final' || !previous.some((p) => p.id === x.restoreFinalId && p.status === 'planned') || previous.some((p) => p.id !== id && p.status === 'final')) {
          throw new HttpError(409, 'השיבוץ השתנה מאז ההעברה. יש לרענן את הלוח.');
        }
        db().run("UPDATE takpatz_placements SET status = 'final', updated_by = ?, updated_at = ? WHERE id = ?", actor.id, nowIso(), x.restoreFinalId);
      }
      db().run(
        'UPDATE takpatz_placements SET board = ?, category = ?, catalog_id = ?, label = ?, week_from = ?, week_to = ?, span = ?, updated_by = ?, updated_at = ? WHERE id = ?',
        'main',
        slotCategory(slot.kind),
        slot.id,
        slot.name,
        slotWeeks(slot)[0],
        slotWeeks(slot)[1],
        slotWeeks(slot)[0] === null ? 1 : slotWeeks(slot)[1]! - slotWeeks(slot)[0]! + 1,
        actor.id,
        nowIso(),
        id,
      );
      db().run('UPDATE takpatz_tracking SET label = ?, week = ? WHERE placement_id = ?', slot.name, slotWeeks(slot)[0], id);
      log(actor, c.team_id, c.id, `${c.name}: "${cur.label}" עכשיו "${slot.name}"`);
    }
    placeInOrder(c.team_id!, slot.id, id, x.beforeId);
    changed('takpatz');
    return displaced;
  });
  return { placement: toPlacement(placementRow(id)), clashes: clashesOf(id), demotedId };
}

const statusSchema = z.object({ status: z.enum(PLACEMENT_STATUSES), replaceFinal: z.boolean().optional() }).strict();

/**
 * An option, planned or final. A slot holds one final placement of the team: another final is refused (409) until
 * asked to replace it - and then the one before is planned again. What was planned again is said, for an undo.
 */
export function setPlacementStatus(actor: UserRow, id: number, raw: unknown): { placement: TakpatzPlacement; demoted: number[] } {
  const x = statusSchema.parse(raw);
  const cur = placementRow(id);
  const c = requireCadet(actor, cur.cadet_id);
  const others = x.status === 'final' && cur.catalog_id ? slotPlacements(c.team_id!, cur.catalog_id).filter((p) => p.id !== id && p.status === 'final') : [];
  if (others.length && !x.replaceFinal) {
    const names = new Map(teamCadets(c.team_id!).map((t) => [t.id, t.name]));
    throw new HttpError(409, `ב"${cur.label}" כבר משובץ סופית ${others.map((o) => names.get(o.cadetId) ?? '').join(', ')}`);
  }
  db().tx(() => {
    for (const o of others) db().run("UPDATE takpatz_placements SET status = 'planned', updated_by = ?, updated_at = ? WHERE id = ?", actor.id, nowIso(), o.id);
    db().run('UPDATE takpatz_placements SET status = ?, updated_by = ?, updated_at = ? WHERE id = ?', x.status, actor.id, nowIso(), id);
    log(actor, c.team_id, c.id, `${c.name}: "${cur.label}" - ${STATUS_NAMES[x.status]}${others.length ? ` (במקום השיבוץ הסופי הקודם)` : ''}`);
  });
  return { placement: toPlacement(placementRow(id)), demoted: others.map((o) => o.id) };
}

/** the team's note on an experience of the catalog (the spreadsheet's notes beside the tours) */
export function setSlotNote(actor: UserRow, teamId: number, catalogId: number, raw: unknown): Record<number, string> {
  const t = requireTeam(actor, teamId);
  requireKeptHere(t.id);
  const slot = slotRow(catalogId);
  const note = z.object({ note: text(500) }).strict().parse(raw).note;
  if (note) db().run(
    `INSERT INTO takpatz_slot_notes(team_id, catalog_id, note, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(team_id, catalog_id) DO UPDATE SET note = excluded.note, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    t.id,
    slot.id,
    note,
    actor.id,
    nowIso(),
  );
  else db().run('DELETE FROM takpatz_slot_notes WHERE team_id = ? AND catalog_id = ?', t.id, slot.id);
  log(actor, t.id, null, note ? `הערה ל"${slot.name}": ${note.slice(0, 60)}` : `הוסרה ההערה ל"${slot.name}"`);
  return slotNotes(t.id);
}

const optionsSchema = z
  .object({
    options: z
      .array(
        z
          .object({
            key: z.string().max(40).optional(),
            label: z.string().trim().min(1, 'לכל אפשרות צריך שם').max(24, 'שם אפשרות - עד 24 תווים'),
            color: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'צבע לא תקין'),
            unset: z.boolean().optional(),
          })
          .strict(),
      )
      .min(1, 'צריכה להיות לפחות אפשרות אחת')
      .max(12, 'עד 12 אפשרויות'),
  })
  .strict();

/**
 * The options of "שליש" and "שליש עדכני" - kept by whoever runs the takpatz, for the whole course: their words, colors and order.
 * A cadet whose third was an option taken out is back to none.
 */
export function setColumnOptions(actor: UserRow, raw: unknown): TakpatzOption[] {
  if (!runsTakpatz(actor)) throw forbidden('את אפשרויות השלישים קובע מפקד הקורס, או מי שהוא בחר לנהל את התקפ"צים');
  const x = optionsSchema.parse(raw);
  const labels = x.options.map((o) => o.label);
  if (new Set(labels).size !== labels.length) throw badRequest('יש שתי אפשרויות באותו שם');
  const before = columnOptions();
  const known = new Set(before.map((o) => o.key));
  const stamp = Date.now().toString(36);
  const next = x.options.map((o, i) => ({ key: o.key && known.has(o.key) ? o.key : `o${stamp}${i}`, label: o.label, color: o.color.toUpperCase(), unset: !!o.unset }));
  const gone = before.filter((o) => !next.some((n) => n.key === o.key));
  db().tx(() => {
    db().run("DELETE FROM takpatz_options WHERE field = 'third'");
    next.forEach((o, i) => db().run("INSERT INTO takpatz_options(field, key, label, color, unset, sort) VALUES ('third', ?, ?, ?, ?, ?)", o.key, o.label, o.color, o.unset ? 1 : 0, i));
    for (const o of gone) {
      db().run('UPDATE takpatz_profiles SET third = NULL WHERE third = ?', o.key);
      db().run('UPDATE takpatz_profiles SET first_third = NULL WHERE first_third = ?', o.key);
    }
    changed('takpatz');
  });
  return columnOptions();
}

/** how many cadets of the course hold each option (before taking one out) */
export function optionUse(actor: UserRow): Record<string, number> {
  if (!runsTakpatz(actor)) throw forbidden('את אפשרויות השלישים קובע מפקד הקורס, או מי שהוא בחר לנהל את התקפ"צים');
  const out: Record<string, number> = {};
  for (const r of db().all<{ k: string }>('SELECT third AS k FROM takpatz_profiles WHERE third IS NOT NULL UNION ALL SELECT first_third FROM takpatz_profiles WHERE first_third IS NOT NULL')) out[r.k] = (out[r.k] ?? 0) + 1;
  return out;
}

/** the colors an option may take (a light shade, as the spreadsheet's) */
export const OPTION_PALETTE = OPTION_COLORS;

// ---------------- the tracking ----------------

const stageSchema = z
  .object({
    placementId: z.number().int().positive().optional(),
    trackingId: z.number().int().positive().optional(),
    /** an experience of the experiences screen: its tracking in the takpatz (experienceTrack below) */
    experienceId: z.number().int().positive().optional(),
    stage: z.enum(STAGE_KEYS as [StageKey, ...StageKey[]]),
    status: z.enum(STAGE_STATUSES).nullable().optional(),
    date: z.string().refine(isDateKey, 'תאריך לא תקין').nullable().optional(),
    note: text(500).optional(),
  })
  .strict()
  .refine((x) => [x.placementId, x.trackingId, x.experienceId].filter(Boolean).length === 1, 'בחרו התנסות אחת');

function trackingRow(id: number): TrackingRow {
  const r = db().get<TrackingRow>('SELECT * FROM takpatz_tracking WHERE id = ?', id);
  if (!r) throw notFound('השורה לא נמצאה');
  return r;
}

/** the tracking row of a placement of the main plan - made for it at its first mark. One kept for its experience
 * before it had the placement (experienceTrack) is the placement's from then on */
function placementTracking(actor: UserRow, placementId: number, experienceId?: number): { row: TrackingRow; c: CadetRef } {
  const p = placementRow(placementId);
  const c = requireCadet(actor, p.cadet_id);
  if (p.board !== 'main') throw badRequest('המעקב הוא על התנסויות התכנון הראשי');
  const found = db().get<TrackingRow>('SELECT * FROM takpatz_tracking WHERE placement_id = ?', p.id);
  if (found) return { row: found, c };
  const kept = experienceId ? db().get<TrackingRow>('SELECT * FROM takpatz_tracking WHERE experience_id = ? AND placement_id IS NULL', experienceId) : undefined;
  if (kept) {
    db().run('UPDATE takpatz_tracking SET placement_id = ?, label = ?, week = ? WHERE id = ?', p.id, p.label, p.week_from, kept.id);
    return { row: trackingRow(kept.id), c };
  }
  const now = nowIso();
  const newId = db().run(
    'INSERT INTO takpatz_tracking(cadet_id, placement_id, label, week, stages, created_by, created_at, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    p.cadet_id,
    p.id,
    p.label,
    p.week_from,
    '{}',
    actor.id,
    now,
    actor.id,
    now,
  ).id;
  return { row: trackingRow(newId), c };
}

interface ExperienceRef {
  id: number;
  cadet_id: number;
  kind: ExperienceKind;
  role: string;
  span: ExperienceSpan | null;
  placement_id: number | null;
  start_date: string;
  end_date: string;
}

const EXPERIENCE_REF = 'SELECT id, cadet_id, kind, role, span, placement_id, start_date, end_date FROM experiences';

/** the weeks of the plan an experience with no placement is in: its half's, or the weeks its days fall in */
function experienceWeeks(x: ExperienceRef, weeks: () => TakpatzWeek[] = planWeeks): [number | null, number | null] {
  const half = x.span ? SPAN_HALF[x.span] : null;
  if (half) return HALF_WEEKS[half];
  const of = (d: string) => weeks().find((w) => w.startDate && w.endDate && w.startDate <= d && d <= w.endDate)?.n ?? null;
  const from = of(x.start_date);
  const to = of(x.end_date);
  return from === null ? [to, to] : [from, to === null || to < from ? from : to];
}

const SPAN_HALF: Record<ExperienceSpan, 1 | 2 | null> = { first_half: 1, second_half: 2, full: null };

/**
 * Where an experience of the experiences screen is tracked in the takpatz: its own placement (a final one of the
 * plan), else the cadet's one placement of the main plan of the same role in the same half (ס' מ"פ is "סמפ א" in
 * the first half, "סמפ ב" in the second) that no other experience has, else a row kept for the experience itself.
 * Nothing is written here: a placement's row is made, or the kept one moved to it, at the first mark.
 */
function experienceTrack(x: ExperienceRef): { placementId: number | null; row: TrackingRow | null } {
  const kept = db().get<TrackingRow>('SELECT * FROM takpatz_tracking WHERE experience_id = ?', x.id) ?? null;
  const ofPlacement = (id: number) => db().get<TrackingRow>('SELECT * FROM takpatz_tracking WHERE placement_id = ?', id) ?? (kept && kept.placement_id === null ? kept : null);
  const own = x.placement_id ? db().get<{ id: number; board: string }>('SELECT id, board FROM takpatz_placements WHERE id = ?', x.placement_id) : undefined;
  if (own?.board === 'main') return { placementId: own.id, row: ofPlacement(own.id) };
  if (kept?.placement_id) return { placementId: kept.placement_id, row: kept };
  const role = broadName(x.role);
  const half = x.span ? SPAN_HALF[x.span] : null;
  const rank: Record<string, number> = { final: 0, planned: 1, option: 2 };
  const same = db()
    .all<{ id: number; label: string; week_from: number | null; status: string; half: number | null }>(
      `SELECT p.id, p.label, p.week_from, p.status, k.half FROM takpatz_placements p LEFT JOIN takpatz_catalog k ON k.id = p.catalog_id
        WHERE p.cadet_id = ? AND p.board = 'main' AND NOT EXISTS (SELECT 1 FROM experiences e WHERE e.placement_id = p.id AND e.id <> ?)`,
      x.cadet_id,
      x.id,
    )
    .filter((p) => broadName(p.label) === role && (half === null || (p.half ?? (p.week_from === null ? null : halfOfWeek(p.week_from))) === half))
    .sort((a, b) => (rank[a.status] ?? 3) - (rank[b.status] ?? 3) || a.id - b.id);
  if (same.length) return { placementId: same[0].id, row: ofPlacement(same[0].id) };
  return { placementId: null, row: kept };
}

function experienceRef(id: number): ExperienceRef {
  const x = db().get<ExperienceRef>(`${EXPERIENCE_REF} WHERE id = ?`, id);
  if (!x) throw notFound('ההתנסות לא נמצאה');
  return x;
}

/** the row an experience is marked in: its placement's, or one kept for it (its name, the first week of its half) */
function experienceTracking(actor: UserRow, experienceId: number): { row: TrackingRow; c: CadetRef } {
  const x = experienceRef(experienceId);
  const t = experienceTrack(x);
  if (t.placementId) return placementTracking(actor, t.placementId, x.id);
  const c = requireCadet(actor, x.cadet_id);
  if (t.row) return { row: t.row, c };
  const now = nowIso();
  const newId = db().run(
    'INSERT INTO takpatz_tracking(cadet_id, experience_id, label, week, stages, created_by, created_at, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    x.cadet_id,
    x.id,
    experienceName(x.kind, x.role, x.span).slice(0, 200),
    experienceWeeks(x)[0],
    '{}',
    actor.id,
    now,
    actor.id,
    now,
  ).id;
  return { row: trackingRow(newId), c };
}

/** the tracking of the experiences given, each as a row of the takpatz's tracking - the same marks the takpatz
 * shows - by its experience's id: for whoever keeps the cadet's team (its team commander, the commander), as the
 * takpatz itself; none for an experience of a cadet with no team, or of another's team */
export function experienceTracks(actor: UserRow, list: readonly { id: number; cadetId: number; cadetName: string }[]): Record<number, TakpatzTrackRow> {
  const out: Record<number, TakpatzTrackRow> = {};
  if (!list.length) return out;
  const keeps = new Map<number, boolean>();
  let plan: TakpatzWeek[] | null = null;
  const weeksOnce = () => (plan ??= planWeeks());
  for (const e of list) {
    if (!keeps.has(e.cadetId)) {
      const c = db().get<{ team_id: number | null; commander_id: number | null }>('SELECT c.team_id, t.commander_id FROM cadets c LEFT JOIN teams t ON t.id = c.team_id WHERE c.id = ?', e.cadetId);
      keeps.set(e.cadetId, !!c && c.team_id !== null && canKeepTeam(actor, c.commander_id));
    }
    if (!keeps.get(e.cadetId)) continue;
    const x = db().get<ExperienceRef>(`${EXPERIENCE_REF} WHERE id = ?`, e.id);
    if (!x) continue;
    const t = experienceTrack(x);
    const p = t.placementId ? db().get<{ label: string; category: TakpatzCategory; week_from: number | null; week_to: number | null }>('SELECT label, category, week_from, week_to FROM takpatz_placements WHERE id = ?', t.placementId) : undefined;
    const weeks: [number | null, number | null] = p ? [p.week_from, p.week_to] : experienceWeeks(x, weeksOnce);
    out[e.id] = {
      key: `x${e.id}`,
      trackingId: t.row?.id ?? null,
      placementId: t.placementId,
      experienceId: e.id,
      cadetId: e.cadetId,
      cadetName: e.cadetName,
      label: p?.label ?? t.row?.label ?? experienceName(x.kind, x.role, x.span),
      category: p?.category ?? null,
      weekFrom: weeks[0],
      weekTo: weeks[1],
      stages: readStages(t.row?.stages ?? null),
      updatedAt: t.row?.updated_at ?? null,
    };
  }
  return out;
}

/** one stage of an experience's tracking: its status, its date and a word on it */
export function setStage(actor: UserRow, raw: unknown): TakpatzTrackRow {
  const x = stageSchema.parse(raw);
  let row: TrackingRow;
  let c: CadetRef;
  if (x.placementId) ({ row, c } = placementTracking(actor, x.placementId));
  else if (x.experienceId) ({ row, c } = experienceTracking(actor, x.experienceId));
  else {
    row = trackingRow(x.trackingId!);
    c = requireCadet(actor, row.cadet_id);
  }
  const stages = readStages(row.stages);
  const before = stages[x.stage];
  stages[x.stage] = {
    status: x.status !== undefined ? x.status : before.status,
    date: x.date !== undefined ? x.date : before.date,
    note: x.note ?? before.note,
  };
  db().tx(() => {
    db().run('UPDATE takpatz_tracking SET stages = ?, updated_by = ?, updated_at = ? WHERE id = ?', JSON.stringify(stages), actor.id, nowIso(), row.id);
    const stageLabel = TRACK_STAGES.find((s) => s.key === x.stage)!.label;
    const now = stages[x.stage];
    if (now.status !== before.status) log(actor, c.team_id, c.id, `${c.name} - ${row.label}: ${stageLabel} ${now.status ? STATUS_LABELS[now.status] : 'ללא סטטוס'}`);
    else if (now.date !== before.date || now.note !== before.note) log(actor, c.team_id, c.id, `${c.name} - ${row.label}: עודכן ${stageLabel}`);
  });
  const t = teamView(actor, c.team_id!);
  return t.tracking.find((r) => r.trackingId === row.id)!;
}

export const trackingSchema = z
  .object({
    cadetId: z.number().int().positive(),
    label: z.string().trim().min(1, 'חובה לציין את ההתנסות').max(80),
    week: week.optional(),
  })
  .strict();

/** an experience tracked on its own, outside the plan (a company role given on the way, say) */
export function createTracking(actor: UserRow, raw: unknown): number {
  const x = trackingSchema.parse(raw);
  const c = requireCadet(actor, x.cadetId);
  const now = nowIso();
  return db().tx(() => {
    const newId = db().run(
      'INSERT INTO takpatz_tracking(cadet_id, label, week, stages, created_by, created_at, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      c.id,
      x.label,
      x.week ?? null,
      '{}',
      actor.id,
      now,
      actor.id,
      now,
    ).id;
    log(actor, c.team_id, c.id, `${c.name}: נוספה למעקב "${x.label}"`);
    return newId;
  });
}

export function updateTracking(actor: UserRow, id: number, raw: unknown): void {
  const x = z.object({ label: z.string().trim().min(1).max(80).optional(), week: week.optional() }).strict().parse(raw);
  const r = trackingRow(id);
  const c = requireCadet(actor, r.cadet_id);
  if (r.placement_id !== null) throw badRequest('השם והשבוע של התנסות מהתכנון נקבעים בתכנון');
  db().tx(() => {
    db().run('UPDATE takpatz_tracking SET label = ?, week = ?, updated_by = ?, updated_at = ? WHERE id = ?', x.label ?? r.label, x.week !== undefined ? x.week : r.week, actor.id, nowIso(), id);
    log(actor, c.team_id, c.id, `${c.name}: עודכנה במעקב "${x.label ?? r.label}"`);
  });
}

/** a row tracked on its own goes; an experience of the plan only has its tracking cleared */
export function deleteTracking(actor: UserRow, id: number): void {
  const r = trackingRow(id);
  const c = requireCadet(actor, r.cadet_id);
  db().tx(() => {
    db().run('DELETE FROM takpatz_tracking WHERE id = ?', id);
    log(actor, c.team_id, c.id, r.placement_id === null ? `${c.name}: הוסרה מהמעקב "${r.label}"` : `${c.name}: נוקה המעקב של "${r.label}"`);
  });
}

// ---------------- the catalog (kept by whoever runs the takpatz) ----------------

const catalogSchema = z
  .object({
    half: z.union([z.literal(1), z.literal(2)]),
    kind: z.enum(CATALOG_KINDS),
    name: z.string().trim().min(1, 'חובה לתת שם').max(60),
    week: z.number().int().min(FIRST_WEEK).max(LAST_WEEK).nullable().optional(),
  })
  .strict();

function requireCatalogKeeper(actor: UserRow): void {
  if (!runsTakpatz(actor)) throw forbidden('את מאגר ההתנסויות מתחזק מפקד הקורס, או מי שהוא בחר לנהל את התקפ"צים');
}

export function addCatalogItem(actor: UserRow, raw: unknown): TakpatzCatalogItem[] {
  requireCatalogKeeper(actor);
  const x = catalogSchema.parse(raw);
  const sort = (db().get<{ s: number | null }>('SELECT max(sort) AS s FROM takpatz_catalog')?.s ?? 0) + 1;
  // the command of a week is in that week (by its name), unless said otherwise
  const week = x.week !== undefined ? x.week : weekOfSlot(x.kind, x.name, planWeeks());
  db().run(
    'INSERT INTO takpatz_catalog(half, kind, name, sort, week, week_set, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    x.half, x.kind, x.name, sort, week, x.week !== undefined ? 1 : 0, nowIso(),
  );
  changed('takpatz');
  return catalog();
}

export function updateCatalogItem(actor: UserRow, id: number, raw: unknown): TakpatzCatalogItem[] {
  requireCatalogKeeper(actor);
  const wk = z.number().int().min(FIRST_WEEK).max(LAST_WEEK);
  const x = z.object({ name: z.string().trim().min(1).max(60).optional(), sort: z.number().int().optional(), week: wk.nullable().optional(), weekTo: wk.nullable().optional() }).strict().parse(raw);
  const cur = db().get<TakpatzCatalogItem>('SELECT id, half, kind, name, sort, week, week_to AS weekTo FROM takpatz_catalog WHERE id = ?', id);
  if (!cur) throw notFound('ההתנסות לא נמצאה במאגר');
  const week = x.week !== undefined ? x.week : cur.week;
  // its last week: as asked; else the same length from its new week (an experience of a few weeks keeps them)
  const length = cur.week !== null && cur.weekTo !== null ? cur.weekTo - cur.week : 0;
  const asked = x.weekTo !== undefined ? x.weekTo : week === null ? null : week + length;
  const weekTo = week === null || asked === null || asked <= week ? null : Math.min(asked, LAST_WEEK);
  db().tx(() => {
    db().run('UPDATE takpatz_catalog SET name = ?, sort = ?, week = ?, week_to = ? WHERE id = ?', x.name ?? cur.name, x.sort ?? cur.sort, week, weekTo, id);
    // a week set by hand stays
    if (x.week !== undefined) db().run('UPDATE takpatz_catalog SET week_set = 1 WHERE id = ?', id);
    // its weeks moved: those placed in it move with it, in every team (one record each, no copies)
    if (week !== cur.week || weekTo !== cur.weekTo) {
      const [from, to] = slotWeeks({ half: cur.half, kind: cur.kind, name: x.name ?? cur.name, week, weekTo });
      db().run('UPDATE takpatz_placements SET week_from = ?, week_to = ?, span = ? WHERE catalog_id = ?', from, to, from === null ? 1 : to! - from + 1, id);
      db().run('UPDATE takpatz_tracking SET week = ? WHERE placement_id IN (SELECT id FROM takpatz_placements WHERE catalog_id = ?)', from, id);
    }
    changed('takpatz');
  });
  return catalog();
}

/** out of the catalog; the experiences planned from it stay, by their own name */
export function deleteCatalogItem(actor: UserRow, id: number): TakpatzCatalogItem[] {
  requireCatalogKeeper(actor);
  db().run('DELETE FROM takpatz_catalog WHERE id = ?', id);
  changed('takpatz');
  return catalog();
}
