// A team's takpatz that lives in a spreadsheet in Google (תקפ"צ נושם): the team commander links the file once, and
// from then on what is written in it is what the app shows - read again while the takpatz is open (at most once a
// minute, takpatzRoutes.ts), applied only when it changed. While it is linked the file is where the takpatz is
// kept: the app does not change it (takpatz.ts says so on every change), so nothing written here is lost to the
// next read.
//
// The file is the course's own takpatz spreadsheet (the one the export writes, takpatzXlsx.ts): the main plan
// ("תקפצ א") and the second one ("Sheet8") - a row for each cadet, their details, then the experiences in the
// weeks, an experience over several weeks one merged cell, its kind by its color, those not in a week yet beside
// the weeks; the tracking ("מעקב התנסויות ומשובים"); the thirds after the ODT. A sheet that is not there leaves
// that part as it is. A cadet is found by name among the team's; a name of no cadet of the team is said, not added.
//
// The file is read with the Google account connected for the course's grade sheet when it may (a file shared
// with it), or as a file shared with "anyone with the link".

import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  CATEGORY_INFO,
  FIRST_WEEK,
  LAST_WEEK,
  STAGE_KEYS,
  STATUS_LABELS,
  DEFAULT_THIRD_OPTIONS,
  optionByLabel,
  TAKPATZ_CATEGORIES,
  TRACK_STAGES,
  type StageKey,
  type StageStatus,
  type TakpatzBoard,
  type TakpatzCategory,
  type TakpatzSource,
  type Third,
} from '../../shared/takpatz';
import { nameKey } from '../../shared/search';
import { columnOptions } from './takpatz';
import type { UserRow } from './auth';
import { badRequest, nowIso } from './core';
import { db } from './db';
import { downloadWithCourseDrive } from './gradeSheet';
import { changed } from './journal';
import { decode, downloadGoogleSheet, googleDownloadUrls, unzip } from './sheets';

const MAX_BYTES = 15 * 1024 * 1024;

// ---------------- reading the file: its cells, their colors, what is merged ----------------

interface Cell {
  text: string;
  /** the fill's color, "B6D7A8" - or none */
  fill: string | null;
}

interface Sheet {
  name: string;
  /** by row, then column (both from 1) */
  cells: Map<number, Map<number, Cell>>;
  /** a merged cell's top-left "row:col" -> its last column */
  mergedTo: Map<string, number>;
}

const colIndex = (letters: string) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
const textOf = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => decode(m[1])).join('');

