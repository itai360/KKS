// Grades from the course's grade sheet (גליון הציונים). After an exam or a fitness test the course
// commander uploads the sheet (or a link to it); each cadet is found by personal number (or by name),
// and every number lands in that cadet's evaluation file: a column the file knows fills its field
// (כש"ג פתיחה - the threshold fitness score, ציון מקראות - the readings exam...), any other column of
// numbers becomes one of the course's other grades, named as in the sheet. The commander sees what
// will change before anything is written; every change is kept in the file's history, and an empty
// cell never erases a grade.

import { z } from 'zod';
import { EVALUATION_FIELDS, EXAM_FIELDS, EXAM_REPS_FIELDS, EXAM_TESTS, EXAM_TEXT_FIELDS, testOf } from '../../shared/evaluation';
import { searchKey } from '../../shared/search';
import type { EvaluationExams, ExamTest, GradeColumn, GradeImportPreview, GradeImportResult, GradeSheetColumn, GradeTarget } from '../../shared/types';
import type { UserRow } from './auth';
import { badRequest, forbidden, nowIso } from './core';
import { db } from './db';
import { addSheetColumns, checkOf, knownField } from './gradeLayout';
import { markFromSheet } from './staffChecks';
import { staffCheckItem } from '../../shared/staffChecks';
import { examValue, gradeValue, setExamValue, setGrade, touched } from './evaluations';
import { changed, logActivity } from './journal';
import { readSpreadsheet } from './sheets';
import { may } from './abilities';

type ExamKey = keyof EvaluationExams;

const requireCommanderActor = (actor: UserRow) => {
  if (!may(actor, 'imports')) throw forbidden('ייבוא ציונים לכל הקורס הוא של מפקד הקורס');
};

// ---------------- reading the sheet ----------------

/** The sheets of an uploaded file, empty rows left out; the grade sheet (with a personal number column) first. */
export function readGradeSheets(actor: UserRow, buf: Buffer): { name: string; rows: string[][] }[] {
  requireCommanderActor(actor);
  return gradeSheetsOf(buf);
}

export function gradeSheetsOf(buf: Buffer): { name: string; rows: string[][] }[] {
  const sheets = readSpreadsheet(buf)
    .map((s) => ({ name: s.name, rows: s.rows.filter((r) => r.some((c) => c.trim() !== '')).slice(0, 3000) }))
    .filter((s) => s.rows.length > 0);
  if (!sheets.length) throw badRequest('הקובץ ריק');
  return sheets.sort((a, b) => Number(!!headerOf(b.rows)) - Number(!!headerOf(a.rows)));
}

const IDENTITY: [string[], 'pn' | 'first' | 'last' | 'full' | 'team'][] = [
  [['מספר אישי', 'מ.א', 'מ"א', 'מא'], 'pn'],
  [['שם פרטי'], 'first'],
  [['שם משפחה'], 'last'],
  [['שם מלא', 'שם', 'שם הצוער'], 'full'],
  [['צוות', 'מספר', '#', 'מס"ד', "מס'", 'מספר סידורי', 'מס סידורי'], 'team'],
];
const identityOf = (cell: string) => {
  const k = searchKey(cell);
  return IDENTITY.find(([names]) => names.some((n) => searchKey(n) === k))?.[1] ?? null;
};

export interface Header {
  row: number;
  pn: number;
  first: number;
  last: number;
  full: number;
  grades: { index: number; header: string }[];
}

/** the header row: one of the first rows, with a personal number or a name column */
export function headerOf(rows: string[][]): Header | null {
  for (let r = 0; r < Math.min(rows.length, 20); r++) {
    const kinds = rows[r].map(identityOf);
    const at = (k: string) => kinds.indexOf(k as never);
    if (at('pn') < 0 && at('full') < 0 && (at('first') < 0 || at('last') < 0)) continue;
    const grades = rows[r].map((h, index) => ({ index, header: h.replace(/\s+/g, ' ').trim() })).filter((c, i) => c.header && !kinds[i]);
    return { row: r, pn: at('pn'), first: at('first'), last: at('last'), full: at('full'), grades };
  }
  return null;
}

