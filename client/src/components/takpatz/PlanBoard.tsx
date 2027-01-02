// The takpatz as a planning board - one for every team, by its id (pages/TakpatzPage.tsx): the course's sheet
// "תקפצ א" as it is - the thirds, the cadet, three goals, ideas, the nine weeks - every cell written where it
// stands, and under it the experiences by halves (Halves.tsx); beside them a floating panel of the team's cadets,
// to carry into the experiences like magnets on a board. A cadet carried into a slot is a placement of theirs:
// an option, planned or final, in an order among the slot's candidates - and the same one in the experience's
// week in the table above. Each change is saved as it is made and can be taken back (Ctrl+Z); two experiences of
// a cadet in one week are marked, not refused - it is a board for weighing alternatives.

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  slotWeeks,
  CATEGORY_INFO,
  halfOfWeek,
  halfSpan,
  isHalfRole,
  isHalfSlot,
  LAST_WEEK,
  PLACEMENT_STATUSES,
  slotCategory,
  STATUS_NAMES,
  TAKPATZ_CATEGORIES,
  weekClashes,
  weekRange,
  type PlacementStatus,
  type TakpatzCadet,
  type TakpatzCategory,
  type TakpatzOption,
  type TakpatzPlacement,
  type TakpatzTeamView,
} from '@shared/takpatz';
import { ask } from '../Confirm';
import { Icon } from '../Icon';
import { useToast } from '../Toasts';
import { ErrorBox, Modal, Select } from '../ui';
import { api } from '../../lib/api';
import { useMedia } from '../../lib/media';
import { BoardContext, Chip, inSlot, NO_FILTERS, shownBy, useBoard, type BoardCtx, type Filters, type Picked } from './boardCtx';
import { EditCell, optionOf, OptionSelect } from './common';
import { useBoardDrag, type Payload, type Target } from './dnd';
import { Halves } from './Halves';
import type { PlacementDraft } from './PlacementEditor';
import { GAP } from '../../lib/format';

type Mutate = (fn: () => Promise<unknown>) => Promise<boolean>;

/** a role's name without its half ("סמפ א" - "סמפ") */
const baseName = (name: string) => name.replace(/\s+[אב]['׳]?$/, '').trim();
export type PlanMode = 'all' | 'weeks' | 'goals';

// ---------------- the columns of "תקפצ א" ----------------

type ColKey = 'third1' | 'third2' | 'name' | 'goal1' | 'goal2' | 'goal3' | 'ideas' | `w${number}` | 'aside';
interface Col {
  key: ColKey;
  title: ReactNode;
  width: number;
}

const WIDTHS_KEY = 'kks.takpatz.widths';
function readWidths(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(WIDTHS_KEY) ?? '{}') as Record<string, number>;
  } catch {
    return {};
  }
}
function keepWidths(w: Record<string, number>) {
  try {
    localStorage.setItem(WIDTHS_KEY, JSON.stringify(w));
  } catch {
    /* a private window: the widths stay for the visit */
  }
}

/** a column's width dragged by its edge (a double click gives back the sheet's) */
function Resizer({ col, onWidth }: { col: Col; onWidth: (key: ColKey, w: number | null) => void }) {
  return (
    <span
      className="tk-resize"
      aria-hidden="true"
      onDoubleClick={() => onWidth(col.key, null)}
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const x0 = e.clientX;
        const w0 = col.width;
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        // the edge is the column's left one (right to left): moving left widens it
        const move = (ev: globalThis.PointerEvent) => onWidth(col.key, Math.max(56, Math.min(520, w0 + (x0 - ev.clientX))));
        const up = () => {
          el.removeEventListener('pointermove', move);
          el.removeEventListener('pointerup', up);
        };
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
      }}
    />
  );
}

/** a week's cell of a cadet's row: one experience across its weeks as one cell, else every experience in the week */
interface WeekCell {
  week: number;
  span: number;
  list: TakpatzPlacement[];
}

function weekCells(mine: TakpatzPlacement[], weeks: number[]): WeekCell[] {
  const at = (w: number) => mine.filter((p) => p.weekFrom !== null && p.weekFrom <= w && w <= p.weekTo!);
  const out: WeekCell[] = [];
  for (let i = 0; i < weeks.length; i++) {
    const w = weeks[i];
    const here = at(w);
    const one = here.length === 1 ? here[0] : null;
    // alone from its first week to its last (and all of them in sight): one cell
    if (one && one.weekFrom === w && one.weekTo! > w) {
      let span = 1;
      while (i + span < weeks.length && weeks[i + span] === w + span && weeks[i + span] <= one.weekTo! && at(weeks[i + span]).length === 1) span++;
      out.push({ week: w, span, list: [one] });
      i += span - 1;
    } else out.push({ week: w, span: 1, list: here });
  }
  return out;
}

/**
 * A finger on the table moves the table, not the page around it: what scrolls inside never carries on into
 * the page (CSS overscroll-behavior), and a table that fits its height is only moved sideways - the up and
 * down of a sideways swipe no longer drags the page along with it.
 */
function useHeldScroll() {
  const ref = useRef<HTMLDivElement>(null);
  const [fitsY, setFitsY] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setFitsY(el.scrollHeight <= el.clientHeight + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, []);
  return { ref, fitsY };
}