/** an .xlsx's sheets, each cell's text and fill color, and the merged cells */
export function readStyledXlsx(buf: Buffer): Sheet[] {
  const files = unzip(buf);
  const text = (name: string) => files.get(name)?.toString('utf8') ?? '';
  const shared = [...text('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));
  // the styles: each cell style's fill, each fill's color
  const styles = text('xl/styles.xml');
  const fills = [...(/<fills\b[^>]*>([\s\S]*?)<\/fills>/.exec(styles)?.[1] ?? '').matchAll(/<fill>([\s\S]*?)<\/fill>/g)].map((m) => {
    if (!/patternType="solid"/.test(m[1])) return null;
    const rgb = /<fgColor\b[^>]*rgb="([0-9A-Fa-f]{6,8})"/.exec(m[1])?.[1];
    return rgb ? rgb.slice(-6).toUpperCase() : null;
  });
  const xfs = [...(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? '').matchAll(/<xf\b([^>]*?)(?:\/>|>[\s\S]*?<\/xf>)/g)].map((m) => {
    const id = /fillId="(\d+)"/.exec(m[1])?.[1];
    return id === undefined ? null : (fills[Number(id)] ?? null);
  });
  const rels = new Map([...text('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b[^>]*>/g)].map((m) => [/Id="([^"]+)"/.exec(m[0])?.[1], /Target="([^"]+)"/.exec(m[0])?.[1]]));
  const sheets = [...text('xl/workbook.xml').matchAll(/<sheet\b[^>]*>/g)].map((m) => ({
    name: decode(/name="([^"]*)"/.exec(m[0])?.[1] ?? ''),
    target: rels.get(/r:id="([^"]+)"/.exec(m[0])?.[1]) ?? '',
  }));
  if (!sheets.length) throw badRequest('הקובץ אינו קובץ אקסל תקין');
  return sheets.map(({ name, target }) => {
    const xml = text(target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`);
    const cells = new Map<number, Map<number, Cell>>();
    for (const c of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = /r="([A-Z]+)(\d+)"/.exec(c[1]);
      if (!ref) continue;
      const type = /t="([^"]+)"/.exec(c[1])?.[1];
      const v = /<v>([\s\S]*?)<\/v>/.exec(c[2] ?? '')?.[1];
      const value = type === 's' ? (shared[Number(v)] ?? '') : type === 'inlineStr' ? textOf(c[2] ?? '') : v !== undefined ? decode(v) : '';
      const s = /\bs="(\d+)"/.exec(c[1])?.[1];
      const row = Number(ref[2]);
      if (!cells.has(row)) cells.set(row, new Map());
      cells.get(row)!.set(colIndex(ref[1]), { text: value.trim(), fill: s === undefined ? null : (xfs[Number(s)] ?? null) });
    }
    const mergedTo = new Map<string, number>();
    for (const m of xml.matchAll(/<mergeCell\b[^>]*ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g)) mergedTo.set(`${m[2]}:${colIndex(m[1])}`, colIndex(m[3]));
    return { name, cells, mergedTo };
  });
}

const at = (s: Sheet, row: number, col: number): Cell | undefined => s.cells.get(row)?.get(col);
const textAt = (s: Sheet, row: number, col: number) => at(s, row, col)?.text ?? '';
const norm = (t: string) => t.replace(/["״׳']/g, '').replace(/\s+/g, ' ').trim();

/** the row whose cells say all of these (the first ten rows), and where each one is */
function headRow(s: Sheet, ...titles: ((t: string) => boolean)[]): { row: number; cols: number[] } | null {
  for (let r = 1; r <= 10; r++) {
    const row = s.cells.get(r);
    if (!row) continue;
    const cols = titles.map((test) => [...row].find(([, c]) => test(norm(c.text)))?.[0] ?? -1);
    if (cols.every((c) => c > 0)) return { row: r, cols };
  }
  return null;
}

// ---------------- what the file says ----------------

/** a cadet's details in the file - a column the file does not have is left as it is (undefined) */
export interface ParsedCadet {
  name: string;
  /** "שליש" - with "שליש עדכני" beside it, the first mapping */
  firstThird?: Third | null;
  /** "שליש עדכני" - or, alone, "שליש" */
  third?: Third | null;
  goals?: [string, string, string];
  notes?: string;
  ideas?: string;
}

export interface ParsedPlacement {
  cadet: string;
  board: TakpatzBoard;
  label: string;
  category: TakpatzCategory;
  weekFrom: number | null;
  weekTo: number | null;
  span: number;
}

export interface ParsedTakpatz {
  /** from the main plan - none without it */
  cadets: ParsedCadet[] | null;
  /** the plans the file has, and their experiences */
  boards: TakpatzBoard[];
  placements: ParsedPlacement[];
  tracking: { label: string; cadet: string; stages: Partial<Record<StageKey, StageStatus>> }[] | null;
  thirds: { name: string; third: Third | null; rank: number | null }[] | null;
}

/** a third by its words: one of the course's options (the defaults, unless the caller has the course's own) */
type ThirdOf = (text: string) => Third | null;
const defaultThirdOf: ThirdOf = (text) => optionByLabel(DEFAULT_THIRD_OPTIONS, text);
const STATUS_BY_LABEL = new Map(Object.entries(STATUS_LABELS).map(([k, v]) => [norm(v), k as StageStatus]));

/** the kind of an experience by its cell's color: the nearest of the kinds' shades, when it is near */
function categoryOf(fill: string | null): TakpatzCategory | null {
  if (!fill) return null;
  const rgb = (h: string) => [0, 2, 4].map((i) => parseInt(h.replace('#', '').slice(i, i + 2), 16));
  const [r, g, b] = rgb(fill);
  let best: { k: TakpatzCategory; d: number } | null = null;
  for (const k of TAKPATZ_CATEGORIES)
    for (const shade of [CATEGORY_INFO[k].mid, CATEGORY_INFO[k].dark, CATEGORY_INFO[k].light]) {
      const [x, y, z] = rgb(shade);
      const d = Math.hypot(r - x, g - y, b - z);
      if (!best || d < best.d) best = { k, d };
    }
  return best && best.d < 40 ? best.k : null;
}

/** one plan: the cadets' rows - their details (the main plan's), the experiences in the weeks and beside them */
function readBoard(s: Sheet, board: TakpatzBoard, kindOf: (label: string) => TakpatzCategory, thirdOf: ThirdOf = defaultThirdOf): { cadets: ParsedCadet[]; placements: ParsedPlacement[] } | null {
  const head = headRow(s, (t) => t === 'שם הצוער' || t === 'שם');
  if (!head) return null;
  const hr = s.cells.get(head.row)!;
  const colOf = (test: (t: string) => boolean) => [...hr].find(([, c]) => test(norm(c.text)))?.[0] ?? -1;
  const nameCol = head.cols[0];
  // "שליש" and "שליש עדכני" (the course's document now) - or "שליש" alone (as it was)
  const firstCol = colOf((t) => t === 'שליש');
  const nowCol = colOf((t) => t === 'שליש עדכני');
  const goalCols = [1, 2, 3].map((n) => colOf((t) => t === `יעד אישי ${n}`));
  const notesCol = colOf((t) => t === 'הערות');
  const ideasCol = colOf((t) => t.startsWith('רעיונות'));
  const thirdAt = (r: number, col: number) => thirdOf(textAt(s, r, col));
  // the weeks' columns: "שבוע 3" over its title
  const weekOf = new Map<number, number>();
  for (const [col, c] of hr) {
    const n = /שבוע\s*(\d+)/.exec(c.text)?.[1];
    if (n !== undefined && Number(n) >= FIRST_WEEK && Number(n) <= LAST_WEEK) weekOf.set(col, Number(n));
  }
  if (!weekOf.size) return null;
  const firstWeekCol = Math.min(...weekOf.keys());
  const lastWeekCol = Math.max(...weekOf.keys());
  const cadets: ParsedCadet[] = [];
  const placements: ParsedPlacement[] = [];
  const rows = [...s.cells.keys()].filter((r) => r > head.row).sort((a, b) => a - b);
  // the catalog under the cadets ("חציון א'", the kinds) ends them
  const LEGEND = new Set([...TAKPATZ_CATEGORIES.map((k) => norm(CATEGORY_INFO[k].label)), norm("חציון א'"), norm("חציון ב'")]);
  for (const r of rows) {
    if ([...s.cells.get(r)!.values()].some((c) => LEGEND.has(norm(c.text)))) break;
    const name = textAt(s, r, nameCol);
    if (!name) continue;
    cadets.push({
      name,
      ...(nowCol > 0 ? { third: thirdAt(r, nowCol), ...(firstCol > 0 ? { firstThird: thirdAt(r, firstCol) } : {}) } : firstCol > 0 ? { third: thirdAt(r, firstCol) } : {}),
      ...(goalCols.some((c) => c > 0) ? { goals: goalCols.map((c) => (c > 0 ? textAt(s, r, c) : '')) as [string, string, string] } : {}),
      ...(notesCol > 0 ? { notes: textAt(s, r, notesCol) } : {}),
      ...(ideasCol > 0 ? { ideas: textAt(s, r, ideasCol) } : {}),
    });
    const row = s.cells.get(r)!;
    for (const [col, cell] of [...row].sort((a, b) => a[0] - b[0])) {
      if (col < firstWeekCol || !cell.text) continue;
      const to = s.mergedTo.get(`${r}:${col}`) ?? col;
      const category = categoryOf(cell.fill) ?? kindOf(cell.text);
      if (col <= lastWeekCol) {
        const from = weekOf.get(col);
        if (from === undefined) continue;
        // a merge past the last week ends with it
        const end = weekOf.get(Math.min(to, lastWeekCol)) ?? from;
        placements.push({ cadet: name, board, label: cell.text, category, weekFrom: from, weekTo: Math.max(from, end), span: Math.max(1, end - from + 1) });
      } else placements.push({ cadet: name, board, label: cell.text, category, weekFrom: null, weekTo: null, span: Math.min(9, Math.max(1, to - col + 1)) });
    }
  }
  return { cadets, placements };
}

/** the tracking: an experience, its cadet, each stage's status */
function readTracking(s: Sheet): ParsedTakpatz['tracking'] {
  const head = headRow(s, (t) => t === 'התנסות', (t) => t === 'צוער');
  if (!head) return null;
  const hr = s.cells.get(head.row)!;
  const stageCols = TRACK_STAGES.map((st) => ({ key: st.key, col: [...hr].find(([, c]) => norm(c.text) === norm(st.label))?.[0] ?? -1 }));
  const out: NonNullable<ParsedTakpatz['tracking']> = [];
  for (const r of [...s.cells.keys()].filter((x) => x > head.row).sort((a, b) => a - b)) {
    const label = textAt(s, r, head.cols[0]);
    const cadet = textAt(s, r, head.cols[1]);
    if (!label || !cadet) continue;
    const stages: Partial<Record<StageKey, StageStatus>> = {};
    for (const { key, col } of stageCols) {
      const st = col > 0 ? STATUS_BY_LABEL.get(norm(textAt(s, r, col))) : undefined;
      if (st) stages[key] = st;
    }
    out.push({ label, cadet, stages });
  }
  return out;
}

/** the thirds after the ODT: a cadet, the third, the place */
function readThirds(s: Sheet, thirdOf: ThirdOf = defaultThirdOf): ParsedTakpatz['thirds'] {
  const head = headRow(s, (t) => t === 'שם', (t) => t === 'שליש', (t) => t.startsWith('מספור'));
  if (!head) return null;
  const out: NonNullable<ParsedTakpatz['thirds']> = [];
  for (const r of [...s.cells.keys()].filter((x) => x > head.row).sort((a, b) => a - b)) {
    const name = textAt(s, r, head.cols[0]);
    if (!name) continue;
    const rank = Number(textAt(s, r, head.cols[2]));
    out.push({ name, third: thirdOf(textAt(s, r, head.cols[1])), rank: Number.isInteger(rank) && rank > 0 ? rank : null });
  }
  return out;
}

/** what the takpatz file says - each part only when its sheet is there */
export function parseTakpatz(buf: Buffer, kindOf: (label: string) => TakpatzCategory = () => 'command_team', thirdOf: ThirdOf = defaultThirdOf): ParsedTakpatz {
  const sheets = readStyledXlsx(buf);
  const byName = (name: string) => sheets.find((s) => norm(s.name) === norm(name));
  const boards = sheets.map((s) => ({ s, b: readBoard(s, 'main', kindOf, thirdOf) })).filter((x) => x.b);
  // the main plan by its name, else the first plan; the second ("Sheet8") by its name, else the next plan
  const main = boards.find((x) => norm(x.s.name).replace(/ץ/g, 'צ') === 'תקפצ א') ?? boards[0];
  const alt = boards.find((x) => x !== main && norm(x.s.name) === norm('Sheet8')) ?? boards.find((x) => x !== main);
  const placements = [...(main?.b?.placements ?? []), ...(alt ? readBoard(alt.s, 'alt', kindOf)!.placements : [])];
  const tracking = (byName('מעקב התנסויות ומשובים') && readTracking(byName('מעקב התנסויות ומשובים')!)) || sheets.map(readTracking).find(Boolean) || null;
  const thirds = (byName('מיפוי שלישים לאחר ODT') && readThirds(byName('מיפוי שלישים לאחר ODT')!, thirdOf)) || sheets.map((x) => readThirds(x, thirdOf)).find(Boolean) || null;
  if (!main && !tracking && !thirds) throw badRequest('לא נמצא בקובץ תקפ"צ: צריך גיליון עם "שם הצוער" ועמודות "שבוע 0" עד "שבוע 8", כמו קובץ התקפ"צ של הקורס');
  return {
    cadets: main?.b?.cadets ?? null,
    boards: [...(main ? (['main'] as const) : []), ...(alt ? (['alt'] as const) : [])],
    placements,
    tracking,
    thirds,
  };
}

// ---------------- into the team's takpatz ----------------

export interface ApplyResult {
  /** the names in the file that are no cadet of the team */
  missing: string[];
  cadets: number;
  placements: number;
}

/** the file's takpatz into the team's: its cadets' details, their plans and tracking replaced by the file's */
export function applyTakpatz(teamId: number, p: ParsedTakpatz): ApplyResult {
  const team = db().all<{ id: number; first_name: string; last_name: string }>('SELECT id, first_name, last_name FROM cadets WHERE team_id = ?', teamId);
  const ids = new Map<string, number>();
  for (const c of team) {
    ids.set(nameKey(`${c.first_name} ${c.last_name}`), c.id);
    if (!ids.has(nameKey(`${c.last_name} ${c.first_name}`))) ids.set(nameKey(`${c.last_name} ${c.first_name}`), c.id);
  }
  const missing = new Set<string>();
  const idOf = (name: string) => {
    const id = ids.get(nameKey(name));
    if (!id) missing.add(name.trim());
    return id;
  };
  const catalog = db().all<{ id: number; name: string }>('SELECT id, name FROM takpatz_catalog');
  const catalogId = (label: string) => catalog.find((x) => nameKey(x.name) === nameKey(label))?.id ?? null;
  const now = nowIso();
  let cadets = 0;
  let placements = 0;
  db().tx(() => {
    // the details: the main plan's, the third and place from the thirds' sheet where it has them
    const thirds = new Map((p.thirds ?? []).map((t) => [nameKey(t.name), t]));
    const touched = new Set<number>();
    for (const c of p.cadets ?? []) {
      const id = idOf(c.name);
      if (!id) continue;
      const t = thirds.get(nameKey(c.name));
      upsertProfile(id, t ? { ...c, third: t.third, rank: t.rank } : c, now);
      touched.add(id);
      cadets++;
    }
    for (const t of p.thirds ?? []) {
      const id = idOf(t.name);
      if (!id || touched.has(id)) continue;
      db().run(
        `INSERT INTO takpatz_profiles(cadet_id, third, rank, third_updated_at, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(cadet_id) DO UPDATE SET third = excluded.third, rank = excluded.rank, third_updated_at = excluded.third_updated_at, updated_at = excluded.updated_at`,
        id,
        t.third,
        t.rank,
        now,
        now,
      );
    }

    // the plans: the file's, for the cadets it has
    const inFile = [...new Set([...(p.cadets ?? []).map((c) => idOf(c.name)), ...p.placements.map((x) => idOf(x.cadet))].filter((x): x is number => !!x))];
    const list = inFile.map(() => '?').join(', ');
    // without the tracking's sheet, the stages of an experience of the plan stay with the experience of its name
    const kept = !p.tracking && inFile.length ? db().all<{ id: number; cadet_id: number; label: string; stages: string }>(`SELECT id, cadet_id, label, stages FROM takpatz_tracking WHERE placement_id IS NOT NULL AND cadet_id IN (${list})`, ...inFile) : [];
    if (inFile.length) {
      for (const b of p.boards) db().run(`DELETE FROM takpatz_placements WHERE board = ? AND cadet_id IN (${list})`, b, ...inFile);
      if (p.tracking) db().run(`DELETE FROM takpatz_tracking WHERE cadet_id IN (${list})`, ...inFile);
      else for (const t of kept) db().run('DELETE FROM takpatz_tracking WHERE id = ?', t.id);
    }
    const mainIds = new Map<string, number>();
    for (const x of p.placements) {
      const id = idOf(x.cadet);
      if (!id) continue;
      const pid = db().run(
        `INSERT INTO takpatz_placements(cadet_id, board, category, catalog_id, label, week_from, week_to, span, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?)`,
        id,
        x.board,
        x.category,
        catalogId(x.label),
        x.label.slice(0, 200),
        x.weekFrom,
        x.weekTo,
        x.span,
        now,
        now,
      ).id;
      placements++;
      const key = `${id}:${nameKey(x.label)}`;
      if (x.board === 'main' && !mainIds.has(key)) mainIds.set(key, pid);
    }
    // the tracking: the file's rows, each with its experience of the plan where there is one
    const rows = p.tracking
      ? p.tracking.map((t) => ({ cadet: idOf(t.cadet), label: t.label, stages: JSON.stringify(Object.fromEntries(STAGE_KEYS.filter((k) => t.stages[k]).map((k) => [k, { status: t.stages[k], date: null, note: '' }]))) }))
      : kept.map((t) => ({ cadet: t.cadet_id, label: t.label, stages: t.stages }));
    const linked = new Set<number>();
    for (const t of rows) {
      if (!t.cadet || !inFile.includes(t.cadet)) continue;
      const found = mainIds.get(`${t.cadet}:${nameKey(t.label)}`);
      const placementId = found && !linked.has(found) ? found : null;
      // kept from before: only back to its experience - one no longer in the plan is gone with it
      if (!p.tracking && !placementId) continue;
      if (placementId) linked.add(placementId);
      db().run('INSERT INTO takpatz_tracking(cadet_id, placement_id, label, week, stages, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, ?, ?)', t.cadet, placementId, t.label.slice(0, 200), t.stages, now, now);
    }
    db().run('INSERT INTO takpatz_history(team_id, cadet_id, actor_id, text, at) VALUES (?, NULL, NULL, ?, ?)', teamId, 'התקפ"צ עודכן מהגיליון המקושר', now);
  });
  changed('takpatz');
  return { missing: [...missing], cadets, placements };
}

/** a cadet's details as the file has them: what it has a column for, the rest as it was */
function upsertProfile(cadetId: number, c: ParsedCadet & { rank?: number | null }, now: string): void {
  db().run('INSERT INTO takpatz_profiles(cadet_id, updated_at) VALUES (?, ?) ON CONFLICT(cadet_id) DO NOTHING', cadetId, now);
  const set: string[] = [];
  const values: (string | number | null)[] = [];
  const put = (col: string, v: string | number | null | undefined) => {
    if (v === undefined) return;
    set.push(`${col} = ?`);
    values.push(v);
  };
  put('goal1', c.goals?.[0]);
  put('goal2', c.goals?.[1]);
  put('goal3', c.goals?.[2]);
  put('notes', c.notes);
  put('ideas', c.ideas);
  put('first_third', c.firstThird);
  put('third', c.third);
  put('rank', c.rank);
  if (c.third !== undefined || c.rank !== undefined) put('third_updated_at', now);
  db().run(`UPDATE takpatz_profiles SET ${[...set, 'updated_at = ?'].join(', ')} WHERE cadet_id = ?`, ...values, now, cadetId);
}

// ---------------- the link, and reading it again ----------------

interface SourceRow {
  team_id: number;
  link: string;
  digest: string;
  synced_at: string | null;
  error: string;
  missing: string;
}

// read at most once a minute for each team (by this server); one read at a time
const checked = new Map<number, number>();
const running = new Map<number, Promise<boolean>>();
const EVERY_MS = 60_000;

const sourceRow = (teamId: number) => db().get<SourceRow>('SELECT team_id, link, digest, synced_at, error, missing FROM takpatz_sources WHERE team_id = ?', teamId);

export function takpatzSource(teamId: number): TakpatzSource | null {
  const r = sourceRow(teamId);
  if (!r) return null;
  let missing: string[] = [];
  try {
    missing = JSON.parse(r.missing) as string[];
  } catch {
    /* none */
  }
  return { link: r.link, syncedAt: r.synced_at, error: r.error, missing };
}

/** is the team's takpatz kept in a file (and so not changed here)? */
export const isSynced = (teamId: number | null): boolean => !!teamId && !!db().get('SELECT 1 FROM takpatz_sources WHERE team_id = ?', teamId);

const linkSchema = z.object({ link: z.string().trim().max(2000).nullable() });

/** the file the team's takpatz is kept in - or none (the app keeps it again, as the file last had it) */
export async function setTakpatzSource(actor: UserRow, teamId: number, raw: unknown): Promise<void> {
  const { link } = linkSchema.parse(raw);
  if (!link) {
    db().run('DELETE FROM takpatz_sources WHERE team_id = ?', teamId);
    changed('takpatz');
    return;
  }
  googleDownloadUrls(link); // a Google Sheets or Drive address, or why not
  // read once before it is kept: a file that cannot be read, or is no takpatz, is said now
  const parsed = await readSource(link);
  db().run(
    `INSERT INTO takpatz_sources(team_id, link, digest, error, missing, set_by, set_at) VALUES (?, ?, '', '', '[]', ?, ?)
     ON CONFLICT(team_id) DO UPDATE SET link = excluded.link, digest = '', error = '', missing = '[]', set_by = excluded.set_by, set_at = excluded.set_at`,
    teamId,
    link,
    actor.id,
    nowIso(),
  );
  store(teamId, parsed);
  checked.set(teamId, Date.now());
}

async function readSource(link: string): Promise<ParsedTakpatz> {
  const viaAccount = await downloadWithCourseDrive(link).catch(() => null);
  const buf = viaAccount ?? (await downloadGoogleSheet(link, MAX_BYTES));
  const catalog = db().all<{ name: string; kind: string }>('SELECT name, kind FROM takpatz_catalog');
  const kindOf = (label: string): TakpatzCategory => {
    const k = catalog.find((x) => nameKey(x.name) === nameKey(label))?.kind;
    return (TAKPATZ_CATEGORIES as readonly string[]).includes(k ?? '') ? (k as TakpatzCategory) : 'command_team';
  };
  const options = columnOptions();
  return parseTakpatz(buf, kindOf, (text) => optionByLabel(options, text));
}

/** applied when what the file says changed since it was last applied */
function store(teamId: number, parsed: ParsedTakpatz): boolean {
  const digest = createHash('sha256').update(JSON.stringify(parsed)).digest('hex');
  const r = sourceRow(teamId);
  if (r && r.digest === digest && !r.error) return false;
  const result = r && r.digest === digest ? null : applyTakpatz(teamId, parsed);
  db().run(
    'UPDATE takpatz_sources SET digest = ?, synced_at = ?, error = ?, missing = COALESCE(?, missing) WHERE team_id = ?',
    digest,
    nowIso(),
    '',
    result ? JSON.stringify(result.missing) : null,
    teamId,
  );
  changed('takpatz');
  return true;
}


/** the file read again, when it was not read in the last minute: true when the takpatz changed */
export async function syncTakpatz(teamId: number, force = false): Promise<boolean> {
  const r = sourceRow(teamId);
  if (!r) return false;
  if (!force && Date.now() - (checked.get(teamId) ?? 0) < EVERY_MS) return false;
  const busy = running.get(teamId);
  if (busy) return busy;
  checked.set(teamId, Date.now());
  const run = (async () => {
    try {
      return store(teamId, await readSource(r.link));
    } catch (e) {
      const message = (e as Error).message || 'לא הצלחנו לקרוא את הגיליון';
      // the takpatz stays as it was; what went wrong is said (and kept only when it is new)
      if (sourceRow(teamId)?.error !== message) {
        db().run('UPDATE takpatz_sources SET error = ? WHERE team_id = ?', message.slice(0, 500), teamId);
        changed('takpatz');
        return true;
      }
      return false;
    } finally {
      running.delete(teamId);
    }
  })();
  running.set(teamId, run);
  return run;
}

/** the tests start from a clean slate */
export function resetTakpatzSync(): void {
  checked.clear();
  running.clear();
}