const normalizePn = (v: string) => v.trim().replace(/\.0+$/, '').replace(/\D/g, '');

type Cell = { kind: 'empty' } | { kind: 'value'; value: number | string } | { kind: 'range' } | { kind: 'other' };

/** a run's time as the file keeps it ("12:05"): typed as minutes and seconds, as an hour Excel read the minutes
 *  for (12:05:00), as part of a day (Excel's own time), or as minutes with a point (12.05) */
export function runTime(raw: string): string | null {
  const t = raw.trim().replace(/[׳']/g, ':').replace(/״|"/g, '');
  // a 3 km run takes minutes - 1:00:00 and the like are a sheet's way of saying "didn't run"
  const mmss = (m: number, sec: number) => (sec < 60 && m >= 5 && m <= 45 ? `${m}:${String(sec).padStart(2, '0')}` : null);
  let m = /^(\d{1,2}):(\d{2})$/.exec(t);
  if (m) return mmss(Number(m[1]), Number(m[2]));
  m = /^(\d{1,2}):(\d{2}):(\d{2})(?:\.\d+)?$/.exec(t);
  if (m) {
    const [h, mi, se] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (h === 0) return mmss(mi, se);
    // minutes and seconds Excel took for hours and minutes
    if (se === 0) return mmss(h, mi);
    return mmss(h * 60 + mi, se);
  }
  if (/^\d*\.\d+$/.test(t) && Number(t) < 1) {
    const secs = Math.round(Number(t) * 86_400);
    return mmss(Math.floor(secs / 60), secs % 60);
  }
  m = /^(\d{1,2})(?:\.(\d{1,2}))?$/.exec(t);
  if (m) return mmss(Number(m[1]), Number((m[2] ?? '0').padEnd(2, '0')));
  return null;
}

/** a cell for a target: a run's time, a number of push-ups, a grade of 0-100 - or out of range, something else, nothing */
export function cellValue(raw: string | undefined, target: GradeTarget = 'new'): Cell {
  const t = (raw ?? '').trim().replace(',', '.');
  if (!t) return { kind: 'empty' };
  if ((EXAM_TEXT_FIELDS as string[]).includes(target)) {
    const v = runTime(t);
    return v ? { kind: 'value', value: v } : { kind: 'other' };
  }
  if (!/^-?\d+(\.\d+)?$/.test(t)) return { kind: 'other' };
  const n = Math.round(Number(t) * 100) / 100;
  if ((EXAM_REPS_FIELDS as string[]).includes(target)) return Number.isInteger(n) && n >= 0 && n <= 1000 ? { kind: 'value', value: n } : { kind: 'range' };
  return n < 0 || n > 100 ? { kind: 'range' } : { kind: 'value', value: n };
}

/** a cell that marks a square as done: V (or ✓, כן, בוצע) - an X, or anything else, is not */
export const isMark = (raw: string | undefined) => /^(v|✓|✔|☑|כן|בוצע|נעשה|בוצעה|נעשתה)$/i.test((raw ?? '').trim());

export interface Parsed {
  header: Header;
  rows: { line: number; cells: string[]; name: string; personalNumber: string; cadetId: number | null; cadetName: string | null }[];
}

/** the cadets' rows under the header, each matched to a cadet of the course */
export function parse(table: string[][]): Parsed {
  const header = headerOf(table);
  if (!header) throw badRequest('לא נמצאה שורת כותרות עם "מספר אישי" או שם הצוער');
  const cadets = db().all<{ id: number; first_name: string; last_name: string; personal_number: string }>('SELECT id, first_name, last_name, personal_number FROM cadets');
  const byPn = new Map(cadets.filter((c) => normalizePn(c.personal_number)).map((c) => [normalizePn(c.personal_number), c]));
  const byName = new Map<string, (typeof cadets)[number]>();
  for (const c of cadets) {
    byName.set(searchKey(`${c.first_name} ${c.last_name}`), c);
    byName.set(searchKey(`${c.last_name} ${c.first_name}`), c);
  }
  const rows: Parsed['rows'] = [];
  for (let r = header.row + 1; r < table.length; r++) {
    const cells = table[r];
    const at = (i: number) => (i >= 0 ? (cells[i] ?? '').trim() : '');
    const pn = normalizePn(at(header.pn));
    const name = (header.full >= 0 ? at(header.full) : `${at(header.first)} ${at(header.last)}`).replace(/\s+/g, ' ').trim();
    // a team's title row, or an empty one
    if (!pn && (!name || (header.full < 0 && (!at(header.first) || !at(header.last))))) continue;
    const c = (pn && byPn.get(pn)) || (name && byName.get(searchKey(name))) || null;
    rows.push({ line: r + 1, cells, name, personalNumber: pn, cadetId: c?.id ?? null, cadetName: c ? `${c.first_name} ${c.last_name}`.trim() : null });
  }
  if (!rows.length) throw badRequest('לא נמצאו צוערים מתחת לשורת הכותרות');
  return { header, rows };
}

// ---------------- what goes where ----------------

/** the grade now in the file for a target (a score field, or one of the course's grades) */
export const current = (cadetId: number, target: GradeTarget): number | string | null =>
  target.startsWith('item:') ? gradeValue(cadetId, Number(target.slice(5))) : examValue(cadetId, target as ExamKey);
export const same = (a: number | string | null, b: number | string) => a !== null && String(a).trim() === String(b).trim();
export const items = () => db().all<{ id: number; name: string }>('SELECT id, name FROM grade_items ORDER BY id');

function targetsList(): GradeImportPreview['targets'] {
  return [
    { value: 'skip', label: 'לא לייבא' },
    ...EXAM_FIELDS.map((k) => ({ value: k as GradeTarget, label: EVALUATION_FIELDS[k].label })),
    ...items().map((i) => ({ value: `item:${i.id}` as GradeTarget, label: `ציון: ${i.name}` })),
    { value: 'new', label: 'ציון חדש בשם העמודה' },
  ];
}

const FITNESS: ExamTest[] = ['fitBase', 'fitMid', 'fitEnd'];

/** a fitness test's column by its header, whichever test it is: the run, its score, push-ups, their score, the total */
function fitnessSlot(header: string): 0 | 1 | 2 | 3 | 4 | null {
  const k = searchKey(header).replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
  const score = /ציונ/.test(k); // searchKey writes final letters as regular ones
  const run = /ריצה|ריצת|3 קמ|קמ$|זמן/.test(k);
  const push = /סמיכה|שמיכה|שכס/.test(k);
  if (run) return score ? 1 : 0;
  if (push) return score ? 3 : 2;
  if (/^(ציונ|ציונ סופי|ציונ כשג|כשג|ציונ כושר|ציונ כושר גופני|סהכ|ציונ משוקלל)$/.test(k)) return 4;
  return null;
}
/** a sheet of a fitness test: it has a run or push-ups column */
export const isFitness = (headers: string[]) => headers.some((h) => fitnessSlot(h) === 0 || fitnessSlot(h) === 2);

/** the fitness test a sheet is likely for: the first whose total no cadet has yet - or the last */
function nextFitness(): ExamTest {
  for (const t of FITNESS) {
    const total = (EXAM_TESTS[t].fields as readonly ExamKey[])[4];
    if (!db().all<{ cadet_id: number }>('SELECT cadet_id FROM evaluation_files').some((f) => examValue(f.cadet_id, total) !== null)) return t;
  }
  return 'fitEnd';
}

/** a column's default: the field its header names, a grade of the same name, a new grade - or nothing, when it holds no numbers */
export function suggest(header: string, numbers: number, fitness: ExamTest | null): GradeTarget {
  if (fitness) {
    const slot = fitnessSlot(header);
    if (slot !== null) return (EXAM_TESTS[fitness].fields as readonly ExamKey[])[slot];
  }
  const known = knownField(header);
  if (known) return known;
  // the average of an exported sheet sums the others up: not one more grade
  if (searchKey(header) === searchKey('ממוצע')) return 'skip';
  const same = items().find((i) => searchKey(i.name) === searchKey(header));
  if (same) return `item:${same.id}`;
  return numbers > 0 ? 'new' : 'skip';
}

const targetSchema = z.string().refine((t) => t === 'skip' || t === 'new' || /^item:\d+$/.test(t) || (EXAM_FIELDS as string[]).includes(t), 'יעד לא מוכר');
const importSchema = z.object({
  rows: z.array(z.array(z.string().max(500))).min(2, 'הגליון ריק').max(3000, 'הגליון גדול מדי'),
  /** column index -> where it goes; a column not given gets its default */
  mapping: z.record(z.string(), targetSchema).optional().default({}),
  /** false: a grade already in the file stays as it is */
  overwrite: z.boolean().optional().default(false),
  /** a fitness test's sheet: which test it is (left out: the next one the course has no grades in) */
  fitness: z.enum(['fitBase', 'fitMid', 'fitEnd']).optional(),
});

function plan(raw: unknown) {
  const { rows: table, mapping, overwrite, fitness: chosen } = importSchema.parse(raw);
  const parsed = parse(table);
  const fitness = isFitness(parsed.header.grades.map((g) => g.header)) ? (chosen ?? nextFitness()) : null;
  const columns: GradeColumn[] = parsed.header.grades.map(({ index, header }) => {
    const numbers = parsed.rows.filter((r) => r.cadetId && cellValue(r.cells[index]).kind === 'value').length;
    const target = (mapping[String(index)] as GradeTarget | undefined) ?? suggest(header, numbers, fitness);
    const cells = parsed.rows.filter((r) => r.cadetId).map((r) => cellValue(r.cells[index], target));
    return { index, header, target, values: 0, changes: 0, same: 0, other: cells.filter((c) => c.kind === 'other').length, outOfRange: cells.filter((c) => c.kind === 'range').length, changed: [] };
  });
  // a column of a square of "מעקב על צוערים" (פ"א מפ), not sent to a grade: its marks (V) mark the square
  if (!fitness)
    for (const col of columns) {
      const key = col.target === 'skip' ? checkOf(col.header) : null;
      const item = key ? staffCheckItem(key) : null;
      if (!key || !item) continue;
      const marked = parsed.rows.filter((r) => r.cadetId && isMark(r.cells[col.index]));
      const done = new Set(db().all<{ cadet_id: number }>('SELECT cadet_id FROM staff_checks WHERE item = ?', key).map((x) => x.cadet_id));
      col.check = { key, label: item.label, marks: marked.length, adds: marked.filter((r) => !done.has(r.cadetId!)).length };
      col.other -= marked.length;
    }
  const used = columns.filter((c) => c.target !== 'skip' && c.target !== 'new').map((c) => c.target);
  const twice = used.find((t, i) => used.indexOf(t) !== i);
  if (twice) throw badRequest(`שתי עמודות מכוונות לאותו ציון (${labelOf(twice)}) - בחרו אחת`);
  for (const col of columns) {
    if (col.target === 'skip') continue;
    const itemId = col.target.startsWith('item:') ? Number(col.target.slice(5)) : null;
    if (itemId && !db().get('SELECT 1 FROM grade_items WHERE id = ?', itemId)) throw badRequest('הציון שנבחר לא נמצא');
    for (const r of parsed.rows) {
      if (!r.cadetId) continue;
      const v = cellValue(r.cells[col.index], col.target);
      if (v.kind !== 'value') continue;
      col.values++;
      const before = col.target === 'new' ? null : current(r.cadetId, col.target);
      if (same(before, v.value)) {
        col.same++;
        continue;
      }
      if (before === null) continue;
      col.changes++;
      if (col.changed.length < 200) col.changed.push({ cadetId: r.cadetId, name: r.cadetName ?? r.name, before, after: v.value });
    }
  }
  return { parsed, columns, overwrite, fitness };
}

export const labelOf = (t: GradeTarget) => (t.startsWith('item:') ? (items().find((i) => `item:${i.id}` === t)?.name ?? t) : (EVALUATION_FIELDS[t as ExamKey]?.label ?? t));

/** What the sheet would put where - nothing is written. */
export function previewGrades(actor: UserRow, raw: unknown): GradeImportPreview {
  requireCommanderActor(actor);
  const { parsed, columns, fitness } = plan(raw);
  return {
    headerRow: parsed.header.row + 1,
    fitness,
    columns,
    rows: parsed.rows.map(({ line, name, personalNumber, cadetId, cadetName }) => ({ line, name, personalNumber, cadetId, cadetName })),
    targets: targetsList(),
  };
}

/** A grade that came in by mistake goes away - while no cadet has a value in it. */
export function removeGradeItem(actor: UserRow, id: number): void {
  requireCommanderActor(actor);
  const item = db().get<{ name: string }>('SELECT name FROM grade_items WHERE id = ?', id);
  if (!item) throw badRequest('הציון לא נמצא');
  if (db().get('SELECT 1 FROM grade_values WHERE item_id = ?', id)) throw badRequest(`כבר הוזנו ציונים ב"${item.name}" - הוא נשאר בתיקים`);
  db().run('DELETE FROM grade_items WHERE id = ?', id);
  logActivity({ userId: actor.id, action: 'grades_import', text: `${actor.display_name} הסיר את "${item.name}" מהציונים בתיקי ההערכה` });
  changed('cadets');
}

/**
 * The sheet's grade columns, in its order, each where its grades went: one brought in, one sent to a field or a
 * grade (even with nothing in it to bring yet), and one still empty - a grade to come, shown before it has any.
 * A column of other things (words, a column chosen not to come) is not one of them.
 */
export function sheetColumns(parsed: Parsed, columns: GradeColumn[], went: Map<number, GradeTarget>): GradeSheetColumn[] {
  const out: GradeSheetColumn[] = [];
  for (const col of columns) {
    const header = col.header.slice(0, 60);
    const target = went.get(col.index) ?? (col.target === 'skip' || col.target === 'new' ? null : col.target);
    const empty = parsed.rows.every((r) => !(r.cells[col.index] ?? '').trim());
    // a column of marks for a square of "מעקב על צוערים" (פ"א מפ) is one of the sheet's too - its marks come from there
    if (target || checkOf(header) || (empty && searchKey(header) !== searchKey('ממוצע'))) out.push({ header, target });
  }
  return out;
}

/** the columns chosen not to come (לא לייבא) - the sheet read live leaves them out too; one brought in after all comes */
function rememberSkipped(raw: unknown, parsed: Parsed, columns: GradeColumn[]): void {
  const mapping = (raw as { mapping?: Record<string, string> }).mapping ?? {};
  const before = skippedColumns();
  const skipped = new Set(before);
  for (const col of columns) {
    const key = searchKey(col.header);
    if (col.target !== 'skip') skipped.delete(key);
    else if (mapping[String(col.index)] === 'skip' && suggest(col.header, parsed.rows.length, null) !== 'skip') skipped.add(key);
  }
  if (skipped.size === before.size && [...skipped].every((k) => before.has(k))) return;
  db().run("INSERT INTO grade_sheet(id, live_skip) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET live_skip = excluded.live_skip", JSON.stringify([...skipped]));
}

/** the sheet's columns (by their search key) the commander chose not to bring in */
export function skippedColumns(): Set<string> {
  try {
    return new Set(JSON.parse(db().get<{ live_skip: string }>('SELECT live_skip FROM grade_sheet WHERE id = 1')?.live_skip || '[]') as string[]);
  } catch {
    return new Set();
  }
}

/** Writes the sheet's grades into the cadets' files, each change in the file's history. */
export function importGrades(actor: UserRow, raw: unknown): GradeImportResult {
  requireCommanderActor(actor);
  const { parsed, columns, overwrite, fitness } = plan(raw);
  const result: GradeImportResult = { cadets: 0, set: 0, replaced: 0, kept: 0, unchanged: 0, unmatched: parsed.rows.filter((r) => !r.cadetId).length, checks: 0 };
  const touchedCadets = new Set<number>();
  /** where each column's grades went (a new grade: the one made for it) */
  const went = new Map<number, GradeTarget>();
  db().tx(() => {
    for (const col of columns) {
      if (col.target === 'skip' || col.values === 0) continue;
      let target = col.target;
      if (target === 'new') {
        const name = col.header.slice(0, 60);
        const existing = items().find((i) => searchKey(i.name) === searchKey(name));
        target = `item:${existing?.id ?? db().run('INSERT INTO grade_items(name, created_at) VALUES (?, ?)', name, nowIso()).id}`;
      }
      went.set(col.index, target);
      const itemId = target.startsWith('item:') ? Number(target.slice(5)) : null;
      // a grade of a test the course has not added yet: the test comes with it
      if (!itemId) {
        const test = testOf(target as ExamKey);
        if (!EXAM_TESTS[test].always) db().run('INSERT INTO evaluation_tests(test, added_by, added_at) VALUES (?, ?, ?) ON CONFLICT(test) DO NOTHING', test, actor.id, nowIso());
      }
      for (const r of parsed.rows) {
        if (!r.cadetId) continue;
        const v = cellValue(r.cells[col.index], target);
        if (v.kind !== 'value') continue;
        const before = current(r.cadetId, target);
        if (same(before, v.value)) {
          result.unchanged++;
          continue;
        }
        if (before !== null && !overwrite) {
          result.kept++;
          continue;
        }
        const wrote = itemId ? setGrade(actor, r.cadetId, itemId, before as number | null, v.value as number) : setExamValue(actor, r.cadetId, target as ExamKey, v.value);
        if (!wrote) continue;
        result.set++;
        if (before !== null) result.replaced++;
        touchedCadets.add(r.cadetId);
      }
    }
    // the marks (V) of a square of "מעקב על צוערים": marked there
    const markedCadets = new Set<number>();
    for (const col of columns) {
      if (!col.check?.adds) continue;
      for (const r of parsed.rows) {
        if (!r.cadetId || !isMark(r.cells[col.index]) || !markFromSheet(actor, r.cadetId, col.check.key)) continue;
        result.checks++;
        markedCadets.add(r.cadetId);
      }
    }
    for (const id of new Set([...touchedCadets, ...markedCadets])) touched(actor, id);
    // the grade sheet's columns join the course's, in their place - a fitness test's own sheet is not the grade sheet
    if (!fitness) {
      addSheetColumns(sheetColumns(parsed, columns, went));
      rememberSkipped(raw, parsed, columns);
    }
  });
  result.cadets = touchedCadets.size;
  if (result.set || result.checks) {
    const marks = result.checks ? `${result.set ? ', ' : ''}${result.checks} סימונים במעקב על צוערים` : '';
    logActivity({ userId: actor.id, action: 'grades_import', text: `${actor.display_name} ייבא מגליון הציונים: ${result.set ? `${result.set} ציונים ל-${result.cadets} צוערים` : ''}${marks}` });
    changed('cadets');
  }
  return result;
}
