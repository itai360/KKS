// Where each cadet is today (the cadets' card on the overview, "פלט"): absent and why, in an experience and in which
// role, or with the team. Read by server/src/cadetPlaces.ts; here - how it is told in a message and in a sheet.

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
}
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
