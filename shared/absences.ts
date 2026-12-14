// A cadet's absences (חיסורים): from the "+" - the cadet, from which day to which day and why - and kept in the
// cadet's evaluation file. What counts is the days missed: each day once, however the absences overlap.

import { addDays } from './dates';

export const ABSENCE_NOTE_MAX = 300;

export interface CadetAbsence {
  id: number;
  cadetId: number;
  startDate: string;
  endDate: string;
  /** the days in it, both ends included */
  days: number;
  note: string;
  authorName: string;
  createdAt: string;
  canDelete: boolean;
}

/** how many absences and how many days so far */
export interface AbsenceTotals {
  count: number;
  days: number;
}

/** what the "+" form gets for a cadet: the totals, and the days of each - to tell the total with a new one */
export interface AbsenceSummary extends AbsenceTotals {
  ranges: { startDate: string; endDate: string }[];
}

/** the days from one date to another, both included (0 when the end comes first) */
export function absenceDays(start: string, end: string): number {
  if (end < start) return 0;
  let n = 0;
  for (let d = start; d <= end && n < 400; d = addDays(d, 1)) n++;
  return n;
}

/** the days missed in all of them - a day in two absences counted once */
export function absenceTotals(list: Pick<CadetAbsence, 'startDate' | 'endDate'>[]): AbsenceTotals {
  const days = new Set<string>();
  for (const a of list) for (let d = a.startDate, n = 0; d <= a.endDate && n < 400; d = addDays(d, 1), n++) days.add(d);
  return { count: list.length, days: days.size };
}

export const daysWord = (n: number) => (n === 1 ? 'יום אחד' : `${n} ימים`);
export const absencesWord = (n: number) => (n === 1 ? 'חיסור אחד' : `${n} חיסורים`);
