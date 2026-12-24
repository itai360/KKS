// The course's grade sheet read live (גליון הציונים): a grade typed into the sheet comes into the cadet's
// evaluation file, and so to the grades screen, by itself. The sheet is the one the commander linked
// (gradeSheet.ts), read with the Google account connected for it, or as a file shared with "anyone with the link".
//
// It is read again once a minute while anyone has the app open, and every few seconds while the grades screen is.
// The reading itself waits for no one: it runs beside the requests, and what it found is put in with the next one
// (cloud.ts) - or at once, on a server that stays up.
//
// What comes in is what changed in the sheet since it was last read (grade_sheet_cells keeps that): a grade typed or
// changed there is set here; one the sheet did not touch stays as it is here, even when it was changed in the app; a
// grade erased there goes here too, while it is still the one the sheet brought. The first reading of a sheet
// replaces nothing: it fills what is empty, and tells the commander which grades differ. Each change is in the
// file's history, as the grade sheet's.

import { createHash } from 'node:crypto';
import { EXAM_TESTS, EXAM_TEXT_FIELDS, testOf } from '../../shared/evaluation';
import { searchKey } from '../../shared/search';
import type { EvaluationExams, GradeColumn, GradeLiveStatus, GradeTarget } from '../../shared/types';
import type { UserRow } from './auth';
import { HttpError, nowIso } from './core';
import { currentSlot, db, homeDb } from './db';
import { gradeValue, setExamValue, setGrade, touched } from './evaluations';
import { addSheetColumns, checkOf, gradeLayout } from './gradeLayout';
import { cellValue, current, gradeSheetsOf, headerOf, isFitness, isMark, items, labelOf, parse, same, sheetColumns, skippedColumns, suggest } from './grades';
import { downloadWithCourseDrive } from './gradeSheet';
import { changed, logActivity } from './journal';
import { downloadGoogleSheetNamed } from './sheets';
import { markFromSheet } from './staffChecks';

const MAX_BYTES = 15 * 1024 * 1024;
const READ_TIMEOUT_MS = 15_000;
/** a reading not put in by then is not put in: a newer one is made */
const KEEP_MS = 60_000;
/** the sheet emptied in one go (for the next course, or by mistake) empties nothing here */
const MAX_ERASED = 10;
/** a reading that fails now and then is not worth a word: said after a few in a row */
const FAILURES = 3;
const LIST = 50;

interface LiveRow {
  url: string;
  file_id: string;
  file_name: string;
  live: number;
  live_at: string | null;
  live_started: string;
  live_wrote: string;
  live_digest: string;
  live_error: string;
  live_info: string;
}
const row = () => db().get<LiveRow>('SELECT * FROM grade_sheet WHERE id = 1');
/** the current course's sheet only: not that of a course beside it, nor of one that ended */
const here = () => !currentSlot() && db() === homeDb();

interface Info {
  missing: string[];
  unread: GradeLiveStatus['unread'];
}

// ---------------- reading ----------------

interface Reading {
  fileId: string;
  /** ISO: what changed in the sheet since is not in it */
  started: string;
  rows?: string[][];
  name?: string;
  error?: string;
}

let running: Promise<void> | null = null;
let ready: Reading | null = null;
let looked = 0;
let checkedAt: string | null = null;
let failures = 0;
/** the serverless deployment (cloud.ts) puts a reading in itself, where it can save it */
let held = false;
export const holdLiveReadings = (): void => void (held = true);

async function read(r: LiveRow): Promise<Reading> {
  const started = new Date().toISOString();
  const link = /^https?:/i.test(r.url) ? r.url : `https://docs.google.com/spreadsheets/d/${r.file_id}/edit`;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Google לא ענה בזמן')), READ_TIMEOUT_MS);
  });
  try {
    const file = await Promise.race([
      (async () => {
        const mine = await downloadWithCourseDrive(link).catch(() => null);
        if (mine) return { buf: mine, name: '' };
        return downloadGoogleSheetNamed(link, MAX_BYTES).catch(() => {
          throw new Error('הגליון לא נפתח לקריאה. אפשר לשתף אותו ב-Google "כל מי שיש לו את הקישור" (צופה), או לחבר חשבון Google שיש לו גישה אליו (במסך "מעקב על צוערים")');
        });
      })(),
      late,
    ]);
    // a fitness test's own sheet does not say which test it is: brought in by "ייבוא ציונים"
    const sheet = gradeSheetsOf(file.buf).find((s) => {
      const h = headerOf(s.rows);
      return h && !isFitness(h.grades.map((g) => g.header));
    });
    if (!sheet) throw new Error('לא נמצאה בגליון שורת כותרות עם "מספר אישי" או שם הצוער ועמודות של ציונים');
    return { fileId: r.file_id, started, rows: sheet.rows, name: file.name };
  } catch (e) {
    return { fileId: r.file_id, started, error: (e as Error).message || 'לא הצלחנו לקרוא את הגליון' };
  } finally {
    clearTimeout(timer);
  }
}

