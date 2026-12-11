// Dragging on the planning board (PlanBoard.tsx): a cadet from the floating panel, or a placement, carried to a
// slot of an experience or a week of the cadet's row. Pointer events, so a mouse, a pen and a finger alike: a
// mouse drags once it moved a little; a finger after a short press (a quick move is the page scrolling, as
// always). While it is carried a ghost follows the pointer, every place that takes it is lit, the one under it
// more, and the page and the table scroll near their edges. Escape puts it down where it was. Held with Alt,
// Ctrl or Cmd as it drops, a placement is copied, not moved.

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { haptic } from '../../lib/haptics';

export type Payload = { kind: 'cadet'; cadetId: number; label: string } | { kind: 'placement'; id: number; cadetId: number; label: string };

export type Target = { kind: 'slot'; slotId: number; beforeId: number | null } | { kind: 'week'; cadetId: number; week: number };

export interface Drag {
  payload: Payload;
  /** the place under the pointer that takes it ("slot:3", "week:12:4") - null where none does */
  over: string | null;
}

/** what a drop place in the page is: a slot ([data-drop="slot"][data-slot]) or a week of a row ([data-drop="week"]) */
export function targetAt(x: number, y: number): { key: string; target: Target } | null {
  const el = document.elementFromPoint(x, y) as HTMLElement | null;
  const zone = el?.closest<HTMLElement>('[data-drop]');
  if (!zone) return null;
  if (zone.dataset.drop === 'slot') {
    const slotId = Number(zone.dataset.slot);
    // over a chip in it: before that one
    const chip = el?.closest<HTMLElement>('[data-chip]');
    const beforeId = chip && zone.contains(chip) ? Number(chip.dataset.chip) : null;
    return { key: `slot:${slotId}`, target: { kind: 'slot', slotId, beforeId } };
  }
  if (zone.dataset.drop === 'week') {
    const cadetId = Number(zone.dataset.cadet);
    const week = Number(zone.dataset.week);
    return { key: `week:${cadetId}:${week}`, target: { kind: 'week', cadetId, week } };
  }
  return null;
}

/** does the place take what is carried: a slot takes a cadet or a placement; a week, a placement - of its own row,
 * or of another cadet's (it moves to that cadet) */
export const accepts = (p: Payload, t: Target) => (t.kind === 'slot' ? true : p.kind === 'placement');

const EDGE = 56;
const LONG_PRESS = 230;

interface Pending {
  payload: Payload;
  x: number;
  y: number;
  touch: boolean;
  timer: number;
  started: boolean;
}

/**
 * The board's dragging. `onDrop` is told what was carried, where to, and whether as a copy. The ghost is the
 * element given to `ghostRef`: moved here, never re-rendered while it moves.
 */
