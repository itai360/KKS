// The weekly's clock (pages/WeeklyPage.tsx): an hour for the meeting, counting down from the moment its screen
// opens - and in it, each part of the meeting with its own minutes. A ring with the time left, the part on now
// and what is left of it, a line of the parts by their length, the hour on the clock each one starts; once the
// page has scrolled away from it, a small one floats at the bottom. Paused, it stands; at the end it counts on
// in red.
//
// It is kept for the week in this browser: a screen opened again soon after (a refresh, a look at a cadet's
// file and back) goes on where it stood; opened after a long while - another time, another meeting - it starts
// afresh. Only the clock ticks every second, not the page around it.

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { haptic } from '../lib/haptics';
import { useTick } from '../lib/useApi';
import { Icon } from './Icon';

export interface ClockPart {
  /** the part's element on the page */
  id: string;
  n: number;
  title: string;
  /** in the small clock */
  short: string;
  minutes: number;
}

interface Kept {
  startedAt: number;
  /** stopped since then; null while it runs */
  pausedAt: number | null;
  /** the time it stood, all told, before the pause now */
  pausedMs: number;
  /** the last moment the screen was open - a screen opened long after starts afresh */
  seenAt: number;
}

/** opened again within this while: the same meeting */
const SAME_MEETING_MS = 20 * 60_000;
const keyOf = (weekId: number) => `kks.weeklyClock.${weekId}`;

function read(weekId: number): Kept | null {
  try {
    const raw = localStorage.getItem(keyOf(weekId));
    const k = raw ? (JSON.parse(raw) as Kept) : null;
    return k && typeof k.startedAt === 'number' && typeof k.seenAt === 'number' ? k : null;
  } catch {
    return null;
  }
}

function keep(weekId: number, k: Kept): void {
  try {
    localStorage.setItem(keyOf(weekId), JSON.stringify(k));
  } catch {
    /* a private window: the clock lives while the screen is open */
  }
}

const fresh = (): Kept => {
  const now = Date.now();
  return { startedAt: now, pausedAt: null, pausedMs: 0, seenAt: now };
};

export interface MeetingClock {
  kept: Kept;
  parts: ClockPart[];
  totalMs: number;
  pause: () => void;
  resume: () => void;
  restart: () => void;
}

/** the clock of a week's weekly: started as its screen opens (or going on, opened again soon after) */
export function useMeetingClock(weekId: number, parts: ClockPart[], on: boolean): MeetingClock | null {
  const [kept, setKept] = useState<Kept | null>(null);
  useEffect(() => {
    if (!on) {
      setKept(null);
      return;
    }
    const was = read(weekId);
    const k = was && Date.now() - was.seenAt < SAME_MEETING_MS ? { ...was, seenAt: Date.now() } : fresh();
    keep(weekId, k);
    setKept(k);
    // while the screen is open it is the same meeting
    const beat = window.setInterval(() => {
      const cur = read(weekId);
      if (cur) keep(weekId, { ...cur, seenAt: Date.now() });
    }, 15_000);
    return () => {
      window.clearInterval(beat);
      const cur = read(weekId);
      if (cur) keep(weekId, { ...cur, seenAt: Date.now() });
    };
  }, [weekId, on]);
  const set = useCallback(
    (f: (k: Kept) => Kept) =>
      setKept((cur) => {
        if (!cur) return cur;
        const next = { ...f(cur), seenAt: Date.now() };
        keep(weekId, next);
        return next;
      }),
    [weekId],
  );
  if (!kept) return null;
  return {
    kept,
    parts,
    totalMs: parts.reduce((s, p) => s + p.minutes, 0) * 60_000,
    pause: () => set((k) => (k.pausedAt ? k : { ...k, pausedAt: Date.now() })),
    resume: () => set((k) => (k.pausedAt ? { ...k, pausedMs: k.pausedMs + Date.now() - k.pausedAt, pausedAt: null } : k)),
    restart: () => set(() => fresh()),
  };
}

interface Reading {
  elapsed: number;
  /** below zero once the hour is over */
  left: number;
  /** the part on now - null once the hour is over */
  at: number | null;
  /** of the part on now: how long it has run, and what is left of it */
  partElapsed: number;
  partLeft: number;
  /** each part's start and end, from the start */
  bounds: { from: number; to: number }[];
  /** when the clock started, as it runs (the pauses moved it on) */
  origin: number;
  paused: boolean;
}

