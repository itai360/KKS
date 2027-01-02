// Where each active cadet is today (shared/cadetPlaces.ts), by team. An absence comes before an experience, and a role
// of a few days before a broad one held alongside the course. By the days alone: an experience already given its
// feedback is still where the cadet is until its last day. Absences and experiences are seen by the whole staff.

import type { CadetPlace, CadetPlaces, TeamPlaces } from '../../shared/cadetPlaces';
import { absenceWhat } from '../../shared/absences';
import { localDateKey } from '../../shared/dates';
import type { ExperienceKind } from '../../shared/experiences';
import type { UserRow } from './auth';
import { absencesBetween } from './cadetAbsences';
import { clock, tz } from './core';
import { db } from './db';

/** several at once (two roles on the same day): all of them, until the last of them ends */
const joined = (list: { what: string; until: string }[]) => ({
  what: [...new Set(list.map((x) => x.what).filter(Boolean))].join(' + '),
  until: list.map((x) => x.until).sort().at(-1)!,
});

export function cadetPlaces(actor: UserRow): CadetPlaces {
  const day = localDateKey(clock.now(), tz());
  const by = <T>(list: T[], id: (x: T) => number) => {
    const m = new Map<number, T[]>();
    for (const x of list) m.set(id(x), [...(m.get(id(x)) ?? []), x]);
    return m;
  };
  const away = by(absencesBetween(actor, day, day), (a) => a.cadetId);
  const inRole = by(
    db().all<{ cadet_id: number; kind: ExperienceKind; role: string; end_date: string }>(
      'SELECT cadet_id, kind, role, end_date FROM experiences WHERE start_date <= ? AND end_date >= ? ORDER BY start_date, id',
      day,
      day,
    ),
    (x) => x.cadet_id,
  );
  const of = (id: number): Omit<CadetPlace, 'cadetId' | 'name'> => {
    const gone = away.get(id);
    if (gone)
      return {
        place: 'away',
        ...joined(gone.map((a) => ({ what: absenceWhat(a), until: a.endDate }))),
        absences: gone.map(({ kind, note, startDate, endDate, days }) => ({ kind, note, startDate, endDate, days })),
      };
    for (const kind of ['role', 'broad'] as const) {
      const roles = inRole.get(id)?.filter((x) => x.kind === kind);
      if (roles?.length) return { place: kind, ...joined(roles.map((x) => ({ what: x.role, until: x.end_date }))), absences: [] };
    }
    return { place: 'team', what: '', until: null, absences: [] };
  };
  const teams = new Map<number | null, TeamPlaces>();
  for (const c of db().all<{ id: number; name: string; team_id: number | null; team_name: string | null; commander_name: string | null }>(
    `SELECT c.id, trim(c.first_name || ' ' || c.last_name) AS name, c.team_id, t.name AS team_name, u.display_name AS commander_name
     FROM cadets c LEFT JOIN teams t ON t.id = c.team_id LEFT JOIN users u ON u.id = t.commander_id
     WHERE c.status = 'active' ORDER BY t.id IS NULL, t.sort, t.name, c.last_name, c.first_name`,
  )) {
    const team = teams.get(c.team_id) ?? { id: c.team_id, name: c.team_name ?? 'ללא צוות', commanderName: c.commander_name, cadets: [] };
    team.cadets.push({ cadetId: c.id, name: c.name, ...of(c.id) });
    teams.set(c.team_id, team);
  }
  return { day, teams: [...teams.values()] };
}
