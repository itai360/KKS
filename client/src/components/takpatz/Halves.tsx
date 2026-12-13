// Under the takpatz, as the course's sheet "תכנון התנסויות צוותיות" lays it out: each half (חציון א', חציון ב')
// in its kinds - רוחב פלוגתי, רוחב צוותי, פיקודי - צוות, הדרכתי - צוות, הדרכתי - פלוגתי - a title in the kind's dark
// shade, the experiences in its middle one, and under each the place the cadets go, in its light one; beside them
// the broad roles of each half ("רוחב חציון א'"). Every experience and role is a slot: cadets are carried into it
// (or tapped in), as many as weighed, in an order. The commander keeps the catalog from here: names, weeks, more.
// Each half folds to its title (and its broad roles with it), remembered on this device, so the page is not one
// long list.

import { useState, type CSSProperties } from 'react';
import {
  CATEGORY_INFO,
  HALF_LABELS,
  PLACEMENT_STATUSES,
  STATUS_NAMES,
  TAKPATZ_CATEGORIES,
  TAKPATZ_HALVES,
  TAKPATZ_WEEKS,
  weekName,
  weekRange,
  isHalfRole,
  type CatalogKind,
  type TakpatzCatalogItem,
  type TakpatzHalf,
} from '@shared/takpatz';
import { ask } from '../Confirm';
import { Icon } from '../Icon';
import { Select } from '../ui';
import { api } from '../../lib/api';
import { Chip, inSlot, useBoard } from './boardCtx';
import { catStyle, EditCell } from './common';

type Mutate = (fn: () => Promise<unknown>) => Promise<boolean>;

/** the sheet's title of a block: the second half's instruction is "צוותי" */
const blockTitle = (h: TakpatzHalf, k: (typeof TAKPATZ_CATEGORIES)[number]) => (h === 2 && k === 'instruct_team' ? 'הדרכתי - צוותי' : CATEGORY_INFO[k].label);

function AddItem({ half, kind, mutate }: { half: TakpatzHalf; kind: CatalogKind; mutate: Mutate }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  if (!open)
    return (
      <button type="button" className="tk-slot tk-slot-add" onClick={() => setOpen(true)}>
        <Icon name="plus" size={14} /> הוספה
      </button>
    );
  const save = async () => {
    if (!name.trim()) return setOpen(false);
    if (await mutate(() => api.post('/api/takpatz/catalog', { half, kind, name: name.trim() }))) {
      setName('');
      setOpen(false);
    }
  };
  return (
    <form
      className="tk-slot tk-slot-add is-open"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <input className="input" autoFocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="שם" aria-label="שם ההתנסות החדשה" onKeyDown={(e) => e.key === 'Escape' && setOpen(false)} />
      <button type="submit" className="btn btn-primary btn-sm">
        הוספה
      </button>
    </form>
  );
}

