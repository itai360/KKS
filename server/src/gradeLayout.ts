// The course's grade sheet columns (גליון הציונים), in the sheet's own order. The grades screen shows them so -
// a column no cadet has a grade in yet too - and each one says where its grades are: a field of the evaluation
// file (כש"ג פתיחה - the threshold fitness score, מבחן 1 - the first exam), one of the course's other grades
// (ציון חש"צ), or nowhere yet (a column of grades still to come). Until a sheet is uploaded the course's own
// sheet is the default (shared/evaluation.ts); each upload of it adds its new columns, each in its place, and
// what the sheet names a column by is also where a grade typed in the app is written into it (gradeSheet.ts).

import { EVALUATION_FIELDS, EXAM_FIELDS, GRADE_SHEET_CHECKS, GRADE_SHEET_COLUMNS, GRADE_SHEET_LAYOUT } from '../../shared/evaluation';
import { searchKey } from '../../shared/search';
import type { EvaluationExams, EvaluationField, GradeSheetColumn, GradeTarget } from '../../shared/types';
import { db } from './db';

type ExamKey = keyof EvaluationExams;

const KNOWN = new Map(Object.entries(GRADE_SHEET_COLUMNS).flatMap(([field, names]) => names!.map((n) => [searchKey(n), field as ExamKey])));
/** the file's field a sheet column's header names (כש"ג פתיחה - the threshold fitness score) */
export const knownField = (header: string): ExamKey | null => KNOWN.get(searchKey(header)) ?? null;

const CHECKS = new Map(Object.entries(GRADE_SHEET_CHECKS).flatMap(([check, names]) => names.map((n) => [searchKey(n), check])));
/** the square of "מעקב על צוערים" a sheet column's header names (פ"א מפ - the company commander's talk) */
export const checkOf = (header: string): string | null => CHECKS.get(searchKey(header)) ?? null;

const items = () => db().all<{ id: number; name: string }>('SELECT id, name FROM grade_items ORDER BY id');

function stored(): GradeSheetColumn[] | null {
  const rows = db().all<{ header: string; target: string | null }>('SELECT header, target FROM grade_sheet_columns ORDER BY position');
  return rows.length ? rows.map((r) => ({ header: r.header, target: r.target as GradeTarget | null })) : null;
}

/** where a column's grades are: where they were brought to (while it is still there), the field its header names,
 *  a grade of its name - or nowhere yet */
function resolve(c: GradeSheetColumn, list: { id: number; name: string }[]): GradeTarget | null {
  const t = c.target;
  if (t && (EXAM_FIELDS as string[]).includes(t)) return t;
  if (t?.startsWith('item:') && list.some((i) => `item:${i.id}` === t)) return t;
  const known = knownField(c.header);
  if (known) return known;
  const same = list.find((i) => searchKey(i.name) === searchKey(c.header));
  return same ? `item:${same.id}` : null;
}

/** the course's grade sheet columns, in order, each where its grades are - a grade in two columns only in the first */
export function gradeLayout(): GradeSheetColumn[] {
  const list = items();
  const seen = new Set<string>();
  return (stored() ?? GRADE_SHEET_LAYOUT.map((header) => ({ header, target: null })))
    .map((c) => {
      const target = resolve(c, list);
      const check = target ? null : checkOf(c.header);
      return check ? { header: c.header, target, check } : { header: c.header, target };
    })
    .filter((c) => !c.target || (!seen.has(c.target) && !!seen.add(c.target)));
}

const sameColumn = (a: GradeSheetColumn, b: GradeSheetColumn) => searchKey(a.header) === searchKey(b.header) || (!!a.target && a.target === b.target);

/**
 * An uploaded sheet's columns into the course's: a column already there keeps its place and its name (and learns
 * where its grades went, if it did not know), a new one goes right after the column before it in the sheet - so a
 * sheet of a single exam adds that exam, and leaves the order as it was.
 */
export function mergeLayout(course: GradeSheetColumn[], sheet: GradeSheetColumn[]): GradeSheetColumn[] {
  const out = course.map((c) => ({ ...c }));
  let after = -1;
  for (const c of sheet) {
    const at = out.findIndex((o) => sameColumn(o, c));
    if (at >= 0) {
      out[at].target ??= c.target;
      after = at;
    } else {
      out.splice(after + 1, 0, { ...c });
      after++;
    }
  }
  return out;
}

/** an uploaded sheet's columns, added to the course's */
export function addSheetColumns(sheet: GradeSheetColumn[]): void {
  if (!sheet.length) return;
  const next = mergeLayout(gradeLayout(), sheet);
  db().tx(() => {
    db().run('DELETE FROM grade_sheet_columns');
    next.forEach((c, i) => db().run('INSERT INTO grade_sheet_columns(position, header, target) VALUES (?, ?, ?)', i, c.header, c.target));
  });
}

/**
 * The headers a grade may have in the sheet, the first its own: a field's name in the file ("מבחן מקראות - מועד
 * א׳") or one of the course's grades - then the course's column it is in, then what sheets call that field.
 */
export function sheetNamesOf(column: string): string[] {
  const key = searchKey(column);
  const field = (Object.keys(EVALUATION_FIELDS) as EvaluationField[]).find((f) => EVALUATION_FIELDS[f].section === 'exams' && searchKey(EVALUATION_FIELDS[f].label) === key) as ExamKey | undefined;
  const item = field ? undefined : items().find((i) => searchKey(i.name) === key);
  const target = field ?? (item ? `item:${item.id}` : null);
  const names = [column];
  if (target) for (const c of gradeLayout()) if (c.target === target) names.push(c.header);
  if (field) names.push(...(GRADE_SHEET_COLUMNS[field] ?? []));
  return [...new Set(names)];
}

/** the squares of "מעקב על צוערים" the course's grade sheet shows (פ"א מפ), marked - by cadet, then by the square */
export function sheetChecks(layout: GradeSheetColumn[]): Map<number, Record<string, { at: string; byName: string }>> {
  const keys = [...new Set(layout.flatMap((c) => (c.check ? [c.check] : [])))];
  const out = new Map<number, Record<string, { at: string; byName: string }>>();
  if (!keys.length) return out;
  const rows = db().all<{ cadet_id: number; item: string; done_at: string; by_name: string | null }>(
    `SELECT s.cadet_id, s.item, s.done_at, u.display_name AS by_name FROM staff_checks s LEFT JOIN users u ON u.id = s.done_by WHERE s.item IN (${keys.map(() => '?').join(',')})`,
    ...keys,
  );
  for (const r of rows) out.set(r.cadet_id, { ...out.get(r.cadet_id), [r.item]: { at: r.done_at, byName: r.by_name ?? '' } });
  return out;
}
