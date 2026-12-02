import { beforeEach, describe, expect, it } from 'vitest';

// the browser's storage, as the ranking sees it
const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
};
const { frequentScreens, noteScreen, pickShortcuts, screenOf, setShortcutPrefs, shortcutPrefs } = await import('../src/lib/frequent');

const DAY = 86_400_000;
const screens = ['/my', '/tasks', '/schedule', '/debriefs', '/cadets', '/weekly'];

describe('the screens a person uses most', () => {
  beforeEach(() => store.clear());

  it('offers the main screens before there is a habit, then the ones used most', () => {
    expect(frequentScreens(7, screens, ['/my', '/tasks', '/schedule'])).toEqual(['/my', '/tasks', '/schedule']);
    const now = Date.now();
    for (const to of ['/debriefs', '/debriefs', '/debriefs', '/cadets', '/cadets', '/weekly']) noteScreen(7, to, now);
    expect(frequentScreens(7, screens, ['/my', '/tasks', '/schedule'], 3, now)).toEqual(['/debriefs', '/cadets', '/weekly']);
    // one screen used so far: the main ones fill the rest
    store.clear();
    noteScreen(7, '/weekly', now);
    expect(frequentScreens(7, screens, ['/my', '/tasks', '/schedule'], 3, now)).toEqual(['/weekly', '/my', '/tasks']);
  });

  it('lets what is used now outrank what was used a lot a month ago, and keeps people apart', () => {
    const then = Date.now() - 40 * DAY;
    for (let i = 0; i < 6; i++) noteScreen(7, '/cadets', then);
    const now = Date.now();
    noteScreen(7, '/debriefs', now);
    noteScreen(7, '/debriefs', now);
    expect(frequentScreens(7, screens, [], 3, now)[0]).toBe('/debriefs');
    expect(frequentScreens(8, screens, ['/tasks'], 3, now)).toEqual(['/tasks']);
  });

  it('finds the screen a page belongs to', () => {
    const menu = [{ to: '/', end: true }, { to: '/cadets' }, { to: '/reports/weekly' }];
    expect(screenOf('/cadets/12', menu)).toBe('/cadets');
    expect(screenOf('/', menu)).toBe('/');
    expect(screenOf('/reports/weekly', menu)).toBe('/reports/weekly');
    expect(screenOf('/nowhere', menu)).toBeNull();
  });
});

describe("the side menu's four shortcuts", () => {
  beforeEach(() => store.clear());
  const all = ['/my', '/tasks', '/weeks', '/cadets', '/takpatz', '/debriefs', '/overview'];
  const fallback = ['/my', '/weeks', '/cadets', '/overview'];
  // one moment for all: scores alike stay alike, not apart by the milliseconds between two lines
  const T = Date.UTC(2026, 10, 1, 9);
  const use = (to: string, times: number, at = T) => {
    for (let i = 0; i < times; i++) noteScreen(3, to, at);
  };
  /** what the menu shows now - and remembers, as it does */
  const shown = (now = T) => {
    const out = pickShortcuts(3, all, fallback, 4, now);
    setShortcutPrefs(3, { slots: out });
    return out;
  };

  it('the main screens before there is a habit, then the ones used most - each keeping its place', () => {
    expect(shown()).toEqual(['/my', '/weeks', '/cadets', '/overview']);
    // used at all: it takes the place of the last offered by default, the others stay where they were
    use('/takpatz', 3);
    use('/debriefs', 2);
    expect(shown()).toEqual(['/my', '/weeks', '/takpatz', '/debriefs']);
    // one more: it takes the place of the last default left, the rest stay put
    use('/tasks', 4);
    expect(shown()).toEqual(['/my', '/tasks', '/takpatz', '/debriefs']);
  });

  it('one a little ahead for a day does not push another out; one clearly ahead takes its very place', () => {
    use('/my', 4);
    use('/weeks', 4);
    use('/cadets', 4);
    use('/overview', 3);
    expect(shown()).toEqual(['/my', '/weeks', '/cadets', '/overview']);
    use('/takpatz', 4);
    expect(shown()).toEqual(['/my', '/weeks', '/cadets', '/overview']);
    use('/takpatz', 3);
    expect(shown()).toEqual(['/my', '/weeks', '/cadets', '/takpatz']);
  });

  it('a pinned screen stays though unused; a removed one is not offered again; screens no longer there drop out', () => {
    use('/my', 5);
    use('/weeks', 5);
    use('/cadets', 5);
    use('/takpatz', 5);
    shown();
    setShortcutPrefs(3, { pins: ['/debriefs'], hidden: ['/cadets'] });
    const out = shown();
    expect(out).toContain('/debriefs');
    expect(out).not.toContain('/cadets');
    expect(out).toHaveLength(4);
    // the pinned one stays even as the rest are used far more
    use('/overview', 20);
    use('/tasks', 20);
    expect(shown()).toContain('/debriefs');
    expect(shortcutPrefs(3)).toMatchObject({ pins: ['/debriefs'], hidden: ['/cadets'] });
    // a screen this person may no longer open is not offered
    expect(pickShortcuts(3, all.filter((to) => to !== '/debriefs'), fallback, 4, T)).not.toContain('/debriefs');
  });
});