export function readClock(c: MeetingClock, now = Date.now()): Reading {
  const { startedAt, pausedAt, pausedMs } = c.kept;
  const stood = pausedMs + (pausedAt ? now - pausedAt : 0);
  const elapsed = Math.max(0, now - startedAt - stood);
  let from = 0;
  const bounds = c.parts.map((p) => {
    const b = { from, to: from + p.minutes * 60_000 };
    from = b.to;
    return b;
  });
  const at = bounds.findIndex((b) => elapsed < b.to);
  const b = at >= 0 ? bounds[at] : null;
  return {
    elapsed,
    left: c.totalMs - elapsed,
    at: at >= 0 ? at : null,
    partElapsed: b ? elapsed - b.from : 0,
    partLeft: b ? b.to - elapsed : 0,
    bounds,
    origin: startedAt + stood,
    paused: !!pausedAt,
  };
}

/** "12:05", and over the hour "+03:10" */
export function mmss(ms: number, sign = false): string {
  const s = Math.floor(Math.abs(ms) / 1000);
  const t = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  return sign && ms < 0 ? `+${t}` : t;
}
const clockAt = (t: number) => new Date(t).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', hour12: false });
const minutesWord = (m: number) => (m === 1 ? 'דקה' : `${m} דק׳`);
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** the ring: the hour left, its parts marked on it */
function Ring({ c, r: reading, size }: { c: MeetingClock; r: Reading; size: number }) {
  const R = 44;
  const C = 2 * Math.PI * R;
  const frac = Math.max(0, Math.min(1, reading.left / c.totalMs));
  return (
    <svg className="mclock-ring" width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      <circle className="mclock-ring-track" cx="50" cy="50" r={R} />
      <circle className="mclock-ring-left" cx="50" cy="50" r={R} strokeDasharray={C} strokeDashoffset={C * (1 - frac)} transform="rotate(-90 50 50)" />
      {/* where one part gives way to the next: a notch through the ring */}
      {reading.bounds.slice(0, -1).map((b, i) => {
        const a = (b.to / c.totalMs) * 2 * Math.PI - Math.PI / 2;
        return <line key={i} className="mclock-ring-notch" x1={50 + (R - 7) * Math.cos(a)} y1={50 + (R - 7) * Math.sin(a)} x2={50 + (R + 7) * Math.cos(a)} y2={50 + (R + 7) * Math.sin(a)} />;
      })}
    </svg>
  );
}

/** the state the clock is in, for its colors: running, the last minutes, paused, over the hour */
function tone(r: Reading): string {
  if (r.left < 0) return 'is-over';
  if (r.paused) return 'is-paused';
  if (r.left <= 5 * 60_000) return 'is-late';
  return '';
}

/** "going to" a part: its place on the page, under the top bar */
export function goToPart(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: still() ? 'auto' : 'smooth', block: 'start' });
}

/**
 * The clock in full, at the head of the weekly: the ring with the time left, the part on now and what is left of
 * it, pause and start over - and under them the parts of the hour, each as long as its minutes, filling as the
 * meeting goes, each with the hour it starts.
 */