/** one experience or role: its name (and week), the team's note on it, and the place its candidates go */
function Slot({ item, managing, mutate, row }: { item: TakpatzCatalogItem; managing: boolean; mutate: Mutate; row?: boolean }) {
  const b = useBoard();
  const list = inSlot(b.placements, item.id);
  const key = `slot:${item.id}`;
  const carrying = !!b.drag;
  const final = list.find((p) => p.status === 'final');
  const note = b.view.slotNotes[item.id] ?? '';
  const rename = (name: string) => (name && name !== item.name ? mutate(() => api.patch(`/api/takpatz/catalog/${item.id}`, { name })) : Promise.resolve(true));
  const remove = async () => {
    if (!(await ask({ title: `להוציא את "${item.name}" מהמאגר?`, body: list.length ? 'השיבוצים שבו נשארים בתכנון, בשמם.' : 'הוא לא יופיע יותר, לאף צוות.', confirm: 'הוצאה מהמאגר', danger: true }))) return;
    await mutate(() => api.del(`/api/takpatz/catalog/${item.id}`));
  };
  const setWeek = (v: string) => mutate(() => api.patch(`/api/takpatz/catalog/${item.id}`, { week: v === '' ? null : Number(v) }));
  // an experience of a few weeks: up to which week (the same week - one week)
  const setWeekTo = (v: string) => mutate(() => api.patch(`/api/takpatz/catalog/${item.id}`, { weekTo: v === '' ? null : Number(v) }));
  const spans = item.kind !== 'role' && !isHalfRole(item.name);
  const saveNote = (v: string) => mutate(() => api.put(`/api/takpatz/teams/${b.view.team.id}/slot-notes/${item.id}`, { note: v }));
  const body = (
    <div
      className={`tk-slot-body${carrying ? ' is-target' : ''}${b.drag?.over === key ? ' is-over' : ''}${b.picked ? ' is-pickable' : ''}`}
      data-drop="slot"
      data-slot={item.id}
      role={b.picked ? 'button' : undefined}
      tabIndex={b.picked ? 0 : undefined}
      aria-label={b.picked ? `שיבוץ ב${item.name}` : undefined}
      onClick={() => b.picked && b.tapSlot(item.id)}
      onKeyDown={(e) => b.picked && (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), b.tapSlot(item.id))}
    >
      {list.map((p) => (
        <Chip key={p.id} p={p} text={b.names.get(p.cadetId) ?? ''} where="slot" />
      ))}
      {!list.length && <span className="tk-slot-empty">{b.readOnly ? '-' : b.picked ? 'הקשה לשיבוץ כאן' : 'גררו לכאן'}</span>}
    </div>
  );
  return (
    <div className={`tk-slot${row ? ' is-row' : ''}${final ? ' has-final' : ''}`}>
      <div className="tk-slot-head">
        <span className="tk-slot-name">
          {managing ? <EditCell value={item.name} label={`שם ${item.name}`} multiline={false} onSave={rename} /> : item.name}
        </span>
        {managing && item.kind !== 'role' ? (
          <Select fit className="select tk-slot-weekpick" value={item.week ?? ''} onChange={(e) => void setWeek(e.target.value)} aria-label={`השבוע של ${item.name}`}>
            <option value="">ללא שבוע</option>
            {TAKPATZ_WEEKS.map((w) => (
              <option key={w.n} value={w.n}>
                {weekName(w.n)}
              </option>
            ))}
          </Select>
        ) : (
          item.week !== null && (
            <span className="tk-slot-week" title="משובץ כאן - משובץ גם בשבועות האלה בתקפ״צ">
              {weekRange(item.week, item.weekTo ?? item.week)}
            </span>
          )
        )}
        {managing && spans && item.week !== null && (
          <Select fit className="select tk-slot-weekpick" value={item.weekTo ?? ''} onChange={(e) => void setWeekTo(e.target.value)} aria-label={`עד איזה שבוע ${item.name}`}>
            <option value="">שבוע אחד</option>
            {TAKPATZ_WEEKS.filter((w) => w.n > item.week!).map((w) => (
              <option key={w.n} value={w.n}>
                עד {weekName(w.n)}
              </option>
            ))}
          </Select>
        )}
        {managing && (
          <button type="button" className="icon-btn" onClick={() => void remove()} aria-label={`הוצאת ${item.name} מהמאגר`}>
            <Icon name="trash" size={13} />
          </button>
        )}
      </div>
      {body}
      {!b.readOnly && !row && <EditCell value={note} label={`הערה ל${item.name}`} placeholder="+ הערה" multiline={false} className="tk-slot-note" onSave={saveNote} />}
      {b.readOnly && note && <div className="tk-slot-note tiny">{note}</div>}
    </div>
  );
}

