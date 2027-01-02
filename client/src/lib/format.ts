import {
  addDays,
  DEFAULT_TZ,
  formatAgo,
  formatDateTime,
  formatDeadline,
  formatTimeLeft,
  isDateKey,
  isTimeString,
  localDateKey,
  localTime,
  longDate,
  shortDate,
  zonedIso,
} from '@shared/dates';

/** between two facts on one line: a space, where a dot would be one more thing to read */
export const GAP = '\u2003';

let tz = DEFAULT_TZ;
export function setTimezone(t: string): void {
  tz = t || DEFAULT_TZ;
}
export const getTz = () => tz;

export const todayKey = () => localDateKey(new Date(), tz);
export const fmtDeadline = (iso: string) => formatDeadline(iso, new Date(), tz);
export const fmtDateTime = (iso: string) => formatDateTime(iso, tz);
export const fmtAgo = (iso: string) => formatAgo(iso, new Date());
export const fmtTimeLeft = (iso: string) => formatTimeLeft(iso, new Date());
export const fmtTime = (iso: string) => localTime(iso, tz);
export const fmtDate = (iso: string) => shortDate(localDateKey(iso, tz));
export const fmtLongDate = (key: string) => longDate(key);
export const dateKeyOf = (iso: string) => localDateKey(iso, tz);
export function isoAt(dateKey: string, time: string): string {
  if (!isDateKey(dateKey) || !isTimeString(time)) throw new Error('יש לבחור תאריך ושעה תקינים');
  return zonedIso(dateKey, time, tz);
}
export const tomorrowKey = () => addDays(todayKey(), 1);

export function fileSize(n: number | null): string {
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