export function useBoardDrag(onDrop: (p: Payload, t: Target, copy: boolean) => void, enabled: boolean) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const pending = useRef<Pending | null>(null);
  const last = useRef({ x: 0, y: 0 });
  const overRef = useRef<{ key: string; target: Target } | null>(null);
  const dropRef = useRef(onDrop);
  dropRef.current = onDrop;
  /** a click right after a drag is the drag's end, not a click */
  const dragEndedAt = useRef(0);

  const place = (x: number, y: number) => {
    const g = ghostRef.current;
    if (g) g.style.transform = `translate3d(${x + 12}px, ${y + 14}px, 0)`;
  };

  const begin = useCallback((p: Pending) => {
    p.started = true;
    getSelection()?.removeAllRanges();
    haptic('tick');
    setDrag({ payload: p.payload, over: null });
    document.body.classList.add('tk-dragging');
    requestAnimationFrame(() => place(last.current.x, last.current.y));
  }, []);

  const end = useCallback((drop: boolean, copy = false) => {
    const p = pending.current;
    pending.current = null;
    if (!p) return;
    clearTimeout(p.timer);
    if (!p.started) return;
    document.body.classList.remove('tk-dragging');
    dragEndedAt.current = performance.now();
    const over = overRef.current;
    overRef.current = null;
    setDrag(null);
    if (drop && over && accepts(p.payload, over.target)) {
      haptic('success');
      dropRef.current(p.payload, over.target, copy);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let frame = 0;
    const scrollers = () => [...document.querySelectorAll<HTMLElement>('.tk-scroll')];
    // near an edge: the page, and a table that scrolls sideways, follow
    const autoscroll = () => {
      frame = 0;
      const p = pending.current;
      if (!p?.started) return;
      const { x, y } = last.current;
      let moved = false;
      if (y < EDGE) {
        window.scrollBy(0, -Math.ceil((EDGE - y) / 4));
        moved = true;
      } else if (y > innerHeight - EDGE) {
        window.scrollBy(0, Math.ceil((y - (innerHeight - EDGE)) / 4));
        moved = true;
      }
      for (const s of scrollers()) {
        const r = s.getBoundingClientRect();
        if (y < r.top || y > r.bottom) continue;
        if (x < r.left + EDGE && x >= r.left) {
          s.scrollLeft -= Math.ceil((r.left + EDGE - x) / 4);
          moved = true;
        } else if (x > r.right - EDGE && x <= r.right) {
          s.scrollLeft += Math.ceil((x - (r.right - EDGE)) / 4);
          moved = true;
        }
        if (y < r.top + EDGE / 2 && y >= r.top) {
          s.scrollTop -= 8;
          moved = true;
        } else if (y > r.bottom - EDGE / 2) {
          s.scrollTop += 8;
          moved = true;
        }
      }
      if (moved) {
        track(x, y);
        frame = requestAnimationFrame(autoscroll);
      }
    };
    const track = (x: number, y: number) => {
      const p = pending.current;
      if (!p?.started) return;
      const at = targetAt(x, y);
      const hit = at && accepts(p.payload, at.target) ? at : null;
      overRef.current = hit;
      setDrag((d) => (d && d.over !== (hit?.key ?? null) ? { ...d, over: hit?.key ?? null } : d));
    };
    const onMove = (e: PointerEvent) => {
      const p = pending.current;
      if (!p) return;
      last.current = { x: e.clientX, y: e.clientY };
      if (!p.started) {
        const far = Math.hypot(e.clientX - p.x, e.clientY - p.y);
        // a finger that moves before the press is long is scrolling the page
        if (p.touch) {
          if (far > 10) {
            clearTimeout(p.timer);
            pending.current = null;
          }
          return;
        }
        if (far < 5) return;
        begin(p);
      }
      place(e.clientX, e.clientY);
      track(e.clientX, e.clientY);
      if (!frame) frame = requestAnimationFrame(autoscroll);
    };
    const onUp = (e: PointerEvent) => end(true, e.altKey || e.ctrlKey || e.metaKey);
    const onCancel = () => end(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && pending.current?.started) {
        e.preventDefault();
        end(false);
      }
    };
    // while a finger carries something, the page does not scroll under it
    const onTouchMove = (e: TouchEvent) => {
      if (pending.current?.started) e.preventDefault();
    };
    addEventListener('pointermove', onMove);
    addEventListener('pointerup', onUp);
    addEventListener('pointercancel', onCancel);
    addEventListener('keydown', onKey);
    addEventListener('touchmove', onTouchMove, { passive: false });
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener('pointermove', onMove);
      removeEventListener('pointerup', onUp);
      removeEventListener('pointercancel', onCancel);
      removeEventListener('keydown', onKey);
      removeEventListener('touchmove', onTouchMove);
      document.body.classList.remove('tk-dragging');
    };
  }, [enabled, begin, end]);

  /** a press on something that can be carried */
  const start = useCallback(
    (e: ReactPointerEvent, payload: Payload) => {
      if (!enabled || e.button !== 0) return;
      // the X and the menu inside a chip are their own
      if ((e.target as HTMLElement).closest('[data-nodrag]')) return;
      const touch = e.pointerType === 'touch';
      // a mouse press here starts a carry, not a selection of the page's text
      if (!touch) e.preventDefault();
      last.current = { x: e.clientX, y: e.clientY };
      const p: Pending = { payload, x: e.clientX, y: e.clientY, touch, timer: 0, started: false };
      if (touch) p.timer = window.setTimeout(() => pending.current === p && begin(p), LONG_PRESS);
      pending.current = p;
    },
    [enabled, begin],
  );

  /** a click that is the end of a drag is not a click */
  const wasDrag = useCallback(() => performance.now() - dragEndedAt.current < 250, []);

  return { drag, start, ghostRef, wasDrag };
}