const FOLDED_KEY = 'kks.takpatz.folded';
function readFolded(): TakpatzHalf[] {
  try {
    const v = JSON.parse(localStorage.getItem(FOLDED_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? TAKPATZ_HALVES.filter((h) => v.includes(h)) : [];
  } catch {
    return [];
  }
}
function keepFolded(v: TakpatzHalf[]) {
  try {
    localStorage.setItem(FOLDED_KEY, JSON.stringify(v));
  } catch {
    /* a private window: folded for the visit */
  }
}

export function Halves({ managing, mutate }: { managing: boolean; mutate: Mutate }) {
  const b = useBoard();
  const { view, filters } = b;
  const [folded, setFolded] = useState<TakpatzHalf[]>(readFolded);
  const fold = (h: TakpatzHalf) =>
    setFolded((cur) => {
      const next = cur.includes(h) ? cur.filter((x) => x !== h) : [...cur, h];
      keepFolded(next);
      return next;
    });
  const isOpen = (h: TakpatzHalf) => !folded.includes(h);
  // the week's filter: the experiences of that week alone
  const shown = (x: TakpatzCatalogItem) => filters.week === null || (x.week !== null && x.week <= filters.week && filters.week <= (x.weekTo ?? x.week));
  const roles = (h: TakpatzHalf) => view.catalog.filter((x) => x.half === h && x.kind === 'role');
  // a folded half still says how many are placed in it
  const halfOf = new Map(view.catalog.map((x) => [x.id, x.half]));
  const placedIn = (h: TakpatzHalf) => b.placements.filter((p) => p.catalogId !== null && halfOf.get(p.catalogId) === h).length;
  const openHalves = TAKPATZ_HALVES.filter(isOpen);
  return (
    <section className="tk-halves2" aria-label="תכנון התנסויות צוותיות">
      {TAKPATZ_HALVES.map((h) => (
        <div key={h} className={`tk-hcol${isOpen(h) ? '' : ' is-folded'}`} aria-label={HALF_LABELS[h]}>
          <h3 className="tk-hhead">
            <button type="button" className="tk-hhead-btn" aria-expanded={isOpen(h)} onClick={() => fold(h)}>
              <span>{HALF_LABELS[h]}</span>
              {!isOpen(h) && <span className="tk-hhead-count">{placedIn(h)} שיבוצים</span>}
              <Icon name="chevronDown" size={16} className="tk-hhead-chev" />
            </button>
          </h3>
          {isOpen(h) && TAKPATZ_CATEGORIES.map((k) => {
            if (filters.category && filters.category !== k) return null;
            const items = view.catalog.filter((x) => x.half === h && x.kind === k && shown(x));
            if (!items.length && !managing) return null;
            return (
              <div key={k} className="tk-hblock" style={catStyle(k) as CSSProperties}>
                <div className="tk-hblock-title">{blockTitle(h, k)}</div>
                <div className="tk-slots">
                  {items.map((item) => (
                    <Slot key={item.id} item={item} managing={managing} mutate={mutate} />
                  ))}
                  {managing && <AddItem half={h} kind={k} mutate={mutate} />}
                </div>
              </div>
            );
          })}
        </div>
      ))}
      {(!filters.category || filters.category === 'broad_company') && filters.week === null && openHalves.length > 0 && (
        <div className="tk-hcol tk-roles2" aria-label="תפקידי רוחב לפי חציונים">
          {openHalves.map((h) => (
            <div key={h} className="tk-roles-half" style={catStyle('broad_company') as CSSProperties}>
              <div className="tk-hblock-title">רוחב {HALF_LABELS[h]}</div>
              {roles(h).map((r) => (
                <Slot key={r.id} item={r} managing={managing} mutate={mutate} row />
              ))}
              {managing && <AddItem half={h} kind="role" mutate={mutate} />}
            </div>
          ))}
        </div>
      )}
      <div className="tk-hlegend" aria-label="מקרא">
        {TAKPATZ_CATEGORIES.map((k) => (
          <span key={k} className="tk-hlegend-item" style={catStyle(k) as CSSProperties}>
            {CATEGORY_INFO[k].label}
          </span>
        ))}
        <span className="tk-hlegend-gap" />
        {PLACEMENT_STATUSES.map((s) => (
          <span key={s} className={`tk-mchip st-${s} is-sample`} style={catStyle('command_team') as CSSProperties}>
            {s === 'final' && <Icon name="check" size={11} />}
            {STATUS_NAMES[s]}
          </span>
        ))}
        <span className="tk-mchip is-clash is-sample" style={catStyle('command_team') as CSSProperties}>
          באותו שבוע <span className="tk-mchip-clash">!</span>
        </span>
      </div>
    </section>
  );
}
