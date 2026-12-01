// What the planning board's parts share (PlanBoard.tsx, Halves.tsx): the placements as the screen holds them
// now, who is picked or in focus, what is being carried, the filters - and the chip, one placement wherever it
// shows: in a slot by the cadet's name, in a week of the plan by the experience's.

import { createContext, useContext, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { CATEGORY_INFO, STATUS_NAMES, weekRange, type PlacementStatus, type TakpatzCategory, type TakpatzPlacement, type TakpatzTeamView } from '@shared/takpatz';
import { Icon } from '../Icon';
import { catStyle } from './common';
import type { Drag, Payload } from './dnd';

export interface Filters {
  cadet: number | null;
  third: string | null;
  week: number | null;
  category: TakpatzCategory | null;
  status: PlacementStatus | null;
}
export const NO_FILTERS: Filters = { cadet: null, third: null, week: null, category: null, status: null };

/** picked by a tap, to be put down by a tap on a place: a cadet, or a placement to move or to copy */
export type Picked = { kind: 'cadet'; cadetId: number } | { kind: 'placement'; id: number; cadetId: number; copy: boolean };

export interface BoardCtx {
  view: TakpatzTeamView;
  /** the team's placements of the main plan, as the screen holds them now */
  placements: TakpatzPlacement[];
  names: Map<number, string>;
  /** placements that share a week with another of the cadet's */
  clashes: Set<number>;
  readOnly: boolean;
  drag: Drag | null;
  start: (e: PointerEvent, payload: Payload) => void;
  wasDrag: () => boolean;
  /** the cadet whose placements are lit */
  focus: number | null;
  picked: Picked | null;
  filters: Filters;
  /** cadets the filters leave (by name and third) */
  shownCadets: Set<number>;
  openMenu: (p: TakpatzPlacement, el: HTMLElement) => void;
  remove: (p: TakpatzPlacement) => void;
  /** a tap on a slot or a week while something is picked */
  tapSlot: (slotId: number) => void;
  tapWeek: (cadetId: number, week: number) => void;
}

export const BoardContext = createContext<BoardCtx | null>(null);
export const useBoard = (): BoardCtx => {
  const b = useContext(BoardContext);
  if (!b) throw new Error('outside the board');
  return b;
};

/** a placement the filters leave */
export const shownBy = (b: Pick<BoardCtx, 'filters' | 'shownCadets'>, p: TakpatzPlacement) =>
  b.shownCadets.has(p.cadetId) && (!b.filters.category || p.category === b.filters.category) && (!b.filters.status || p.status === b.filters.status);

/** a slot's placements in their order */
export const inSlot = (list: readonly TakpatzPlacement[], slotId: number) => list.filter((p) => p.catalogId === slotId).sort((a, b) => a.slotSort - b.slotSort || a.id - b.id);

/**
 * One placement: in its kind's shade - an option dashed and light, a planned one whole, the final one bold with a
 * check. It is carried to another place (Alt/Ctrl: copied), tapped for its menu, and taken out with its X; a
 * placement sharing a week with another of the cadet's says so with a mark.
 */
export function Chip({ p, text, where }: { p: TakpatzPlacement; text: string; where: 'slot' | 'week' }) {
  const b = useBoard();
  if (!shownBy(b, p)) return null;
  const clash = b.clashes.has(p.id);
  const focus = b.focus === p.cadetId;
  const lifted = b.drag?.payload.kind === 'placement' && b.drag.payload.id === p.id;
  const picked = b.picked?.kind === 'placement' && b.picked.id === p.id;
  const label = `${text} - ${STATUS_NAMES[p.status]}${where === 'slot' ? '' : ` · ${weekRange(p.weekFrom, p.weekTo)}`}${clash ? ' - באותו שבוע עם שיבוץ אחר' : ''}`;
  const onKey = (e: KeyboardEvent<HTMLSpanElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      b.openMenu(p, e.currentTarget);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && !b.readOnly) {
      e.preventDefault();
      b.remove(p);
    }
  };
  return (
    <span
      role="button"
      tabIndex={0}
      className={`tk-mchip st-${p.status}${clash ? ' is-clash' : ''}${focus ? ' is-focus' : ''}${b.focus !== null && !focus ? ' is-dim' : ''}${lifted ? ' is-lifted' : ''}${picked ? ' is-picked' : ''}`}
      style={catStyle(p.category) as CSSProperties}
      data-chip={p.id}
      data-cadet={p.cadetId}
      onPointerDown={(e) => b.start(e, { kind: 'placement', id: p.id, cadetId: p.cadetId, label: text })}
      onClick={(e) => {
        if (b.wasDrag()) return;
        // something picked to put down: a tap on a chip in a slot is a tap on the slot
        if (b.picked && where === 'slot') return;
        e.stopPropagation();
        b.openMenu(p, e.currentTarget);
      }}
      onKeyDown={onKey}
      title={`${label}\n${CATEGORY_INFO[p.category].label}${p.notes ? `\n${p.notes}` : ''}`}
      aria-label={label}
    >
      {p.status === 'final' && <Icon name="check" size={11} />}
      <span className="tk-mchip-text">{text}</span>
      {clash && (
        <span className="tk-mchip-clash" aria-hidden="true">
          !
        </span>
      )}
      {!b.readOnly && (
        <button
          type="button"
          className="tk-mchip-x"
          data-nodrag
          tabIndex={-1}
          aria-label={`הסרת ${text}`}
          onClick={(e) => {
            e.stopPropagation();
            b.remove(p);
          }}
        >
          <Icon name="x" size={10} />
        </button>
      )}
    </span>
  );
}