/** Reads the sheet again, beside whatever is running, when it was not read in the last `every` ms. */
export function lookAtGradeSheet(every: number): void {
  if (!here() || running || Date.now() - looked < every) return;
  const r = row();
  if (!r?.live || !r.file_id) return;
  looked = Date.now();
  running = read(r)
    .then((x) => {
      ready = x;
      if (!held) putLiveReading();
    })
    .catch((e) => console.error('[grade sheet live]', e))
    .finally(() => {
      running = null;
    });
}

/** a reading under way - the serverless platform keeps the instance up for it */
export const gradeSheetSettled = (): Promise<unknown> => running ?? Promise.resolve();

/** what was read since the last request, put in (cloud.ts saves it) */
export function putLiveReading(): void {
  const x = ready;
  ready = null;
  if (x && here() && Date.now() - Date.parse(x.started) <= KEEP_MS) putIn(x);
}

function putIn(x: Reading): void {
  try {
    put(x);
  } catch (e) {
    // nothing of it went in: what is wrong with the sheet is said
    if (!(e instanceof HttpError)) console.error('[grade sheet live] not put in', e);
    say(e instanceof HttpError ? e.message : 'לא הצלחנו להכניס את הציונים מהגליון');
  }
}

/** the commander's "read now": the sheet read and put in before the answer, and what went wrong said at once */
export async function readGradeSheetNow(): Promise<void> {
  await gradeSheetSettled();
  const r = row();
  if (!here() || !r?.live || !r.file_id) return;
  looked = Date.now();
  const x = await read(r);
  ready = null;
  failures = FAILURES;
  putIn(x);
}

const say = (error: string) => {
  if (row()?.live_error !== error) db().run('UPDATE grade_sheet SET live_error = ? WHERE id = 1', error.slice(0, 500));
};

// ---------------- into the files ----------------

interface LiveColumn {
  index: number;
  header: string;
  target: GradeTarget;
  /** a square of "מעקב על צוערים" (פ"א מפ) */
  check: string | null;
}

