// One way to search, everywhere: Hebrew is typed in many forms, and a search
// should find "מפק״צ" whether it was typed מפק"צ, מפק״צ or מפקצ.

const FINALS: Record<string, string> = { ך: 'כ', ם: 'מ', ן: 'נ', ף: 'פ', ץ: 'צ' };

/** Text as a search compares it: no quote marks or niqqud, final letters folded, hyphens as spaces, any case. */
export function searchKey(s: string | null | undefined): string {
  if (!s) return '';
  return s
    .normalize('NFKD')
    .replace(/[֑-ׇ]/g, '') // niqqud and cantillation marks
    .replace(/["'`״׳“”„‘’]/g, '')
    .replace(/[ךםןףץ]/g, (c) => FINALS[c])
    .replace(/[-–—_/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** The course's own shorthand: physical training (אימון גופני) is written and said א"ג. */
export const PT = 'א"ג';
const PT_LONG = /אימון\s+גופני/g;

/** a text in the course's words: the long form as its shorthand ("אימון גופני" -> א"ג) */
export function shorthand<T extends string | null | undefined>(s: T): T {
  return (typeof s === 'string' ? s.replace(PT_LONG, PT) : s) as T;
}

/** a name as names are compared: the long form and its shorthand are one name (a previous cycle's track, a calendar's event) */
export const nameKey = (s: string | null | undefined): string => searchKey(shorthand(s));

/**
 * Does the item match what was typed? Every word must appear, in any of the
 * fields - so "מפק"צ 2 מטווח" finds the range task that מפק"צ 2 owns. "אימון גופני" finds what says א"ג.
 */
export function matchesSearch(query: string | null | undefined, ...fields: (string | null | undefined)[]): boolean {
  const words = nameKey(query).split(' ').filter(Boolean);
  if (!words.length) return true;
  const hay = fields.map(nameKey).join(' \u0000 ');
  return words.every((w) => hay.includes(w));
}

/**
 * Does a title say this word (a track's name or one of its words)? Both as names are compared. A short one (א"ג,
 * דת, כש"ג) as a word of its own - with a letter before it (בשטח), not inside another word (מאגר, מולדת, רכבת);
 * a longer one anywhere.
 */
export function titleSays(word: string): (title: string) => boolean {
  const key = nameKey(word);
  if (!key) return () => false;
  if (key.replace(/ /g, '').length > 3) return (title) => nameKey(title).includes(key);
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:^| )[בהוכלמש]{0,2}${escaped}(?= |$)`);
  return (title) => re.test(nameKey(title));
}
