// Where each cadet is today (the cadets' card on the overview, "פלט"): absent and why, in an experience and in which
// role, or with the team. Read by server/src/cadetPlaces.ts; here - how it is told in a message and in a sheet.

import { ABSENCE_KIND_LABELS, ABSENCE_KINDS, daysWord, type AbsenceKind, type CadetAbsence } from './absences';
import { shortDate, weekdayName } from './dates';

/** in the order it is told: who is missing first */
export const PLACES = ['away', 'role', 'broad', 'team'] as const;
export type Place = (typeof PLACES)[number];
export const PLACE_LABELS: Record<Place, string> = { away: 'נעדרים', role: 'בהתנסות', broad: 'בהתנסות רוחב', team: 'עם הצוות' };
/** of one cadet, in the sheet */
export const PLACE_OF_ONE: Record<Place, string> = { ...PLACE_LABELS, away: 'נעדר' };

export interface CadetPlace {
  cadetId: number;
  name: string;
  place: Place;
  /** the kind of absence, or the role */
  what: string;
  /** its last day; none with the team */
  until: string | null;
  /** the absences of the day itself - none when the cadet is here */
  absences: PlaceAbsence[];
}
export type PlaceAbsence = Pick<CadetAbsence, 'kind' | 'note' | 'startDate' | 'endDate' | 'days'>;
export interface TeamPlaces {
  /** null: the cadets of no team */
  id: number | null;
  name: string;
  commanderName: string | null;
  cadets: CadetPlace[];
}
export interface CadetPlaces {
  day: string;
  teams: TeamPlaces[];
}

/** "הצ״ח, עד 5.1" - and what ends today: "הצ״ח, עד היום" */
export const placeDetail = (c: CadetPlace, day: string): string => [c.what, c.until && (c.until === day ? 'עד היום' : `עד ${shortDate(c.until)}`)].filter(Boolean).join(', ');

/** "8 נעדרים, 25 בהתנסות, 27 עם הצוות" */
export function placesTotal(cadets: CadetPlace[]): string {
  return PLACES.map((p) => [p, cadets.filter((c) => c.place === p).length] as const)
    .filter(([, n]) => n > 0)
    .map(([p, n]) => `${n} ${n === 1 ? PLACE_OF_ONE[p] : PLACE_LABELS[p]}`)
    .join(', ');
}

/** the message, as WhatsApp shows it (*bold*): the totals, then each team - everyone by name */
export function placesMessage({ day, teams }: CadetPlaces): string {
  const all = teams.flatMap((t) => t.cadets);
  const lines = [`*איפה כל צוער - יום ${weekdayName(day)} ${shortDate(day)}*`, `${all.length} צוערים: ${placesTotal(all)}`];
  for (const t of teams) {
    lines.push('', `*${[t.name, t.commanderName].filter(Boolean).join(' - ')}* (${t.cadets.length})`);
    for (const p of PLACES) {
      const here = t.cadets.filter((c) => c.place === p);
      if (!here.length) continue;
      // with the team there is nothing to add to the names
      if (p === 'team') lines.push(`${PLACE_LABELS[p]}: ${here.map((c) => c.name).join(', ')}`);
      else lines.push(`${PLACE_LABELS[p]}:`, ...here.map((c) => `- ${c.name}${placeDetail(c, day) && ` - ${placeDetail(c, day)}`}`));
    }
  }
  return lines.join('\n');
}

// שבצ״ק: the same day by absences alone - who is absent, of which kind and for how long, and who is present.

/** one absent cadet under a kind of absence */
export interface RosterAbsence {
  cadet: CadetPlace;
  teamName: string;
  absence: PlaceAbsence;
}
export interface Roster {
  /** only the kinds there are today, in the order of the kinds */
  kinds: { kind: AbsenceKind; label: string; list: RosterAbsence[] }[];
  /** by team, as they stand - a team with nobody present is left out */
  present: { id: number | null; name: string; cadets: CadetPlace[] }[];
  total: number;
  absent: number;
}

export function rosterOf({ teams }: CadetPlaces): Roster {
  const all = teams.flatMap((t) => t.cadets.map((cadet) => ({ cadet, teamName: t.name })));
  const rows = all.flatMap((x) => x.cadet.absences.map((absence) => ({ ...x, absence })));
  return {
    // an absence from before there were kinds says what it was in its details, as "אחר" does
    kinds: ABSENCE_KINDS.map((kind) => ({ kind, label: ABSENCE_KIND_LABELS[kind], list: rows.filter((r) => (r.absence.kind ?? 'other') === kind) })).filter((k) => k.list.length),
    present: teams.map((t) => ({ id: t.id, name: t.name, cadets: t.cadets.filter((c) => !c.absences.length) })).filter((t) => t.cadets.length),
    total: all.length,
    absent: all.filter((x) => x.cadet.absences.length).length,
  };
}

/** "אירוע משפחתי, 4 ימים, 1.1-4.1" */
export const absenceDetail = (a: PlaceAbsence): string =>
  [a.note, daysWord(a.days), a.startDate === a.endDate ? shortDate(a.startDate) : `${shortDate(a.startDate)}-${shortDate(a.endDate)}`].filter(Boolean).join(', ');

/** "23 צוערים: 20 נוכחים, 3 בחיסור" */
export const rosterTotal = (r: Roster): string => `${r.total} צוערים: ${r.total - r.absent} נוכחים, ${r.absent} בחיסור`;

/** the message, as WhatsApp shows it: the totals, the absent by kind, and the present by team */
export function rosterMessage(places: CadetPlaces): string {
  const r = rosterOf(places);
  const lines = [`*שבצ״ק - יום ${weekdayName(places.day)} ${shortDate(places.day)}*`, rosterTotal(r)];
  for (const k of r.kinds) lines.push('', `*${k.label}* (${k.list.length})`, ...k.list.map((x) => `- ${x.cadet.name}, ${x.teamName} - ${absenceDetail(x.absence)}`));
  if (r.present.length) lines.push('', `*נוכחים* (${r.total - r.absent})`, ...r.present.map((t) => `${t.name}: ${t.cadets.map((c) => c.name).join(', ')}`));
  return lines.join('\n');
}
