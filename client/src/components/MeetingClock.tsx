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
import { ask } from './Confirm';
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

/** a ring that empties as the time runs out: a fraction left, 1 full and 0 empty */
function Ring({ left, size, stroke = 6 }: { left: number; size: number; stroke?: number }) {
  const R = 50 - stroke / 2 - 1;
  const C = 2 * Math.PI * R;
  const frac = Math.max(0, Math.min(1, left));
  return (
    <svg className="mclock-ring" width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      <circle className="mclock-ring-track" cx="50" cy="50" r={R} style={{ strokeWidth: stroke }} />
      <circle
        className="mclock-ring-left"
        cx="50"
        cy="50"
        r={R}
        style={{ strokeWidth: stroke, opacity: frac > 0.002 ? 1 : 0 }}
        strokeDasharray={C}
        strokeDashoffset={C * (1 - frac)}
        // from twelve o'clock, clockwise - as a clock goes
        transform="rotate(-90 50 50)"
      />
    </svg>
  );
}

/** a step of the order as the clock stands: on now, passed, how much of it ran, the hour it starts */
export interface StepState {
  now: boolean;
  past: boolean;
  fill: number;
  startsAt: string;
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
export function MeetingClockCard({ c, steps, onGo = goToPart }: { c: MeetingClock; steps: (p: ClockPart, state: StepState) => ReactNode; /** a part tapped */ onGo?: (id: string) => void }) {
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

  const next = r.at !== null && r.at + 1 < c.parts.length ? c.parts[r.at + 1] : null;
  const partFrac = part ? r.partLeft / (part.minutes * 60_000) : 0;
  const restart = async () => {
    // a minute in, the time kept so far goes: asked first
    if (r.elapsed > 60_000 && !(await ask({ title: 'להתחיל את השעה מחדש?', body: 'השעון יחזור ל-60 דקות, מהחלק הראשון.', confirm: 'התחלה מחדש', danger: true }))) return;
    c.restart();
  };

  return (
    <>
      <section ref={card} className={`card mclock ${tone(r)}`} aria-label="שעון השבועי">
        <div className="mclock-top">
          {/* the part on now: what is left of it, large - the number the meeting goes by */}
          <div className="mclock-dial" role="timer" aria-live="off" aria-label={over ? `חריגה של ${mmss(r.left)} דקות מהשעה` : part ? `נשארו ${mmss(r.partLeft)} דקות ל${part.title}` : ''}>
            <Ring left={over ? 1 : partFrac} size={124} />
            <div className="mclock-dial-text">
              <span className="mclock-time num">{over ? mmss(r.left, true) : mmss(r.partLeft)}</span>
              <span className="mclock-time-label">{over ? 'חריגה' : r.paused ? 'מושהה' : 'לחלק הזה'}</span>
            </div>
          </div>

          <div className="mclock-now grow">
            <span className="mclock-eyebrow">
              {over ? (
                'השעה הסתיימה'
              ) : (
                <>
                  <span className="mclock-live" aria-hidden="true" />
                  {r.paused ? 'השעון עומד' : 'עכשיו'} · חלק {r.at! + 1} מתוך {c.parts.length}
                </>
              )}
            </span>
            {part ? (
              <button type="button" className="mclock-part" onClick={() => onGo(part.id)}>
                {part.title}
                <Icon name="chevronLeft" size={20} />
              </button>
            ) : (
              <span className="mclock-part">כדאי לסכם ולסגור</span>
            )}
            <span className="mclock-sub">
              {over ? (
                <>התחיל ב-{clockAt(r.origin)} · תוכנן לסיים ב-{clockAt(r.origin + c.totalMs)}</>
              ) : next ? (
                <>
                  אחריו <b>{next.title}</b> <span className="nowrap">· ב-<span className="num">{clockAt(r.origin + r.bounds[r.at! + 1].from)}</span></span>
                </>
              ) : (
                'החלק האחרון בשבועי'
              )}
            </span>
          </div>

          {/* the whole hour, and the clock's own buttons */}
          <div className="mclock-side">
            {!over && (
              <div className="mclock-total">
                <span className="mclock-total-label">לכל השבועי</span>
                <span className="mclock-total-time num">{mmss(r.left)}</span>
                <span className="mclock-total-end">
                  סיום ב-<span className="num">{clockAt(r.origin + c.totalMs)}</span>
                </span>
              </div>
            )}
            <div className="mclock-controls no-print">
              {r.paused ? (
                <button type="button" className="mclock-btn is-main" onClick={c.resume} aria-label="המשך השעון" title="המשך">
                  <Icon name="play" size={20} />
                </button>
              ) : (
                <button type="button" className="mclock-btn is-main" onClick={c.pause} aria-label="השהיית השעון" title="השהיה" disabled={over}>
                  <Icon name="pause" size={20} />
                </button>
              )}
              <button type="button" className="mclock-btn" onClick={() => void restart()} aria-label="התחלת השעה מחדש" title="התחלה מחדש - 60 דקות">
                <Icon name="repeat" size={17} />
              </button>
            </div>
          </div>
        </div>

        {/* the order of the meeting: each part with the hour it starts, filling as it runs */}
        <nav className="mclock-steps" aria-label="סדר השבועי">
          {c.parts.map((p, i) => {
            const b = r.bounds[i];
            return steps(p, {
              now: i === r.at,
              past: r.at === null || i < r.at,
              fill: Math.max(0, Math.min(1, (r.elapsed - b.from) / (b.to - b.from))),
              startsAt: clockAt(r.origin + b.from),
            });
          })}
        </nav>
        <span className="sr-only" role="status">
          {said}
        </span>
      </section>
      <MiniClock c={c} r={r} shown={away} onGo={onGo} />
    </>
  );
}

/** away from the card: the time left and the part on now, floating - a tap goes to the part */
function MiniClock({ c, r, shown, onGo }: { c: MeetingClock; r: Reading; shown: boolean; onGo: (id: string) => void }) {
  const part = r.at !== null ? c.parts[r.at] : null;
  return (
    <div className={`mclock-mini no-print ${tone(r)}${shown ? ' is-shown' : ''}`} inert={!shown || undefined}>
      <button type="button" className="mclock-mini-go" onClick={() => (part ? onGo(part.id) : window.scrollTo({ top: 0, behavior: still() ? 'auto' : 'smooth' }))}>
        <Ring left={!part ? 1 : r.partLeft / (part.minutes * 60_000)} size={30} stroke={12} />
        <span className="mclock-mini-time num">{part ? mmss(r.partLeft) : mmss(r.left, true)}</span>
        <span className="mclock-mini-part">{part ? part.short : 'השעה הסתיימה'}</span>
        {part && <span className="mclock-mini-left num">· {mmss(r.left)} לשבועי</span>}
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