function put(x: Reading): void {
  const r = row();
  if (!r?.live || r.file_id !== x.fileId) return;
  // older than what is in already, or than a grade the app wrote into the sheet: not the sheet as it is now
  if (x.started <= r.live_started || (r.live_wrote && Date.parse(x.started) <= Date.parse(r.live_wrote) + 2000)) {
    looked = 0;
    return;
  }
  if (x.error || !x.rows) {
    if (++failures >= FAILURES) say(x.error ?? '');
    console.warn(`[grade sheet live] not read (${failures}): ${x.error}`);
    return;
  }
  failures = 0;
  checkedAt = x.started;

  const parsed = parse(x.rows);
  // a cadet in two rows: the first one counts
  const seen = new Set<number>();
  const rows = parsed.rows.filter((p) => p.cadetId && !seen.has(p.cadetId) && !!seen.add(p.cadetId)) as (typeof parsed.rows[number] & { cadetId: number })[];
  // where each column goes: where it went before, else as an import suggests - two of one grade: the first
  const known = new Map(gradeLayout().flatMap((c) => (c.target ? [[searchKey(c.header), c.target] as const] : [])));
  const skipped = skippedColumns();
  const taken = new Set<GradeTarget>();
  const columns: LiveColumn[] = parsed.header.grades.map(({ index, header }) => {
    const numbers = rows.filter((p) => cellValue(p.cells[index]).kind === 'value').length;
    let target: GradeTarget = skipped.has(searchKey(header)) ? 'skip' : (known.get(searchKey(header)) ?? suggest(header, numbers, null));
    if (target !== 'skip' && target !== 'new') target = taken.has(target) ? 'skip' : (taken.add(target), target);
    return { index, header, target, check: target === 'skip' ? checkOf(header) : null };
  });
  const missing = parsed.rows.filter((p) => !p.cadetId).map((p) => p.name || p.personalNumber);
  const digest = createHash('sha256')
    .update(JSON.stringify([columns, rows.map((p) => [p.cadetId, ...columns.map((c) => (p.cells[c.index] ?? '').trim())]), missing]))
    .digest('hex');
  if (digest === r.live_digest) {
    say('');
    return;
  }

  const first = !r.live_digest;
  const before = new Map(db().all<{ cadet_id: number; target: string; value: string }>('SELECT * FROM grade_sheet_cells').map((c) => [`${c.cadet_id}|${c.target}`, c.value]));
  const info: Info = { missing: missing.slice(0, LIST), unread: [] };
  const done = { set: 0, erased: 0, marks: 0 };
  const cadets = new Set<number>();
  const keep = (cadetId: number, target: string, value: string) =>
    db().run('INSERT INTO grade_sheet_cells(cadet_id, target, value) VALUES (?, ?, ?) ON CONFLICT(cadet_id, target) DO UPDATE SET value = excluded.value', cadetId, target, value);
  const forget = (cadetId: number, target: string) => db().run('DELETE FROM grade_sheet_cells WHERE cadet_id = ? AND target = ?', cadetId, target);

  db().tx(() => {
    const went = new Map<number, GradeTarget>();
    const erase: { cadetId: number; target: GradeTarget; was: string }[] = [];
    for (const col of columns) {
      if (col.check) {
        const target = `check:${col.check}`;
        for (const p of rows) {
          const marked = isMark(p.cells[col.index]);
          const was = before.has(`${p.cadetId}|${target}`);
          // only a V that was not there before: a square cleared in the app is not marked again by the same V
          if (marked && !was) {
            keep(p.cadetId, target, 'V');
            if (markFromSheet(null, p.cadetId, col.check)) {
              done.marks++;
              cadets.add(p.cadetId);
            }
          } else if (!marked && was) forget(p.cadetId, target);
        }
        continue;
      }
      if (col.target === 'skip') continue;
      let target = col.target;
      if (target === 'new') {
        const name = col.header.slice(0, 60);
        const existing = items().find((i) => searchKey(i.name) === searchKey(name));
        target = `item:${existing?.id ?? db().run('INSERT INTO grade_items(name, created_at) VALUES (?, ?)', name, nowIso()).id}`;
      }
      went.set(col.index, target);
      for (const p of rows) {
        const raw = p.cells[col.index];
        const v = cellValue(raw, target);
        const was = before.get(`${p.cadetId}|${target}`);
        if (v.kind === 'empty') {
          if (was !== undefined) erase.push({ cadetId: p.cadetId, target, was });
          continue;
        }
        if (v.kind !== 'value') {
          // a formula with nothing to count yet (#DIV/0!) is not a grade that was missed
          if (!/^#/.test((raw ?? '').trim()) && info.unread.length < LIST) info.unread.push({ name: p.cadetName ?? p.name, column: col.header, text: (raw ?? '').trim().slice(0, 60) });
          continue;
        }
        if (was === String(v.value)) continue;
        keep(p.cadetId, target, String(v.value));
        const now = current(p.cadetId, target);
        if (same(now, v.value) || (first && now !== null)) continue;
        if (setValue(null, p.cadetId, target, v.value)) {
          done.set++;
          cadets.add(p.cadetId);
        }
      }
    }
    for (const e of erase) {
      forget(e.cadetId, e.target);
      if (erase.length > MAX_ERASED || !same(current(e.cadetId, e.target), e.was)) continue;
      if (setValue(null, e.cadetId, e.target, null)) {
        done.erased++;
        cadets.add(e.cadetId);
      }
    }
    for (const id of cadets) touched(null, id);
    addSheetColumns(
      sheetColumns(
        parsed,
        columns.map((c): GradeColumn => ({ index: c.index, header: c.header, target: c.target, values: 0, changes: 0, same: 0, other: 0, outOfRange: 0, changed: [] })),
        went,
      ),
    );
    const any = done.set + done.erased + done.marks > 0;
    db().run(
      `UPDATE grade_sheet SET live_digest = ?, live_started = ?, live_info = ?, live_error = '', live_at = CASE WHEN ? THEN ? ELSE live_at END,
         file_name = CASE WHEN file_name = '' THEN ? ELSE file_name END WHERE id = 1`,
      digest,
      x.started,
      JSON.stringify(info),
      any || first ? 1 : 0,
      nowIso(),
      (x.name ?? '').slice(0, 200),
    );
    if (any) tell(done, cadets.size);
    changed('cadets');
  });
  console.log(`[grade sheet live] ${rows.length} cadets, ${done.set} set, ${done.erased} erased, ${done.marks} marked, ${info.unread.length} unread, ${missing.length} missing`);
}

/** a grade of the file or of the course's grades - set, or (null) erased */
function setValue(actor: UserRow | null, cadetId: number, target: GradeTarget, value: number | string | null): boolean {
  if (target.startsWith('item:')) {
    const id = Number(target.slice(5));
    return setGrade(actor, cadetId, id, gradeValue(cadetId, id), value as number | null);
  }
  const field = target as keyof EvaluationExams;
  const test = testOf(field);
  // a grade of a test the course has not added yet: the test comes with it
  if (value !== null && !EXAM_TESTS[test].always) db().run('INSERT INTO evaluation_tests(test, added_by, added_at) VALUES (?, ?, ?) ON CONFLICT(test) DO NOTHING', test, actor?.id ?? null, nowIso());
  return setExamValue(actor, cadetId, field, value);
}

/** in the course's activity: one line for an hour of grades typed into the sheet, not one for each reading */
function tell(done: { set: number; erased: number; marks: number }, cadets: number): void {
  const last = db().get<{ id: number; data: string | null }>("SELECT id, data FROM activity WHERE action = 'grades_live' AND created_at > ? ORDER BY id DESC LIMIT 1", new Date(Date.parse(nowIso()) - 3_600_000).toISOString());
  const sum = { ...done, cadets };
  if (last?.data) {
    const was = JSON.parse(last.data) as typeof sum;
    sum.set += was.set;
    sum.erased += was.erased;
    sum.marks += was.marks;
    sum.cadets = Math.max(sum.cadets, was.cadets);
    db().run('DELETE FROM activity WHERE id = ?', last.id);
  }
  const parts = [sum.set && `${sum.set} ציונים עודכנו`, sum.erased && `${sum.erased} נמחקו`, sum.marks && `${sum.marks} שיחות סומנו במעקב על צוערים`].filter(Boolean);
  logActivity({ action: 'grades_live', text: `מגליון הציונים: ${parts.join(', ')}`, data: sum });
}

// ---------------- the commander's ----------------

/** the grades that are not the same here and in the sheet as last read */
function differing(): { cadetId: number; name: string; target: GradeTarget; here: number | string | null; sheet: string }[] {
  return db()
    .all<{ cadet_id: number; target: string; value: string; name: string }>(
      "SELECT s.cadet_id, s.target, s.value, c.first_name || ' ' || c.last_name AS name FROM grade_sheet_cells s JOIN cadets c ON c.id = s.cadet_id WHERE s.target NOT LIKE 'check:%' ORDER BY c.last_name, c.first_name",
    )
    .map((s) => ({ cadetId: s.cadet_id, name: s.name.trim(), target: s.target as GradeTarget, here: current(s.cadet_id, s.target as GradeTarget), sheet: s.value }))
    .filter((s) => !same(s.here, s.sheet));
}

/** the grades that differ, taken from the sheet */
export function takeFromGradeSheet(actor: UserRow): number {
  const cadets = new Set<number>();
  let n = 0;
  db().tx(() => {
    for (const d of differing()) {
      if (!setValue(actor, d.cadetId, d.target, (EXAM_TEXT_FIELDS as string[]).includes(d.target) ? d.sheet : Number(d.sheet))) continue;
      n++;
      cadets.add(d.cadetId);
    }
    for (const id of cadets) touched(actor, id);
    if (n) logActivity({ userId: actor.id, action: 'grades_import', text: `${actor.display_name}: ${n} ציונים עודכנו לפי גליון הציונים` });
  });
  if (n) changed('cadets');
  return n;
}

/** reading live, on or off - what was read stays */
export function setGradeSheetLive(on: boolean): void {
  db().run('UPDATE grade_sheet SET live = ? WHERE id = 1', on ? 1 : 0);
  looked = 0;
  changed('cadets');
}

export function gradeLiveStatus(actor: UserRow): GradeLiveStatus {
  const mine = here();
  const r = mine ? row() : undefined;
  const canManage = mine && actor.role === 'commander';
  const on = !!r?.live && !!r.file_id;
  let info: Info = { missing: [], unread: [] };
  try {
    if (canManage && r?.live_info) info = JSON.parse(r.live_info) as Info;
  } catch {
    /* nothing read yet */
  }
  return {
    on,
    fileName: r?.file_name ?? '',
    updatedAt: r?.live_at ?? null,
    checkedAt: on ? checkedAt : null,
    error: on ? (r?.live_error ?? '') : '',
    canManage,
    url: canManage ? (r?.url ?? '') : '',
    ...info,
    differs: canManage && on ? differing().slice(0, 200).map((d) => ({ cadetId: d.cadetId, name: d.name, column: labelOf(d.target), here: d.here === null ? null : String(d.here), sheet: d.sheet })) : [],
  };
}

/** the tests start from a clean slate */
export function resetGradeLive(): void {
  running = null;
  ready = null;
  looked = 0;
  checkedAt = null;
  failures = 0;
}
