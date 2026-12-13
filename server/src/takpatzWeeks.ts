// The takpatz's weeks are the course's own, as the weeks screen lists them: in their dates' order, with the
// screen's names ("שבוע 38 - שטח" is the plan's "שטח"). The plan's first column is the threshold week (סף), and
// the last takes the course's remaining weeks ("8-9 מסכמים"). A command experience ("ממ"ש שטח") is in the week
// its name says - so when the weeks screen changes, the experience and those planned in it move along.

import { TAKPATZ_WEEKS, weekOfSlot, weekTitleOf } from '../../shared/takpatz';
import { weekWithinCourse } from '../../shared/sort';
import type { Db } from './db';

export interface PlanWeek {
  n: number;
  title: string;
  label: string;
  startDate: string | null;
  endDate: string | null;
}

function setting(d: Db, key: string): string | null {
  try {
    const v = JSON.parse(d.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key)?.value ?? 'null');
    return typeof v === 'string' ? v : null;
  } catch {
    return null;
  }
}

/** the plan's weeks, from the course's weeks in their order */
export function planWeeksOf(d: Db): PlanWeek[] {
  const course = { startDate: setting(d, 'startDate'), endDate: setting(d, 'endDate') };
  const rows = d
    .all<{ name: string; start_date: string; end_date: string }>('SELECT name, start_date, end_date FROM weeks ORDER BY start_date, id')
    .filter((w) => weekWithinCourse({ startDate: w.start_date, endDate: w.end_date }, course))
    .map((w) => ({ title: weekTitleOf(w.name), startDate: w.start_date, endDate: w.end_date }));
  // where the plan starts in the course: the first week whose name is one of the plan's (סף, היסוד, ...)
  let base = 0;
  for (let i = 0; i < rows.length; i++) {
    const n = rows[i].title ? weekOfSlot('command_team', rows[i].title) : null;
    if (n !== null) {
      base = i - n;
      break;
    }
  }
  const last = TAKPATZ_WEEKS.length - 1;
  return TAKPATZ_WEEKS.map((w, k) => {
    const own = rows[base + k];
    const end = k === last ? (rows.at(-1) ?? own) : own;
    return {
      n: w.n,
      title: own?.title || w.title,
      label: w.label ?? String(w.n),
      startDate: own?.startDate ?? null,
      endDate: base + k < rows.length ? (end?.endDate ?? null) : null,
    };
  });
}

/** the command experiences to the weeks their names say (those the commander set by hand stay), and the
 * cadets planned in them along */
export function syncSlotWeeks(d: Db): void {
  if (!d.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'takpatz_catalog'")) return;
  const weeks = planWeeksOf(d);
  // a few weeks' experience (week_to, since V98) moves with all of them
  const hasTo = d.all<{ name: string }>('PRAGMA table_info(takpatz_catalog)').some((c) => c.name === 'week_to');
  const rows = d.all<{ id: number; kind: 'command_team'; name: string; week: number | null; week_to: number | null }>(
    `SELECT id, kind, name, week, ${hasTo ? 'week_to' : 'NULL AS week_to'} FROM takpatz_catalog WHERE kind = 'command_team' AND week_set = 0`,
  );
  const last = TAKPATZ_WEEKS[TAKPATZ_WEEKS.length - 1].n;
  for (const r of rows) {
    const to = weekOfSlot(r.kind, r.name, weeks);
    if (to === null || to === r.week) continue;
    const oldTo = r.week === null ? null : (r.week_to ?? r.week);
    const newTo = r.week === null || r.week_to === null ? null : Math.min(last, r.week_to + to - r.week);
    if (hasTo) d.run('UPDATE takpatz_catalog SET week = ?, week_to = ? WHERE id = ?', to, newTo !== null && newTo > to ? newTo : null, r.id);
    else d.run('UPDATE takpatz_catalog SET week = ? WHERE id = ?', to, r.id);
    if (r.week === null) continue;
    const end = newTo !== null && newTo > to ? newTo : to;
    d.run(
      'UPDATE takpatz_tracking SET week = ? WHERE week = ? AND placement_id IN (SELECT id FROM takpatz_placements WHERE catalog_id = ? AND week_from = ? AND week_to = ?)',
      to, r.week, r.id, r.week, oldTo,
    );
    d.run('UPDATE takpatz_placements SET week_from = ?, week_to = ?, span = ? WHERE catalog_id = ? AND week_from = ? AND week_to = ?', to, end, end - to + 1, r.id, r.week, oldTo);
  }
}
