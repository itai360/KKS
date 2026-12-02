// The side menu's shortcuts: the four screens this person opens most (lib/frequent.ts), on top of the menu as
// tiles in their topic's colour - the one on show filled in, a count on what waits there. They keep their
// places; held on a phone or right-clicked on a computer, one is pinned there for good, or taken off (and that
// undone from the message). Folded, the menu shows their icons alone.

import { useEffect, useMemo, useState, type CSSProperties, type MouseEvent } from 'react';
import { Link, useLocation } from 'react-router';
import { onShortcutsChange, pickShortcuts, setShortcutPrefs, shortcutPrefs } from '../lib/frequent';
import { screenAt } from '../lib/topics';
import { useSession } from '../lib/session';
import { Count } from './Count';
import { Icon } from './Icon';
import { useRowMenu } from './RowMenu';
import { useToast } from './Toasts';

interface Screen {
  to: string;
  label: string;
  icon: string;
  count?: number;
  end?: boolean;
}
interface Group {
  title?: string;
  items: Screen[];
}
type Shortcut = Screen & { tone: string };

/** each topic's colour, as the menu of every screen has it (NavMenu) */
const TONES: Record<string, string> = {
  'ניהול משימות': 'blue',
  'תכנון הקורס': 'purple',
  'פיקוד ובקרה': 'orange',
  'סגל וצוערים': 'green',
  'תחקירים ולמידה': 'yellow',
  כלים: 'gray',
};

const N = 4;
/** before there is a habit to go by - enough for four on a phone too, where the bar below has some of them */
const FALLBACK = ['/my', '/weeks', '/cadets', '/overview', '/weekly', '/takpatz', '/debriefs'];

export function RailShortcuts({ sections, exclude = [] }: { sections: Group[]; exclude?: readonly string[] }) {
  const { user } = useSession();
  const { pathname } = useLocation();
  const [version, setVersion] = useState(0);
  useEffect(() => onShortcutsChange(() => setVersion((v) => v + 1)), []);

  // every screen of the menu but the calendar (its own row is above) and what is left out here
  const screens: Shortcut[] = sections.flatMap((s) => s.items.filter((it) => !it.end && it.to !== '/' && !exclude.includes(it.to)).map((it) => ({ ...it, tone: TONES[s.title ?? ''] ?? 'gray' })));
  const key = screens.map((s) => s.to).join(',');
  // read again as the screen changes (its visit counted) and as the person pins or removes one
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const prefs = useMemo(() => shortcutPrefs(user.id), [user.id, version, pathname]);
  const picked = useMemo(() => pickShortcuts(user.id, key.split(',').filter(Boolean), FALLBACK, N, Date.now(), prefs), [user.id, key, prefs]);
  // what is on show is remembered, so it keeps its places the next time
  useEffect(() => {
    if (picked.join() !== prefs.slots.join()) setShortcutPrefs(user.id, { slots: picked });
  }, [picked, prefs, user.id]);

  const items = picked.map((to) => screens.find((s) => s.to === to)).filter((s): s is Shortcut => !!s);
  if (!items.length) return null;
  const here = screenAt(pathname, screens)?.to;
  const custom = prefs.pins.length > 0 || prefs.hidden.length > 0;
  return (
    <nav className="rail-shortcuts" aria-labelledby="rail-shortcuts-head">
      <div className="rail-section rail-shortcuts-head" id="rail-shortcuts-head">
        הכי בשימוש
      </div>
      <div className="rail-shortcuts-grid">
        {items.map((it, i) => (
          <Tile key={it.to} item={it} index={i} here={it.to === here} pinned={prefs.pins.includes(it.to)} custom={custom} userId={user.id} />
        ))}
      </div>
    </nav>
  );
}

function Tile({ item, index, here, pinned, custom, userId }: { item: Shortcut; index: number; here: boolean; pinned: boolean; custom: boolean; userId: number }) {
  const toast = useToast();
  const now = () => shortcutPrefs(userId);
  const without = (list: string[]) => list.filter((to) => to !== item.to);
  const menu = useRowMenu({
    title: item.label,
    links: true,
    items: [
      pinned
        ? { key: 'unpin', label: 'ביטול ההצמדה', icon: 'tack', run: () => setShortcutPrefs(userId, { pins: without(now().pins) }) }
        : { key: 'pin', label: 'הצמדה - יישאר כאן תמיד', icon: 'tack', primary: true, run: () => setShortcutPrefs(userId, { pins: [...without(now().pins), item.to] }) },
      {
        key: 'hide',
        label: 'הסרה מהקיצורים',
        icon: 'x',
        run: () => {
          const before = now();
          setShortcutPrefs(userId, { hidden: [...without(before.hidden), item.to], pins: without(before.pins) });
          toast({
            title: `"${item.label}" הוסר מהקיצורים`,
            body: 'מסך אחר שבשימוש ייכנס במקומו',
            // back as it was: the same four, each in its place
            action: { label: 'ביטול', run: () => setShortcutPrefs(userId, before) },
          });
        },
      },
      ...(custom ? [{ key: 'reset', label: 'איפוס - רק לפי השימוש', icon: 'repeat', run: () => setShortcutPrefs(userId, { pins: [], hidden: [] }) }] : []),
    ],
  });
  return (
    <>
      <Link
        to={item.to}
        className={`rail-shortcut${here ? ' is-here' : ''}${menu.lifted ? ' is-lifted' : ''}`}
        aria-current={here ? 'page' : undefined}
        title={`${item.label}${pinned ? ' (מוצמד)' : ''} · קליק ימני או לחיצה ארוכה: הצמדה או הסרה`}
        style={{ '--i': index } as CSSProperties}
        {...menu.bind}
        onClick={(e: MouseEvent) => {
          // a hold just opened its menu: not also the screen
          if (menu.swallow()) e.preventDefault();
        }}
      >
        <span className={`rail-shortcut-icon t-${item.tone}`}>
          <Icon name={item.icon} size={18} />
          <Count n={item.count ?? 0} className="count rail-shortcut-count" label={item.count ? `${item.count} ממתינים` : undefined} />
        </span>
        <span className="rail-shortcut-label">{item.label}</span>
        {pinned && (
          <span className="rail-shortcut-pin" aria-hidden="true">
            <Icon name="tack" size={11} />
          </span>
        )}
      </Link>
      {menu.menu}
    </>
  );
}
