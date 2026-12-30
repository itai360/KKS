// Experiences (התנסויות): a role in an event for a few days, or a broad experience (התנסות רוחב) - a
// staff role a cadet holds alongside the course, for half of it or all of it.

import { addDays, diffDays } from './dates';
import { sortHe } from './sort';

export const EXPERIENCE_KINDS = ['role', 'broad'] as const;
export type ExperienceKind = (typeof EXPERIENCE_KINDS)[number];
export const EXPERIENCE_KIND_LABELS: Record<ExperienceKind, string> = { role: 'התנסות בתפקיד', broad: 'התנסות רוחב' };

/** the broad experiences, in alphabetical order */
export const BROAD_EXPERIENCES: readonly string[] = sortHe(['ס\' מ"פ', 'קה"ד', 'קב"ט', 'קל"ג', 'קחו"ם', 'קא"ח', 'א"ג', 'שטח', 'ניווטים', 'אקדמיה', 'פרט', 'תרגיל סוף']);

/** a broad experience by the list's own name, as the takpatz may write it - without its quotes, with a team's
 * letter or number after it, "רוחב" before it: "סמפ א" is ס' מ"פ, "קבט א" is קב"ט. Not one of the list: as written */
export function broadName(label: string): string {
  const squeeze = (t: string) => t.replace(/["'״׳`.\-]/g, '').replace(/\s+/g, '');
  const words = label.replace(/["'״׳`.]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^רוחב\s*-?\s*/, '');
  const tries = [squeeze(words), squeeze(words.replace(/\s+(?:[א-ת]|\d+)$/, ''))];
  return BROAD_EXPERIENCES.find((n) => tries.includes(squeeze(n))) ?? label.trim();
}

export const EXPERIENCE_SPANS = ['first_half', 'second_half', 'full'] as const;
export type ExperienceSpan = (typeof EXPERIENCE_SPANS)[number];
export const SPAN_LABELS: Record<ExperienceSpan, string> = { first_half: 'חצי ראשון של הקורס', second_half: 'חצי שני של הקורס', full: 'כל הקורס' };
export const SPAN_SHORT: Record<ExperienceSpan, string> = { first_half: 'חצי קורס ראשון', second_half: 'חצי קורס שני', full: 'קורס שלם' };

/** the experience in words: its role, or "רוחב - <type> (<part of the course>)" */
export const experienceName = (kind: ExperienceKind, role: string, span: ExperienceSpan | null) => (kind === 'broad' ? `רוחב - ${role}${span ? ` (${SPAN_SHORT[span]})` : ''}` : role);

/** a week's name or topic says this word: "שבוע 41 - פרט" (not "פרטי") */
const says = (w: { name: string; topic?: string }, word: string) =>
  `${w.name} ${w.topic ?? ''}`.replace(/["'״׳.]/g, '').split(/[^\p{L}\p{N}]+/u).includes(word);

/** where the course's second half starts: the first half ends with the week of פרט, the second starts with the
 * week of מנהיגות - by the weeks screen; without them, the course's middle day */
export function halfBoundary(
  courseStart: string,
  courseEnd: string,
  weeks: readonly { name: string; topic?: string; startDate: string; endDate: string }[] = [],
): { firstEnd: string; secondStart: string } {
  const inCourse = [...weeks].filter((w) => w.endDate >= courseStart && w.startDate <= courseEnd).sort((a, b) => a.startDate.localeCompare(b.startDate));
  const prat = inCourse.findIndex((w) => says(w, 'פרט'));
  if (prat >= 0) {
    const firstEnd = inCourse[prat].endDate;
    return { firstEnd, secondStart: inCourse[prat + 1]?.startDate ?? addDays(firstEnd, 1) };
  }
  const lead = inCourse.find((w) => says(w, 'מנהיגות'));
  if (lead) return { firstEnd: addDays(lead.startDate, -1), secondStart: lead.startDate };
  const half = Math.floor(diffDays(courseEnd, courseStart) / 2);
  return { firstEnd: addDays(courseStart, half), secondStart: addDays(courseStart, half + 1) };
}

/** the days a broad experience covers, from the course's first and last day and its weeks */
export function spanDates(
  span: ExperienceSpan,
  courseStart: string,
  courseEnd: string,
  weeks: readonly { name: string; topic?: string; startDate: string; endDate: string }[] = [],
): { startDate: string; endDate: string } {
  if (span === 'full') return { startDate: courseStart, endDate: courseEnd };
  const b = halfBoundary(courseStart, courseEnd, weeks);
  return span === 'first_half' ? { startDate: courseStart, endDate: b.firstEnd } : { startDate: b.secondStart, endDate: courseEnd };
}
