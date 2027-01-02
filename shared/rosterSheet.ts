// The branch's שבצ״ק table in Google (טבלת השבצ״ק): what the app writes there for a cadet, and what it makes of what
// stands there. Written by server/src/rosterSheet.ts.

import { absenceWhat, type CadetAbsence } from './absences';
import { addDays, shortDate, weekdayOf } from './dates';
import { searchKey } from './search';

export interface RosterDiffer {
  cadetId: number;
  name: string;
  text: string;
  /** the day the table was of */
  on: string;
}

/** the commander's view of it */
export interface RosterSheetStatus {
  url: string;
  fileName: string;
  /** the day the table is of, by its title ("שבת 2.1") - '' when it names none: always today */
  day: string;
  /** its day is over: it stays as it was */
  over: boolean;
  /** the Google account that writes into it */
  connected: boolean;
  email: string;
  /** whether the server can connect one */
  available: boolean;
  /** when a status in it last changed from here, and when it was last looked at */
  updatedAt: string | null;
  checkedAt: string | null;
  error: string;
  /** what a person wrote there for a cadet who is not away here, and the app wrote over */
  differs: RosterDiffer[];
  /** cadets with no row in it, and rows of no cadet here (the staff's aside) */
  noRow: string[];
  unknown: string[];
}

type Absence = Pick<CadetAbsence, 'kind' | 'note' | 'startDate' | 'endDate'>;

/** the status of a cadet absent on the day: "הצ״ח, עד 8.1" - null when they are not */
export function rosterText(absences: Absence[], day: string): string | null {
  const now = absences.filter((a) => a.startDate <= day && a.endDate >= day);
  if (!now.length) return null;
  const what = [...new Set(now.map((a) => (a.kind === 'other' && a.note ? a.note : absenceWhat(a))).filter(Boolean))].join(' + ') || 'חיסור';
  return `${what}, עד ${shortDate(now.map((a) => a.endDate).sort().at(-1)!)}`;
}

/** a day there is: not 31.2 */
const isDay = (k: string) => addDays(k, 0) === k;

/** the day a title names - "שבת 2.1", "9/1/27" - the last of them, in the year nearest to today ('': none) */
export function dayInTitle(title: string, today: string): string {
  const days = [...title.matchAll(/(?<![\d./])(\d{1,2})[./](\d{1,2})(?:[./](\d{4}|\d{2}))?(?!\d)/g)].flatMap(([, d, m, y]) => {
    const on = (year: number) => `${year}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    if (y) return [on(Number(y.length === 2 ? `20${y}` : y))].filter(isDay);
    const now = Number(today.slice(0, 4));
    const far = (k: string) => Math.abs(Date.parse(k) - Date.parse(today));
    return [now - 1, now, now + 1].map(on).filter(isDay).sort((a, b) => far(a) - far(b)).slice(0, 1);
  });
  return days.at(-1) ?? '';
}

/** here, or at home with everyone: "בבית", "נוכחת", "נוכח בבה״ד 15" */
export const isHere = (text: string): boolean => /^(בבית|נוכח(ת|ים)?)(?![א-ת])/.test(text.trim());

/** "הצ״ח, עד 8.1" of a day that has passed */
export function isOver(text: string, day: string): boolean {
  const until = /עד\s+(\d{1,2}[./]\d{1,2}(?:[./]\d{2,4})?)\s*$/.exec(text.trim());
  const last = until && dayInTitle(until[1], day);
  return !!last && last < day;
}

/** two statuses that say the same */
export const sameText = (a: string, b: string): boolean => searchKey(a) === searchKey(b);

/** the Friday of the weekend the day is in - null on any other day */
export function weekendOf(day: string): string | null {
  const dow = weekdayOf(day);
  return dow === 5 ? day : dow === 6 ? addDays(day, -1) : null;
}