function MainTable({ mode, onOpenCadet, onAdd, onFocus, onSaveProfile }: { mode: PlanMode; onOpenCadet: (id: number) => void; onAdd: (d: PlacementDraft) => void; onFocus: (id: number) => void; onSaveProfile: (c: TakpatzCadet, patch: Record<string, unknown>) => Promise<unknown> }) {
  const b = useBoard();
  const { view, filters } = b;
  const held = useHeldScroll();
  const narrow = useMedia('(max-width: 760px)');
  const [widths, setWidths] = useState<Record<string, number>>(readWidths);
  const onWidth = (key: ColKey, w: number | null) =>
    setWidths((cur) => {
      const next = { ...cur };
      if (w === null) delete next[key];
      else next[key] = Math.round(w);
      keepWidths(next);
      return next;
    });
  const weeks = view.weeks.filter((w) => filters.week === null || w.n === filters.week);
  const cadets = view.cadets.filter((c) => b.shownCadets.has(c.id));
  const aside = b.placements.some((p) => p.weekFrom === null && b.shownCadets.has(p.cadetId) && shownBy(b, p));
  const w = (key: ColKey, d: number) => widths[key] ?? d;
  const cols: Col[] = [
    { key: 'third1', title: 'שליש', width: w('third1', narrow ? 76 : 88) },
    { key: 'third2', title: 'שליש עדכני', width: w('third2', narrow ? 84 : 98) },
    { key: 'name', title: 'שם הצוער', width: w('name', narrow ? 104 : 132) },
    ...(mode === 'weeks'
      ? []
      : ([
          { key: 'goal1', title: 'יעד אישי 1', width: w('goal1', 170) },
          { key: 'goal2', title: 'יעד אישי 2', width: w('goal2', 170) },
          { key: 'goal3', title: 'יעד אישי 3', width: w('goal3', 170) },
          { key: 'ideas', title: 'רעיונות ומחשבות', width: w('ideas', 200) },
        ] as Col[])),
    ...(mode === 'goals'
      ? []
      : weeks.map(
          (wk): Col => ({
            key: `w${wk.n}`,
            title: (
              <>
                <span className="tk-wk-n">שבוע {wk.label}</span>
                <span className="tk-wk-t">{wk.title}</span>
              </>
            ),
            width: w(`w${wk.n}`, wk.label.includes('-') ? 132 : 122),
          }),
        )),
    ...(mode !== 'goals' && aside ? [{ key: 'aside' as ColKey, title: 'ללא שבוע', width: w('aside', 150) }] : []),
  ];
  // the sheet's frozen columns: the thirds and the name (on a phone, the name alone)
  const frozen: ColKey[] = narrow ? ['name'] : ['third1', 'third2', 'name'];
  const offset = new Map<ColKey, number>();
  {
    let x = 0;
    for (const c of cols) {
      if (!frozen.includes(c.key)) {
        if (!narrow) break;
        continue;
      }
      offset.set(c.key, narrow ? 0 : x);
      x += c.width;
    }
  }
  const total = cols.reduce((s, c) => s + c.width, 0);
  const sticky = (key: ColKey): CSSProperties | undefined => (offset.has(key) ? { insetInlineStart: offset.get(key) } : undefined);
  const frozenClass = (key: ColKey) => (offset.has(key) ? ` tk-frz${key === 'name' ? ' tk-frz-last' : ''}` : '');
  const carrying = b.drag?.payload.kind === 'placement' ? b.drag.payload : null;
  const pickedPlacement = b.picked?.kind === 'placement' ? b.picked : null;

  return (
    <div ref={held.ref} className={`tk-scroll tk-main-scroll${held.fitsY ? ' fits-y' : ''}`} tabIndex={0} role="region" aria-label="תקפ״צ - הצוערים והשבועות">
      <table className="tk-main" style={{ width: total }}>
        <colgroup>
          {cols.map((c) => (
            <col key={c.key} style={{ width: c.width }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {cols.map((c) => (
              <th key={c.key} scope="col" className={`tk-mh${c.key.startsWith('w') ? ' is-week' : ''}${frozenClass(c.key)}`} style={sticky(c.key)}>
                <span className="tk-mh-text">{c.title}</span>
                <Resizer col={c} onWidth={onWidth} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cadets.map((c) => {
            const mine = b.placements.filter((p) => p.cadetId === c.id && shownBy(b, p));
            const focus = b.focus === c.id;
            return (
              <tr key={c.id} className={focus ? 'is-focus' : b.focus !== null ? 'is-dim' : undefined}>
                {cols.map((col) => {
                  const k = col.key;
                  if (k === 'third1' || k === 'third2') {
                    const field = k === 'third1' ? 'firstThird' : 'third';
                    return (
                      <td key={k} className={`tk-mc tk-mc-third${frozenClass(k)}`} style={{ ...sticky(k), '--opt': optionOf(view.thirdOptions, c[field])?.color } as CSSProperties}>
                        <OptionSelect options={view.thirdOptions} value={c[field]} label={`${k === 'third1' ? 'שליש' : 'שליש עדכני'} של ${c.name}`} disabled={b.readOnly} cell onChange={(v) => void onSaveProfile(c, { [field]: v })} />
                      </td>
                    );
                  }
                  if (k === 'name')
                    return (
                      <th key={k} scope="row" className={`tk-mc tk-mc-name${frozenClass(k)}`} style={sticky(k)}>
                        <button type="button" className={`tk-name-btn${focus ? ' is-focus' : ''}`} aria-pressed={focus} onClick={() => onFocus(c.id)} title="הדגשת כל השיבוצים של הצוער">
                          {c.name}
                        </button>
                        <button type="button" className="tk-name-open" onClick={() => onOpenCadet(c.id)} aria-label={`כרטיס התקפ״צ של ${c.name}`}>
                          <Icon name="goto" size={13} />
                        </button>
                      </th>
                    );
                  if (k === 'goal1' || k === 'goal2' || k === 'goal3') {
                    const i = Number(k.slice(4)) - 1;
                    return (
                      <td key={k} className="tk-mc tk-mc-text">
                        <EditCell value={c.goals[i]} label={`יעד אישי ${i + 1} של ${c.name}`} disabled={b.readOnly} placeholder="" onSave={(v) => onSaveProfile(c, { goals: c.goals.map((x, j) => (j === i ? v : x)) })} />
                      </td>
                    );
                  }
                  if (k === 'ideas')
                    return (
                      <td key={k} className="tk-mc tk-mc-text">
                        <EditCell value={c.ideas} label={`רעיונות ומחשבות על ${c.name}`} disabled={b.readOnly} placeholder="" onSave={(v) => onSaveProfile(c, { ideas: v })} />
                      </td>
                    );
                  return null;
                })}
                {mode !== 'goals' &&
                  weekCells(
                    mine,
                    weeks.map((x) => x.n),
                  ).map((cell) => {
                    const key = `week:${c.id}:${cell.week}`;
                    // a placement carried (or picked) goes to any cadet's week: another row moves it to that cadet
                    const takes = !!carrying || !!pickedPlacement;
                    return (
                      <td
                        key={cell.week}
                        colSpan={cell.span}
                        className={`tk-mc tk-mc-week${cell.list.length ? ' has-pl' : ''}${takes ? ' is-target' : ''}${b.drag?.over === key ? ' is-over' : ''}`}
                        data-drop="week"
                        data-cadet={c.id}
                        data-week={cell.week}
                        onClick={() => {
                          if (b.readOnly || b.wasDrag()) return;
                          if (pickedPlacement) return b.tapWeek(c.id, cell.week);
                          if (!cell.list.length) onAdd({ board: 'main', cadetId: c.id, weekFrom: cell.week, weekTo: cell.week });
                        }}
                        aria-label={cell.list.length ? undefined : `שיבוץ ל${c.name} בשבוע ${cell.week}`}
                      >
                        {cell.list.map((p) => (
                          <Chip key={p.id} p={p} text={p.label} where="week" />
                        ))}
                      </td>
                    );
                  })}
                {/* beside the weeks: what is in no week (a role, an experience of no week) */}
                {mode !== 'goals' && aside && (
                  <td className="tk-mc tk-mc-week is-aside">
                    {mine
                      .filter((p) => p.weekFrom === null)
                      .map((p) => (
                        <Chip key={p.id} p={p} text={p.label} where="week" />
                      ))}
                  </td>
                )}
              </tr>
            );
          })}
          {!cadets.length && (
            <tr>
              <td colSpan={cols.length} className="tk-mc tk-none">
                אין צוערים שמתאימים לסינון.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

// ---------------- the floating panel of the team's cadets ----------------

const PANEL_KEY = 'kks.takpatz.panel';

function CadetPanel({ open, setOpen, onPick }: { open: boolean; setOpen: (o: boolean) => void; onPick: (id: number) => void }) {
  const b = useBoard();
  const [q, setQ] = useState('');
  const counts = useMemo(() => {
    const m = new Map<number, { all: number; final: number }>();
    for (const p of b.placements) {
      const x = m.get(p.cadetId) ?? { all: 0, final: 0 };
      x.all++;
      if (p.status === 'final') x.final++;
      m.set(p.cadetId, x);
    }
    return m;
  }, [b.placements]);
  const term = q.trim();
  const list = b.view.cadets.filter((c) => !term || c.name.includes(term));
  if (!open)
    return (
      <button type="button" className="tk-panel-tab no-print" onClick={() => setOpen(true)} aria-label="פתיחת פאנל הצוערים" title="צוערי הצוות - לגרירה לשיבוץ">
        <Icon name="users" size={18} />
        <span className="mono">{b.view.cadets.length}</span>
      </button>
    );
  return (
    <aside className="tk-panel no-print" aria-label="צוערי הצוות">
      <div className="tk-panel-head">
        <Icon name="users" size={16} />
        <b className="grow">צוערי {b.view.team.name}</b>
        <span className="count-pill">{b.view.cadets.length}</span>
        <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label="מזעור הפאנל">
          <Icon name="chevronLeft" size={16} />
        </button>
      </div>
      <input className="input tk-panel-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="חיפוש צוער" aria-label="חיפוש צוער" />
      <ul className="tk-panel-list">
        {list.map((c) => {
          const n = counts.get(c.id) ?? { all: 0, final: 0 };
          const dot = optionOf(b.view.thirdOptions, c.third ?? c.firstThird)?.color;
          const picked = b.picked?.kind === 'cadet' && b.picked.cadetId === c.id;
          return (
            <li key={c.id}>
              <span
                role="button"
                tabIndex={0}
                className={`tk-pchip${b.focus === c.id ? ' is-focus' : ''}${picked ? ' is-picked' : ''}${b.drag?.payload.kind === 'cadet' && b.drag.payload.cadetId === c.id ? ' is-lifted' : ''}`}
                onPointerDown={(e) => b.start(e, { kind: 'cadet', cadetId: c.id, label: c.name })}
                onClick={() => !b.wasDrag() && onPick(c.id)}
                onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onPick(c.id))}
                aria-pressed={picked}
                aria-label={`${c.name} - ${n.all} שיבוצים${n.final ? `, ${n.final} סופיים` : ''}`}
              >
                <span className="tk-pdot" style={{ background: dot ?? 'var(--line)' }} aria-hidden="true" />
                <span className="tk-pname">{c.name}</span>
                <span className={`tk-pcount${n.all ? '' : ' is-zero'}`} title={`${n.all} שיבוצים${n.final ? ` · ${n.final} סופיים` : ''}`}>
                  {n.all}
                  {n.final > 0 && <Icon name="check" size={10} />}
                </span>
              </span>
            </li>
          );
        })}
        {!list.length && <li className="tiny muted">לא נמצא צוער</li>}
      </ul>
      {!b.readOnly && <p className="tiny muted tk-panel-hint">גוררים צוער למשבצת - או מקישים עליו ואז על המשבצת. גרירה עם Alt או Ctrl משכפלת שיבוץ.</p>}
    </aside>
  );
}

// ---------------- a placement's menu ----------------

const STATUS_SHORT: Record<PlacementStatus, string> = { option: 'אופציה', planned: 'מתוכנן', final: 'סופי' };

function ChipMenu({
  p,
  at,
  onClose,
  onStatus,
  onPick,
  onMoveBy,
  onResize,
  onEdit,
  onRemove,
}: {
  p: TakpatzPlacement;
  at: { x: number; y: number };
  onClose: () => void;
  onStatus: (s: PlacementStatus) => void;
  onPick: (copy: boolean) => void;
  onMoveBy: (d: -1 | 1) => void;
  onResize: (d: -1 | 1) => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const b = useBoard();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const out = (e: globalThis.PointerEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('pointerdown', out, true);
    addEventListener('keydown', key);
    addEventListener('scroll', onClose, true);
    ref.current?.querySelector<HTMLElement>('button')?.focus();
    return () => {
      removeEventListener('pointerdown', out, true);
      removeEventListener('keydown', key);
      removeEventListener('scroll', onClose, true);
    };
  }, [onClose]);
  const siblings = p.catalogId ? inSlot(b.placements, p.catalogId) : [];
  const i = siblings.findIndex((x) => x.id === p.id);
  const left = Math.min(Math.max(8, at.x - 120), innerWidth - 256);
  const top = Math.min(at.y + 6, innerHeight - 330);
  return (
    <div ref={ref} className="tk-menu" role="menu" aria-label={`${b.names.get(p.cadetId)} - ${p.label}`} style={{ left, top }}>
      <div className="tk-menu-title">
        <b>{b.names.get(p.cadetId)}</b>{GAP}{p.label}
        <span className="tiny muted">{GAP}{weekRange(p.weekFrom, p.weekTo)}</span>
      </div>
      {!b.readOnly && (
        <>
          <div className="tk-menu-status" role="group" aria-label="סטטוס השיבוץ">
            {PLACEMENT_STATUSES.map((s) => (
              <button key={s} type="button" role="menuitemradio" aria-checked={p.status === s} className={`tk-mchip st-${s}${p.status === s ? ' is-on' : ''}`} style={{ '--cat-dark': CATEGORY_INFO[p.category].dark, '--cat-mid': CATEGORY_INFO[p.category].mid, '--cat-light': CATEGORY_INFO[p.category].light } as CSSProperties} onClick={() => onStatus(s)}>
                {s === 'final' && <Icon name="check" size={11} />}
                {STATUS_SHORT[s]}
              </button>
            ))}
          </div>
          <button type="button" role="menuitem" onClick={() => onPick(true)}>
            <Icon name="copy" size={14} /> שכפול לשיבוץ נוסף
          </button>
          <button type="button" role="menuitem" onClick={() => onPick(false)}>
            <Icon name="arrowRight" size={14} /> העברה למשבצת או לשבוע אחר
          </button>
          {siblings.length > 1 && (
            <div className="tk-menu-row">
              <button type="button" role="menuitem" disabled={i <= 0} onClick={() => onMoveBy(-1)}>
                <Icon name="arrowUp" size={14} /> קודם
              </button>
              <button type="button" role="menuitem" disabled={i >= siblings.length - 1} onClick={() => onMoveBy(1)}>
                <Icon name="arrowUp" size={14} className="tk-flip" /> אחר כך
              </button>
            </div>
          )}
          {p.weekFrom !== null && !isHalfRole(p.label) && (
            <div className="tk-menu-row">
              <button type="button" role="menuitem" disabled={p.weekTo! >= LAST_WEEK} onClick={() => onResize(1)}>
                <Icon name="plus" size={14} /> שבוע נוסף
              </button>
              <button type="button" role="menuitem" disabled={p.weekTo === p.weekFrom} onClick={() => onResize(-1)}>
                <span aria-hidden="true" className="strong">-</span> שבוע פחות
              </button>
            </div>
          )}
          <button type="button" role="menuitem" onClick={onEdit}>
            <Icon name="edit" size={14} /> פרטים ושבועות
          </button>
          <button type="button" role="menuitem" className="is-danger" onClick={onRemove}>
            <Icon name="trash" size={14} /> הסרת השיבוץ
          </button>
        </>
      )}
    </div>
  );
}

// ---------------- the thirds' options (the commander's) ----------------

const PALETTE = ['#D9EAD3', '#D0E0E3', '#C9DAF8', '#D9D2E9', '#EAD1DC', '#FFF2CC', '#FCE5CD', '#F4CCCC', '#EA9999', '#B6D7A8', '#A4C2F4', '#EFEFEF'];

export function OptionsDialog({ options, onClose, onSaved }: { options: TakpatzOption[]; onClose: () => void; onSaved: () => void }) {
  const [list, setList] = useState(options.map((o) => ({ ...o })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (i: number, patch: Partial<TakpatzOption>) => setList((l) => l.map((o, j) => (j === i ? { ...o, ...patch } : o)));
  const move = (i: number, d: -1 | 1) =>
    setList((l) => {
      const next = [...l];
      const [x] = next.splice(i, 1);
      next.splice(i + d, 0, x);
      return next;
    });
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const gone = options.filter((o) => !list.some((n) => n.key === o.key));
      if (gone.length) {
        const use = await api.get<Record<string, number>>('/api/takpatz/options/third/use');
        const n = gone.reduce((s, o) => s + (use[o.key] ?? 0), 0);
        if (n && !(await ask({ title: 'להוציא אפשרות שבשימוש?', body: `${n} סימונים של צוערים (בכל הצוותים) יחזרו לריק: ${gone.map((o) => o.label).join(', ')}.`, confirm: 'שמירה', danger: true }))) {
          setBusy(false);
          return;
        }
      }
      await api.put('/api/takpatz/options/third', { options: list.map((o) => ({ key: o.key || undefined, label: o.label, color: o.color, unset: o.unset })) });
      onSaved();
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title="אפשרויות השליש"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save()}>
            {busy ? 'שומר...' : 'שמירה'}
          </button>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            ביטול
          </button>
        </>
      }
    >
      <div className="col gap-12">
        <p className="small muted">האפשרויות של "שליש" ו"שליש עדכני" בכל הצוותים: השם, הצבע והסדר. אפשרות שמסומנת "עדיין לא" (כמו "טרם נקבע") לא נספרת כמיפוי.</p>
        <ol className="tk-opts">
          {list.map((o, i) => (
            <li key={o.key || `new-${i}`} className="tk-opts-row">
              <span className="tk-opt tk-opts-sample" style={{ '--opt': o.color } as CSSProperties}>
                {o.label || '...'}
              </span>
              <input className="input" value={o.label} maxLength={24} onChange={(e) => set(i, { label: e.target.value })} aria-label={`שם האפשרות ${i + 1}`} />
              <span className="tk-swatches" role="radiogroup" aria-label={`הצבע של ${o.label}`}>
                {PALETTE.map((c) => (
                  <button key={c} type="button" role="radio" aria-checked={o.color.toUpperCase() === c} className={`tk-swatch${o.color.toUpperCase() === c ? ' on' : ''}`} style={{ background: c }} onClick={() => set(i, { color: c })} aria-label={c} />
                ))}
              </span>
              <label className="check tiny">
                <input type="checkbox" checked={o.unset} onChange={(e) => set(i, { unset: e.target.checked })} />
                עדיין לא
              </label>
              <span className="tk-opts-tools">
                <button type="button" className="icon-btn" disabled={i === 0} onClick={() => move(i, -1)} aria-label="למעלה">
                  <Icon name="arrowUp" size={14} />
                </button>
                <button type="button" className="icon-btn" disabled={i === list.length - 1} onClick={() => move(i, 1)} aria-label="למטה">
                  <Icon name="arrowUp" size={14} className="tk-flip" />
                </button>
                <button type="button" className="icon-btn" disabled={list.length <= 1} onClick={() => setList((l) => l.filter((_, j) => j !== i))} aria-label={`הוצאת ${o.label}`}>
                  <Icon name="trash" size={14} />
                </button>
              </span>
            </li>
          ))}
        </ol>
        {list.length < 12 && (
          <button type="button" className="btn btn-sm" onClick={() => setList((l) => [...l, { key: '', label: '', color: '#EFEFEF', unset: false }])}>
            <Icon name="plus" size={14} /> אפשרות נוספת
          </button>
        )}
        <ErrorBox error={error} />
      </div>
    </Modal>
  );
}

// ---------------- the board ----------------

interface UndoStep {
  label: string;
  run: () => Promise<unknown>;
}

export function PlanBoard({
  view,
  mutate,
  reload,
  mode,
  onOpenCadet,
  onAdd,
  onEdit,
  onSaveProfile,
}: {
  view: TakpatzTeamView;
  mutate: Mutate;
  reload: () => Promise<void>;
  mode: PlanMode;
  onOpenCadet: (id: number) => void;
  onAdd: (d: PlacementDraft) => void;
  onEdit: (p: TakpatzPlacement) => void;
  onSaveProfile: (c: TakpatzCadet, patch: Record<string, unknown>) => Promise<unknown>;
}) {
  const toast = useToast();
  const readOnly = !!view.source;
  const [placements, setPlacements] = useState(() => view.placements.filter((p) => p.board === 'main'));
  useEffect(() => {
    setPlacements(view.placements.filter((p) => p.board === 'main'));
  }, [view.placements]);
  const names = useMemo(() => new Map(view.cadets.map((c) => [c.id, c.name])), [view.cadets]);
  const clashes = useMemo(() => weekClashes(placements), [placements]);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [focus, setFocus] = useState<number | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [menu, setMenu] = useState<{ id: number; x: number; y: number } | null>(null);
  const [managing, setManaging] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  // open unless closed before - on a phone, closed unless opened before (it covers half the screen there)
  const [panelOpen, setPanelOpenState] = useState(() => {
    const phone = matchMedia('(max-width: 860px)').matches;
    try {
      const kept = localStorage.getItem(PANEL_KEY);
      return kept ? kept === 'open' : !phone;
    } catch {
      return !phone;
    }
  });
  const setPanelOpen = (o: boolean) => {
    setPanelOpenState(o);
    try {
      localStorage.setItem(PANEL_KEY, o ? 'open' : 'min');
    } catch {
      /* kept for the visit */
    }
  };
  const root = useRef<HTMLDivElement>(null);
  /** over the whole screen: the browser's own (native), or over the page */
  const [full, setFull] = useState(false);
  const [native, setNative] = useState(false);
  const undo = useRef<UndoStep[]>([]);
  const [undoCount, setUndoCount] = useState(0);
  const pushUndo = (step: UndoStep) => {
    undo.current = [...undo.current.slice(-49), step];
    setUndoCount(undo.current.length);
  };

  /** a change: saved (the screen shows it at once), and if it fails, what the server holds comes back */
  const save = useCallback(
    async <T,>(fn: () => Promise<T>): Promise<T | null> => {
      let out: T | null = null;
      const ok = await mutate(async () => {
        out = await fn();
      });
      if (!ok) void reload();
      return ok ? out : null;
    },
    [mutate, reload],
  );

  const shownCadets = useMemo(
    () => new Set(view.cadets.filter((c) => (filters.cadet === null || c.id === filters.cadet) && (filters.third === null || c.third === filters.third || c.firstThird === filters.third)).map((c) => c.id)),
    [view.cadets, filters.cadet, filters.third],
  );

  const slotOf = (id: number) => view.catalog.find((x) => x.id === id);
  const warnClashes = (cadetId: number, clashList: string[]) => {
    if (clashList.length) toast({ title: `${names.get(cadetId)} כבר משובץ באותו שבוע`, body: clashList.join(' · '), tone: 'orange' });
  };

  // ---- the moves ----

  const assign = async (cadetId: number, slotId: number, beforeId: number | null, status: PlacementStatus = 'option') => {
    const slot = slotOf(slotId);
    if (!slot) return;
    const temp: TakpatzPlacement = {
      id: -Date.now(),
      cadetId,
      board: 'main',
      category: slotCategory(slot.kind),
      catalogId: slot.id,
      label: slot.name,
      weekFrom: slotWeeks(slot)[0],
      weekTo: slotWeeks(slot)[1],
      span: 1,
      notes: '',
      status,
      slotSort: beforeId ? (placements.find((p) => p.id === beforeId)?.slotSort ?? 0) - 0.5 : 1e6,
      updatedAt: new Date().toISOString(),
      updatedByName: null,
    };
    setPlacements((l) => [...l, temp]);
    const res = await save(() => api.post<{ placement: TakpatzPlacement; clashes: string[] }>('/api/takpatz/slots/assign', { cadetId, catalogId: slotId, beforeId, status }));
    if (!res) return;
    warnClashes(cadetId, res.clashes);
    const id = res.placement.id;
    pushUndo({ label: `שיבוץ ${names.get(cadetId)} ב${slot.name}`, run: () => api.del(`/api/takpatz/placements/${id}`) });
  };

  const moveTo = async (p: TakpatzPlacement, slotId: number, beforeId: number | null) => {
    const slot = slotOf(slotId);
    if (!slot || beforeId === p.id) return;
    const back = p.catalogId;
    const otherFinal = back !== slotId && p.status === 'final' ? inSlot(placements, slotId).find((candidate) => candidate.status === 'final') : undefined;
    if (otherFinal && !(await ask({
      title: `להחליף את השיבוץ הסופי ב״${slot.name}״?`,
      body: `${names.get(p.cadetId)} יחליף את ${names.get(otherFinal.cadetId)}, שיחזור לשיבוץ מתוכנן.`,
      confirm: 'העברה והחלפה',
    }))) return;
    const oldSiblings = back ? inSlot(placements, back) : [];
    const after = oldSiblings[oldSiblings.findIndex((x) => x.id === p.id) + 1]?.id ?? null;
    setPlacements((l) =>
      l.map((x) =>
        x.id === p.id
          ? {
              ...x,
              catalogId: slot.id,
              label: slot.id === back ? x.label : slot.name,
              category: slotCategory(slot.kind),
              weekFrom: slot.id === back ? x.weekFrom : slotWeeks(slot)[0],
              weekTo: slot.id === back ? x.weekTo : slotWeeks(slot)[1],
              slotSort: beforeId ? (l.find((y) => y.id === beforeId)?.slotSort ?? 0) - 0.5 : 1e6,
            }
          : x,
      ),
    );
    const res = await save(() => api.put<{ clashes: string[]; demotedId: number | null }>(`/api/takpatz/placements/${p.id}/slot`, { catalogId: slotId, beforeId, replaceFinalId: otherFinal?.id }));
    if (!res) return;
    warnClashes(p.cadetId, res.clashes);
    if (back)
      pushUndo({
        label: `העברת ${names.get(p.cadetId)}`,
        run: async () => {
          await api.put(`/api/takpatz/placements/${p.id}/slot`, { catalogId: back, beforeId: after, restoreFinalId: res.demotedId ?? undefined });
          // its weeks as they were, where it had its own
          if (back !== slotId) await api.patch(`/api/takpatz/placements/${p.id}`, { weekFrom: p.weekFrom, weekTo: p.weekTo });
        },
      });
    else pushUndo({
      label: `העברת ${names.get(p.cadetId)}`,
      run: async () => {
        await api.patch(`/api/takpatz/placements/${p.id}`, { catalogId: null, category: p.category, label: p.label, weekFrom: p.weekFrom, weekTo: p.weekTo });
        if (res.demotedId) await api.put(`/api/takpatz/placements/${res.demotedId}/status`, { status: 'final' });
      },
    });
  };

  /** to a week - of the same cadet, or of another (the placement becomes theirs); a role of a half takes the whole
   * half of the week it is dropped in (and the role's slot of that half, where the catalog has one) */
  const toWeek = async (p: TakpatzPlacement, week: number, cadetId = p.cadetId) => {
    const last = view.weeks[view.weeks.length - 1].n;
    let from: number;
    let to: number;
    const slot = p.catalogId ? view.catalog.find((x) => x.id === p.catalogId) : undefined;
    if (isHalfRole(p.label) || (slot && isHalfSlot(slot))) [from, to] = halfSpan(week);
    else {
      const len = p.weekFrom !== null ? p.weekTo! - p.weekFrom : 0;
      from = Math.min(week, last - len);
      to = from + len;
    }
    const halfNow = halfOfWeek(from);
    // "סמפ א" dropped in the second half: "סמפ ב"
    const twin =
      slot && isHalfSlot(slot) && halfNow && slot.half !== halfNow
        ? view.catalog.find((x) => x.half === halfNow && x.kind === slot.kind && baseName(x.name) === baseName(slot.name))
        : undefined;
    if (from === p.weekFrom && to === p.weekTo && cadetId === p.cadetId) return;
    const patch = { weekFrom: from, weekTo: to, ...(cadetId !== p.cadetId ? { cadetId } : {}), ...(twin ? { catalogId: twin.id, label: p.label === slot!.name ? twin.name : p.label } : {}) };
    setPlacements((l) => l.map((x) => (x.id === p.id ? { ...x, ...patch } : x)));
    const ok = await save(() => api.patch(`/api/takpatz/placements/${p.id}`, patch));
    if (ok === null) return;
    const others = placements.filter((x) => x.id !== p.id && x.cadetId === cadetId && x.weekFrom !== null && x.weekFrom <= to && from <= x.weekTo!);
    warnClashes(
      cadetId,
      others.map((o) => `${o.label} (${weekRange(o.weekFrom, o.weekTo)})`),
    );
    const moved = cadetId !== p.cadetId;
    if (moved) toast({ title: `"${p.label}" עבר מ${names.get(p.cadetId)} ל${names.get(cadetId)}`, tone: 'green' });
    pushUndo({
      label: moved ? `העברת "${p.label}" ל${names.get(cadetId)}` : `העברת "${p.label}" לשבוע אחר`,
      run: () => api.patch(`/api/takpatz/placements/${p.id}`, { cadetId: p.cadetId, weekFrom: p.weekFrom, weekTo: p.weekTo, ...(twin ? { catalogId: p.catalogId, label: p.label } : {}) }),
    });
  };

  /** an experience of a few weeks: a week more, or a week less, at its end */
  const resize = async (p: TakpatzPlacement, d: -1 | 1) => {
    setMenu(null);
    if (p.weekFrom === null || p.weekTo === null) return;
    const last = view.weeks[view.weeks.length - 1].n;
    const to = Math.min(last, Math.max(p.weekFrom, p.weekTo + d));
    if (to === p.weekTo) return;
    setPlacements((l) => l.map((x) => (x.id === p.id ? { ...x, weekTo: to } : x)));
    const ok = await save(() => api.patch(`/api/takpatz/placements/${p.id}`, { weekTo: to }));
    if (ok === null) return;
    pushUndo({ label: `${d > 0 ? 'הארכת' : 'קיצור'} "${p.label}"`, run: () => api.patch(`/api/takpatz/placements/${p.id}`, { weekTo: p.weekTo }) });
  };

  const remove = async (p: TakpatzPlacement) => {
    setMenu(null);
    setPlacements((l) => l.filter((x) => x.id !== p.id));
    const removed = await save(() => api.del<{ undoId: number }>(`/api/takpatz/placements/${p.id}?undo=1`));
    if (!removed) return;
    pushUndo({
      label: `הסרת ${names.get(p.cadetId)} מ${p.label}`,
      run: () => api.post(`/api/takpatz/teams/${view.team.id}/restore-placement/${removed.undoId}`),
    });
  };

  const setStatus = async (p: TakpatzPlacement, status: PlacementStatus) => {
    setMenu(null);
    if (status === p.status) return;
    let replaceFinal = false;
    if (status === 'final' && p.catalogId) {
      const other = inSlot(placements, p.catalogId).filter((x) => x.id !== p.id && x.status === 'final');
      if (other.length) {
        if (!(await ask({ title: `להחליף את השיבוץ הסופי ב"${p.label}"?`, body: `${other.map((o) => names.get(o.cadetId)).join(', ')} משובץ שם סופית. ${names.get(p.cadetId)} יהיה הסופי, והקודם יחזור לשיבוץ מתוכנן.`, confirm: 'החלפה' }))) return;
        replaceFinal = true;
      }
    }
    setPlacements((l) => l.map((x) => (x.id === p.id ? { ...x, status } : replaceFinal && x.catalogId === p.catalogId && x.status === 'final' ? { ...x, status: 'planned' } : x)));
    const res = await save(() => api.put<{ placement: TakpatzPlacement; demoted: number[] }>(`/api/takpatz/placements/${p.id}/status`, { status, replaceFinal }));
    if (!res) return;
    const was = p.status;
    pushUndo({
      label: `${STATUS_NAMES[status]} ל${names.get(p.cadetId)}`,
      run: async () => {
        await api.put(`/api/takpatz/placements/${p.id}/status`, { status: was });
        for (const d of res.demoted) await api.put(`/api/takpatz/placements/${d}/status`, { status: 'final', replaceFinal: true });
      },
    });
  };

  const moveBy = async (p: TakpatzPlacement, d: -1 | 1) => {
    setMenu(null);
    if (!p.catalogId) return;
    const list = inSlot(placements, p.catalogId);
    const i = list.findIndex((x) => x.id === p.id);
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    // before the one now two places down, or last
    const before = d < 0 ? list[j].id : (list[j + 1]?.id ?? null);
    await moveTo(p, p.catalogId, before);
  };

  const undoLast = useCallback(async () => {
    const step = undo.current.pop();
    setUndoCount(undo.current.length);
    if (!step) return;
    const ok = await mutate(step.run);
    if (ok) toast({ title: `בוטל: ${step.label}`, tone: 'gray' });
    else void reload();
  }, [mutate, reload, toast]);

  // ---- dropping and tapping ----

  const onDrop = (payload: Payload, t: Target, copy: boolean) => {
    if (readOnly) return;
    if (payload.kind === 'cadet') {
      if (t.kind === 'slot') void assign(payload.cadetId, t.slotId, t.beforeId);
      return;
    }
    const p = placements.find((x) => x.id === payload.id);
    if (!p) return;
    if (t.kind === 'week') void toWeek(p, t.week, t.cadetId);
    else if (copy) void assign(p.cadetId, t.slotId, t.beforeId, 'option');
    else void moveTo(p, t.slotId, t.beforeId);
  };
  const { drag, start, ghostRef, wasDrag } = useBoardDrag(onDrop, !readOnly);

  const tapSlot = (slotId: number) => {
    const pk = picked;
    if (!pk) return;
    setPicked(null);
    if (pk.kind === 'cadet') void assign(pk.cadetId, slotId, null);
    else {
      const p = placements.find((x) => x.id === pk.id);
      if (!p) return;
      if (pk.copy) void assign(p.cadetId, slotId, null, 'option');
      else void moveTo(p, slotId, null);
    }
  };
  const tapWeek = (cadetId: number, week: number) => {
    const pk = picked;
    if (pk?.kind !== 'placement') return;
    setPicked(null);
    const p = placements.find((x) => x.id === pk.id);
    if (p) void toWeek(p, week, cadetId);
  };

  // Escape lets go of what was picked; Ctrl+Z takes the last change back (not while typing)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable="true"]');
      if (e.key === 'Escape' && picked) {
        setPicked(null);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !typing && undo.current.length) {
        e.preventDefault();
        void undoLast();
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [picked, undoLast]);

  // the board over the whole screen: the browser's full screen where there is one, else over the page
  useEffect(() => {
    const on = () => {
      const is = !!root.current && document.fullscreenElement === root.current;
      setNative(is);
      setFull(is);
    };
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  const toggleFull = async () => {
    const el = root.current;
    if (!el) return;
    if (document.fullscreenElement) return void (await document.exitFullscreen().catch(() => undefined));
    if (full) return setFull(false);
    if (el.requestFullscreen) {
      try {
        await el.requestFullscreen();
        return;
      } catch {
        /* not allowed here: over the page */
      }
    }
    setFull(true);
  };
  // the page leaves the open panel its room (its head and numbers too, not the board alone)
  useEffect(() => {
    const on = panelOpen && !full;
    document.body.classList.toggle('has-tk-panel', on);
    return () => document.body.classList.remove('has-tk-panel');
  }, [panelOpen, full]);
  // what floats (the panel, the carried chip, a menu) is out of the page's flow - a moving page under it would
  // carry it along: in the board while it fills the browser's full screen, else at the page's top
  const floating = (node: ReactNode) => (native && root.current ? createPortal(node, root.current) : createPortal(node, document.body));

  const ctx: BoardCtx = {
    view,
    placements,
    names,
    clashes,
    readOnly,
    drag,
    start,
    wasDrag,
    focus,
    picked,
    filters,
    shownCadets,
    openMenu: (p, el) => {
      const r = el.getBoundingClientRect();
      setMenu({ id: p.id, x: r.left + r.width / 2, y: r.bottom });
    },
    remove: (p) => void remove(p),
    tapSlot,
    tapWeek,
  };
  const menuP = menu ? placements.find((p) => p.id === menu.id) : undefined;
  const pickedName = picked ? names.get(picked.cadetId) : null;
  const setF = (patch: Partial<Filters>) => setFilters((f) => ({ ...f, ...patch }));
  const filtered = Object.values(filters).some((v) => v !== null);
  const onPickCadet = (id: number) => {
    if (readOnly) return setFocus((f) => (f === id ? null : id));
    setPicked((pk) => (pk?.kind === 'cadet' && pk.cadetId === id ? null : { kind: 'cadet', cadetId: id }));
    setFocus(id);
  };

  const board = (
    <BoardContext.Provider value={ctx}>
      <div ref={root} className={`tk-plan${panelOpen ? ' has-panel' : ''}${full ? ' is-full' : ''}${drag ? ' is-dragging' : ''}${focus !== null ? ' has-focus' : ''}`}>
        <div className="tk-plan-bar" role="toolbar" aria-label="סינון ופעולות">
          <Select fit className="select tk-filter" value={filters.cadet ?? ''} onChange={(e) => setF({ cadet: e.target.value ? Number(e.target.value) : null })} aria-label="סינון לפי צוער">
            <option value="">כל הצוערים</option>
            {view.cadets.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <Select fit className="select tk-filter" value={filters.third ?? ''} onChange={(e) => setF({ third: e.target.value || null })} aria-label="סינון לפי שליש">
            <option value="">כל השלישים</option>
            {view.thirdOptions.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
          </Select>
          <Select fit className="select tk-filter" value={filters.week ?? ''} onChange={(e) => setF({ week: e.target.value === '' ? null : Number(e.target.value) })} aria-label="סינון לפי שבוע">
            <option value="">כל השבועות</option>
            {view.weeks.map((w) => (
              <option key={w.n} value={w.n}>
                שבוע {w.label} - {w.title}
              </option>
            ))}
          </Select>
          <Select fit className="select tk-filter" value={filters.category ?? ''} onChange={(e) => setF({ category: (e.target.value || null) as TakpatzCategory | null })} aria-label="סינון לפי סוג התנסות">
            <option value="">כל הסוגים</option>
            {TAKPATZ_CATEGORIES.map((k) => (
              <option key={k} value={k}>
                {CATEGORY_INFO[k].label}
              </option>
            ))}
          </Select>
          <Select fit className="select tk-filter" value={filters.status ?? ''} onChange={(e) => setF({ status: (e.target.value || null) as PlacementStatus | null })} aria-label="סינון לפי סטטוס שיבוץ">
            <option value="">כל הסטטוסים</option>
            {PLACEMENT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_NAMES[s]}
              </option>
            ))}
          </Select>
          {filtered && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFilters(NO_FILTERS)}>
              <Icon name="x" size={13} /> ניקוי סינון
            </button>
          )}
          <span className="grow" />
          {focus !== null && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFocus(null)}>
              <Icon name="eye" size={13} /> בלי הדגשה
            </button>
          )}
          {!readOnly && (
            <button type="button" className="btn btn-sm" disabled={!undoCount} onClick={() => void undoLast()} title="ביטול הפעולה האחרונה (Ctrl+Z)">
              <Icon name="history" size={14} /> ביטול פעולה{undoCount ? ` (${undoCount})` : ''}
            </button>
          )}
          {view.canManageCatalog && (
            <>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOptionsOpen(true)}>
                <Icon name="settings" size={14} /> אפשרויות שליש
              </button>
              <button type="button" className={`btn btn-sm${managing ? ' btn-primary' : ' btn-ghost'}`} aria-pressed={managing} onClick={() => setManaging((m) => !m)}>
                <Icon name="edit" size={14} /> {managing ? 'סיום עריכת המאגר' : 'עריכת המאגר'}
              </button>
            </>
          )}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void toggleFull()} aria-pressed={full}>
            <Icon name="panel" size={14} /> {full ? 'יציאה ממסך מלא' : 'מסך מלא'}
          </button>
        </div>
        {picked && (
          <div className="tk-picked" role="status">
            <Icon name="hand" size={16} />
            <span className="grow">
              {picked.kind === 'cadet' ? (
                <>
                  <b>{pickedName}</b> נבחר - הקישו על משבצת כדי לשבץ.
                </>
              ) : (
                <>
                  <b>{pickedName}</b>{GAP}{placements.find((p) => p.id === picked.id)?.label} - הקישו על משבצת{picked.copy ? ' כדי לשכפל אליה' : ' או על שבוע בשורה שלו כדי להעביר'}.
                </>
              )}
            </span>
            <button type="button" className="btn btn-sm" onClick={() => setPicked(null)}>
              ביטול (Esc)
            </button>
          </div>
        )}
        <MainTable mode={mode} onOpenCadet={onOpenCadet} onAdd={onAdd} onFocus={(id) => setFocus((f) => (f === id ? null : id))} onSaveProfile={onSaveProfile} />
        <Halves managing={managing} mutate={mutate} />
        {floating(
          <BoardContext.Provider value={ctx}>
            <div className={`tk-float${panelOpen ? ' has-panel' : ''}`}>
              <CadetPanel open={panelOpen} setOpen={setPanelOpen} onPick={onPickCadet} />
              {/* what is carried: a chip that follows the pointer */}
              <div ref={ghostRef} className={`tk-ghost${drag ? ' is-on' : ''}`} aria-hidden="true">
                {drag?.payload.label}
              </div>
              {menuP && menu && (
                <ChipMenu
            p={menuP}
            at={menu}
            onClose={() => setMenu(null)}
            onStatus={(s) => void setStatus(menuP, s)}
            onPick={(copy) => {
              setMenu(null);
              setPicked({ kind: 'placement', id: menuP.id, cadetId: menuP.cadetId, copy });
              setFocus(menuP.cadetId);
            }}
            onMoveBy={(d) => void moveBy(menuP, d)}
            onResize={(d) => void resize(menuP, d)}
            onEdit={() => {
              setMenu(null);
              onEdit(menuP);
            }}
            onRemove={() => void remove(menuP)}
                />
              )}
            </div>
          </BoardContext.Provider>,
        )}
        {optionsOpen && <OptionsDialog options={view.thirdOptions} onClose={() => setOptionsOpen(false)} onSaved={() => void mutate(async () => undefined)} />}
      </div>
    </BoardContext.Provider>
  );
  // over the page (no full screen of the browser here): the board itself leaves the page's flow
  return full && !native ? createPortal(board, document.body) : board;
}