export function MeetingClockCard({ c, steps }: { c: MeetingClock; steps: (p: ClockPart, state: { now: boolean; past: boolean }) => ReactNode }) {
  useTick(1000);
  const r = readClock(c);
  const card = useRef<HTMLElement>(null);
  const [away, setAway] = useState(false);
  // the part changed while the screen is open: a tick, and words for a screen reader
  const lastAt = useRef(r.at);
  const [said, setSaid] = useState('');
  useEffect(() => {
    if (lastAt.current === r.at) return;
    lastAt.current = r.at;
    haptic('tick');
    setSaid(r.at === null ? 'השעה של השבועי הסתיימה' : `עוברים לחלק ${r.at + 1}: ${c.parts[r.at].title} - ${minutesWord(c.parts[r.at].minutes)}`);
  }, [r.at, c.parts]);
  // scrolled away from the card: the small clock floats in
  useEffect(() => {
    const el = card.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setAway(!e.isIntersecting && e.boundingClientRect.top < 0), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const part = r.at !== null ? c.parts[r.at] : null;
  const over = r.left < 0;

  return (
    <>
      <section ref={card} className={`card mclock ${tone(r)}`} aria-label="שעון השבועי">
        <div className="mclock-top">
          <div className="mclock-dial" role="timer" aria-live="off" aria-label={over ? `חריגה של ${mmss(r.left)} דקות מהשעה` : `נשארו ${mmss(r.left)} דקות לשבועי`}>
            <Ring c={c} r={r} size={112} />
            <div className="mclock-dial-text">
              <span className="mclock-time mono">{mmss(r.left, true)}</span>
              <span className="mclock-time-label">{over ? 'חריגה' : r.paused ? 'מושהה' : 'נשארו'}</span>
            </div>
          </div>
          <div className="mclock-now grow">
            <span className="mclock-eyebrow">{over ? 'השעה הסתיימה' : r.paused ? 'השעון עומד' : `עכשיו · חלק ${r.at! + 1} מתוך ${c.parts.length}`}</span>
            {part ? (
              <button type="button" className="mclock-part" onClick={() => goToPart(part.id)}>
                {part.title}
                <Icon name="chevronLeft" size={18} />
              </button>
            ) : (
              <span className="mclock-part">כדאי לסכם ולסגור</span>
            )}
            <span className="mclock-sub">
              {part ? (
                <>
                  <b className="mono">{mmss(r.partLeft)}</b> לחלק הזה
                  {r.at! + 1 < c.parts.length && <> · אחריו {c.parts[r.at! + 1].title}</>}
                </>
              ) : (
                <>התחיל ב-{clockAt(r.origin)} · תוכנן לסיים ב-{clockAt(r.origin + c.totalMs)}</>
              )}
            </span>
          </div>
          <div className="mclock-controls no-print">
            {r.paused ? (
              <button type="button" className="mclock-btn is-main" onClick={c.resume} aria-label="המשך השעון">
                <Icon name="play" size={20} />
              </button>
            ) : (
              <button type="button" className="mclock-btn is-main" onClick={c.pause} aria-label="השהיית השעון" disabled={over}>
                <Icon name="pause" size={20} />
              </button>
            )}
            <button type="button" className="mclock-btn" onClick={c.restart} aria-label="התחלת השעה מחדש" title="התחלה מחדש - 60 דקות">
              <Icon name="repeat" size={18} />
            </button>
          </div>
        </div>

        {/* the hour, part by part as long as its minutes */}
        <div className="mclock-track" aria-hidden="true">
          {c.parts.map((p, i) => {
            const b = r.bounds[i];
            const fill = Math.max(0, Math.min(1, (r.elapsed - b.from) / (b.to - b.from)));
            return (
              <span key={p.id} className={`mclock-seg${i === r.at ? ' is-now' : ''}${fill >= 1 ? ' is-past' : ''}`} style={{ flexGrow: p.minutes }}>
                <i style={{ transform: `scaleX(${fill})` }} />
              </span>
            );
          })}
        </div>
        <div className="mclock-times mono" aria-hidden="true">
          {c.parts.map((p, i) => (
            <span key={p.id} style={{ flexGrow: p.minutes }}>
              {clockAt(r.origin + r.bounds[i].from)}
            </span>
          ))}
          <span className="mclock-times-end">{clockAt(r.origin + c.totalMs)}</span>
        </div>

        <nav className="mclock-steps" aria-label="סדר השבועי">
          {c.parts.map((p, i) => steps(p, { now: i === r.at, past: r.at === null || i < r.at }))}
        </nav>
        <span className="sr-only" role="status">
          {said}
        </span>
      </section>
      <MiniClock c={c} r={r} shown={away} />
    </>
  );
}

/** away from the card: the time left and the part on now, floating - a tap goes to the part */
function MiniClock({ c, r, shown }: { c: MeetingClock; r: Reading; shown: boolean }) {
  const part = r.at !== null ? c.parts[r.at] : null;
  return (
    <div className={`mclock-mini no-print ${tone(r)}${shown ? ' is-shown' : ''}`} inert={!shown || undefined}>
      <button type="button" className="mclock-mini-go" onClick={() => (part ? goToPart(part.id) : window.scrollTo({ top: 0, behavior: still() ? 'auto' : 'smooth' }))}>
        <Ring c={c} r={r} size={30} />
        <span className="mclock-mini-time mono">{mmss(r.left, true)}</span>
        <span className="mclock-mini-part">{part ? part.short : 'השעה הסתיימה'}</span>
        {part && <span className="mclock-mini-left mono">{mmss(r.partLeft)}</span>}
      </button>
      {r.left >= 0 && (
        <button type="button" className="mclock-mini-btn" onClick={r.paused ? c.resume : c.pause} aria-label={r.paused ? 'המשך השעון' : 'השהיית השעון'}>
          <Icon name={r.paused ? 'play' : 'pause'} size={16} />
        </button>
      )}
    </div>
  );
}

/** in a part's own head: its minutes, and while it is on - what is left of it */
export function PartTime({ c, index }: { c: MeetingClock | null; index: number }) {
  useTick(c ? 1000 : 3_600_000);
  if (!c) return null;
  const r = readClock(c);
  const p = c.parts[index];
  const now = r.at === index;
  return (
    <span className={`mclock-chip${now ? ' is-now' : ''}${now && r.partLeft <= 60_000 ? ' is-late' : ''}`}>
      <Icon name="clock" size={13} />
      {now ? (
        <>
          עכשיו · <b className="mono">{mmss(r.partLeft)}</b>
        </>
      ) : (
        minutesWord(p.minutes)
      )}
    </span>
  );
}
