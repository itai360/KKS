// The takpatz's weeks are the course's own, as the weeks screen lists them: in their dates' order, with the
// screen's names ("שבוע 38 - שטח" is the plan's "שטח"). The plan's first column is the threshold week (סף), and
// the last takes the course's remaining weeks ("8-9 מסכמים"). A command experience ("ממ"ש שטח") is in the week
// its name says - so when the weeks screen changes, the experience and those planned in it move along.

import { HALF_WEEKS, TAKPATZ_WEEKS, weekOfSlot, weekTitleOf } from '../../shared/takpatz';
import { weekWithinCourse } from '../../shared/sort';
import { broadName } from '../../shared/experiences';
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

/**
 * A final placement of the main plan is an experience of the cadet in the experiences screen (its list and its
 * tracking table): made when it becomes final, following its name and weeks when they change, and gone when it is
 * final no more - unless its feedback was given (or it was marked), then it stays, no longer tied to the plan. An
 * experience already there by the same name is tied to it instead of another made. Its feedback task is opened by
 * the experiences' own automation, a week before it ends. Returns whether anything changed.
 */
export function syncPlacementExperiences(d: Db): boolean {
  const has = (table: string, col: string) => d.all<{ name: string }>(`PRAGMA table_info(${table})`).some((c) => c.name === col);
  if (!has('experiences', 'placement_id') || !has('takpatz_placements', 'status')) return false;
  const weeks = new Map(planWeeksOf(d).map((w) => [w.n, w]));
  const finals = d.all<{ id: number; cadet_id: number; category: string; label: string; week_from: number; week_to: number; by: number | null }>(
    `SELECT p.id, p.cadet_id, p.category, p.label, p.week_from, p.week_to, coalesce(p.updated_by, p.created_by) AS by
     FROM takpatz_placements p JOIN cadets c ON c.id = p.cadet_id
     WHERE p.board = 'main' AND p.status = 'final' AND p.week_from IS NOT NULL AND c.status = 'active'`,
  );
  const fallbackBy = d.get<{ id: number }>("SELECT id FROM users WHERE role = 'commander' AND active = 1 ORDER BY id LIMIT 1")?.id ?? null;
  const weekId = (date: string) => d.get<{ id: number }>('SELECT id FROM weeks WHERE start_date <= ? AND end_date >= ? ORDER BY start_date LIMIT 1', date, date)?.id ?? null;
  const kept = new Set<number>();
  let changed = false;
  for (const p of finals) {
    const start = weeks.get(p.week_from)?.startDate;
    // a broad one to the plan's last week, in a course whose weeks are not all on the weeks screen: to its last day
    const end = weeks.get(p.week_to)?.endDate ?? (p.category.startsWith('broad') && p.week_to === HALF_WEEKS[2][1] ? setting(d, 'endDate') : null);
    if (!start || !end || end < start) continue;
    // a broad one (רוחב פלוגתי / צוותי) is a broad experience - over the half its weeks are in, or the whole course -
    // by the list's name ("סמפ א" is ס' מ"פ)
    const kind = p.category.startsWith('broad') ? 'broad' : 'role';
    const role = (kind === 'broad' ? broadName(p.label) : p.label.trim()).slice(0, 80);
    const span = kind === 'role' ? null : p.week_to <= HALF_WEEKS[1][1] ? 'first_half' : p.week_from >= HALF_WEEKS[2][0] ? 'second_half' : 'full';
    const sig = `${kind}:${span ?? ''}|${p.week_from}-${p.week_to}|${role}`;
    let x = d.get<{ id: number; placement_sig: string | null }>('SELECT id, placement_sig FROM experiences WHERE placement_id = ?', p.id);
    if (!x) {
      // one written by hand before, by its name: tied to it as it is
      const same = d.get<{ id: number }>('SELECT id FROM experiences WHERE cadet_id = ? AND placement_id IS NULL AND kind = ? AND trim(role) = ? ORDER BY id LIMIT 1', p.cadet_id, kind, role);
      if (same) {
        d.run('UPDATE experiences SET placement_id = ?, placement_sig = ? WHERE id = ?', p.id, sig, same.id);
        x = { id: same.id, placement_sig: sig };
        changed = true;
      }
    }
    if (!x) {
      const by = d.get<{ id: number }>('SELECT id FROM users WHERE id = ?', p.by ?? -1)?.id ?? fallbackBy;
      if (by === null) continue;
      const id = d.run(
        `INSERT INTO experiences(cadet_id, kind, span, role, week_id, start_date, end_date, goals, created_by, created_at, placement_id, placement_sig)
         VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?)`,
        p.cadet_id,
        kind,
        span,
        role,
        weekId(start),
        start,
        end,
        by,
        new Date().toISOString(),
        p.id,
        sig,
      ).id;
      kept.add(id);
      changed = true;
      continue;
    }
    kept.add(x.id);
    // the plan's name or weeks changed: the experience follows (as written by hand meanwhile, otherwise)
    if (x.placement_sig !== sig) {
      d.run('UPDATE experiences SET kind = ?, span = ?, role = ?, start_date = ?, end_date = ?, week_id = ?, placement_sig = ? WHERE id = ?', kind, span, role, start, end, weekId(start), sig, x.id);
      changed = true;
    }
  }
  for (const x of d.all<{ id: number; status: string; evaluated_at: string | null; marked_at: string | null }>('SELECT id, status, evaluated_at, marked_at FROM experiences WHERE placement_id IS NOT NULL')) {
    if (kept.has(x.id)) continue;
    if (x.status === 'done' || x.evaluated_at || x.marked_at) {
      d.run('UPDATE experiences SET placement_id = NULL, placement_sig = NULL WHERE id = ?', x.id);
    } else {
      d.run("UPDATE tasks SET status = 'cancelled', cancel_reason = 'ההתנסות הוצאה מהתקפ\"צ' WHERE experience_id = ? AND status NOT IN ('done', 'cancelled')", x.id);
      d.run('DELETE FROM experiences WHERE id = ?', x.id);
    }
    changed = true;
  }
  return changed;
}
