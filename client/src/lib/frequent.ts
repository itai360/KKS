// The screens a person opens most, so the menu offers them first. Each screen entered counts, and a count
// fades by half every ten days - what is used now outranks what was used a lot a month ago. Kept on this
// device, for this person; it is a convenience, so storage that is missing or blocked just means no
// ranking yet.

const HALF_LIFE = 10 * 86_400_000;

type Scores = Record<string, { s: number; t: number }>;

const keyOf = (userId: number) => `kks.screens.${userId}`;

function read(userId: number): Scores {
  try {
    const v = JSON.parse(localStorage.getItem(keyOf(userId)) ?? '{}') as unknown;
    return v && typeof v === 'object' ? (v as Scores) : {};
  } catch {
    return {};
  }
}

const faded = (e: { s: number; t: number }, now: number) => e.s * 0.5 ** (Math.max(0, now - e.t) / HALF_LIFE);

/** a screen entered (its menu address) */
export function noteScreen(userId: number, to: string, now = Date.now()): void {
  const all = read(userId);
  const e = all[to];
  all[to] = { s: (e ? faded(e, now) : 0) + 1, t: now };
  // the few that matter: the rest fall away
  const kept = Object.entries(all)
    .sort((a, b) => faded(b[1], now) - faded(a[1], now))
    .slice(0, 30);
  try {
    localStorage.setItem(keyOf(userId), JSON.stringify(Object.fromEntries(kept)));
  } catch {
    /* not kept */
  }
}

/** the screens used most, of these, most first - then the fallbacks, until there are n */
export function frequentScreens(userId: number, candidates: string[], fallback: string[], n = 3, now = Date.now()): string[] {
  const all = read(userId);
  const ranked = candidates
    .filter((to) => all[to] && faded(all[to], now) > 0.05)
    .sort((a, b) => faded(all[b], now) - faded(all[a], now));
  const out = [...new Set([...ranked, ...fallback.filter((to) => candidates.includes(to))])];
  return out.slice(0, n);
}

/** the menu address a page belongs to: the longest one it is under */
export function screenOf(path: string, screens: { to: string; end?: boolean }[]): string | null {
  let best: string | null = null;
  for (const s of screens) {
    const under = s.end ? path === s.to : path === s.to || path.startsWith(`${s.to}/`);
    if (under && (!best || s.to.length > best.length)) best = s.to;
  }
  return best;
}

// ---------------- the side menu's shortcuts ----------------
// Four screens at the top of the side menu (components/RailShortcuts.tsx): the ones used most, and the person's
// own say - a screen pinned stays, one removed is not offered again. They keep their places: a screen used a
// little more for a day does not push another out, and one that does come in takes the place of the one that
// left, so a hand that knows where a screen is finds it there again.

export interface ShortcutPrefs {
  /** always shown, in this order of pinning */
  pins: string[];
  /** never offered */
  hidden: string[];
  /** what was on show, place by place */
  slots: string[];
}

const prefKey = (userId: number) => `kks.shortcuts.${userId}`;
const CHANGED = 'kks-shortcuts';
const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export function shortcutPrefs(userId: number): ShortcutPrefs {
  try {
    const v = JSON.parse(localStorage.getItem(prefKey(userId)) ?? '{}') as Record<string, unknown>;
    return { pins: list(v?.pins), hidden: list(v?.hidden), slots: list(v?.slots) };
  } catch {
    return { pins: [], hidden: [], slots: [] };
  }
}

export function setShortcutPrefs(userId: number, patch: Partial<ShortcutPrefs>): void {
  const next = { ...shortcutPrefs(userId), ...patch };
  try {
    localStorage.setItem(prefKey(userId), JSON.stringify(next));
  } catch {
    /* not kept */
  }
  if (typeof window !== 'undefined' && !('slots' in patch && Object.keys(patch).length === 1)) window.dispatchEvent(new Event(CHANGED));
}

/** the person pinned, removed or reset one: the menu shows it at once */
export function onShortcutsChange(fn: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(CHANGED, fn);
  return () => window.removeEventListener(CHANGED, fn);
}

/** a screen coming in takes the place of one on show only when clearly ahead of it: by a third, and a visit more */
const clearlyAhead = (incoming: number, shown: number) => incoming >= shown * 1.3 + 0.3;

/**
 * The n shortcuts: the pinned first, then the screens used most, then the fallbacks until there are n - of
 * the candidates, none removed. Those already on show (prefs.slots) keep their places unless clearly passed.
 */
export function pickShortcuts(userId: number, candidates: string[], fallback: string[], n = 4, now = Date.now(), prefs: ShortcutPrefs = shortcutPrefs(userId)): string[] {
  const all = read(userId);
  const score = (to: string) => (all[to] ? faded(all[to], now) : 0);
  const open = candidates.filter((to) => !prefs.hidden.includes(to));
  const pins = prefs.pins.filter((to) => open.includes(to)).slice(0, n);
  const ranked = open.filter((to) => !pins.includes(to) && score(to) > 0.05).sort((a, b) => score(b) - score(a));
  const wanted = [...new Set([...pins, ...ranked, ...fallback.filter((to) => open.includes(to))])].slice(0, n);

  // the ones on show stay, unless what would take their place is clearly ahead
  const shown = prefs.slots.filter((to) => open.includes(to));
  const chosen = new Set(wanted);
  const incoming = wanted.filter((to) => !shown.includes(to) && !pins.includes(to)).sort((a, b) => score(a) - score(b));
  const outgoing = shown.filter((to) => !chosen.has(to)).sort((a, b) => score(b) - score(a));
  for (let i = 0; i < Math.min(incoming.length, outgoing.length); i++) {
    if (clearlyAhead(score(incoming[i]), score(outgoing[i]))) continue;
    chosen.delete(incoming[i]);
    chosen.add(outgoing[i]);
  }

  // each in its place: one that came in, in the place of the one that left (or was taken off)
  const places = prefs.slots.map((to) => (open.includes(to) && chosen.has(to) ? to : null));
  const rest = [...chosen].filter((to) => !places.includes(to));
  for (let i = 0; i < places.length && rest.length; i++) if (places[i] === null) places[i] = rest.shift()!;
  return [...places.filter((to): to is string => to !== null), ...rest].slice(0, n);
}
