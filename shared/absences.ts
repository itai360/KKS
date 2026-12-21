// A cadet's absences (חיסורים): from the "+" - the cadet, from which day to which day and of which kind (ב׳, ג׳,
// הצ״ח, or אחר with its details) - kept in the cadet's file and evaluation file, and in every weekly as the
// cadets' status. What counts is the days missed: each day once, however the absences overlap.

import { addDays } from './dates';

export const ABSENCE_NOTE_MAX = 300;

/** the kinds of absence - the course commander's words; "אחר" takes its details in the note */
export const ABSENCE_KINDS = ['b', 'g', 'hatzach', 'other'] as const;
export type AbsenceKind = (typeof ABSENCE_KINDS)[number];
export const ABSENCE_KIND_LABELS: Record<AbsenceKind, string> = { b: 'ב׳', g: 'ג׳', hatzach: 'הצ״ח', other: 'אחר' };

export interface CadetAbsence {
  id: number;
  cadetId: number;
  startDate: string;
  endDate: string;
  /** the days in it, both ends included */
  days: number;
  /** of which kind - none on an absence written before there were kinds */
  kind: AbsenceKind | null;
  /** the details: of "אחר", or the reason written on an absence from before there were kinds */
  note: string;
  authorName: string;
  createdAt: string;
  canDelete: boolean;
}

/** an absence in the weekly's cadets' status: with the cadet's name and team */
export interface CadetAbsenceListed extends CadetAbsence {
  cadetName: string;
  teamName: string | null;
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

/** what the absence was: its kind and details - "ג׳", "אחר - אירוע משפחתי", or an older one's reason alone */
export function absenceWhat(a: Pick<CadetAbsence, 'kind' | 'note'>): string {
  const kind = a.kind ? ABSENCE_KIND_LABELS[a.kind] : '';
  return [kind, a.note].filter(Boolean).join(' - ');
}
