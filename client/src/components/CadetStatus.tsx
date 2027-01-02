// The cadets' statuses (shared/cadetStatus.ts), the same on every screen that counts them - the overview, the weekly,
// the briefing, the discipline, the staff's tracking: a line with its number, and a tap opens the window with who is
// behind it, divided into the status's categories. Each name opens the screen where it is taken care of.

import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { CADET_STATUS, type CadetStatusView, type CadetStatusGroup, type CadetStatusKey, type CadetStatusRow, type StatusLight } from '@shared/cadetStatus';
import { useApi } from '../lib/useApi';
import { Icon } from './Icon';
import { ErrorBox, Facts, Modal } from './ui';
import { GAP } from '../lib/format';

// ---------------- a line: a light, what it is, and its number ----------------

/** to: the screen it leads to; onClick: the window it opens */
export function StatusLine({ light, label, detail, value, to, onClick, children }: { light: StatusLight; label: string; detail?: ReactNode; value: ReactNode; children?: ReactNode } & ({ to: string; onClick?: undefined } | { to?: undefined; onClick: () => void })) {
  const cls = `panel-line${light === 'gray' ? ' is-quiet' : ''}`;
  const inside = (
    <>
      <span className={`dot t-${light}`} aria-hidden="true" />
      <span className="panel-line-main">
        <span className="panel-line-label">{label}</span>
        {detail && <span className="panel-line-detail">{detail}</span>}
        {children}
      </span>
      <span className="panel-line-value">{value}</span>
    </>
  );
  return to !== undefined ? (
    <Link className={cls} to={to}>
      {inside}
    </Link>
  ) : (
    <button type="button" className={cls} aria-haspopup="dialog" onClick={onClick}>
      {inside}
    </button>
  );
}

// ---------------- what is asked of the server ----------------

export interface StatusAsk {
  keys: readonly CadetStatusKey[];
  /** one team's cadets (NO_TEAM_ID: those of no team) */
  team?: number;
  from?: string;
  to?: string;
  /** one square of the staff's tracking */
  item?: string;
}

const TOPICS = ['cadets', 'users'];

export function statusUrl({ keys, team, from, to, item }: StatusAsk): string {
  const q = new URLSearchParams({ keys: keys.join(',') });
  for (const [k, v] of Object.entries({ team, from, to, item })) if (v !== undefined) q.set(k, String(v));
  return `/api/cadet-status?${q}`;
}

/** The statuses of a screen. Asked for together, so a line tapped opens its window at once (it is the same address) */
export const useCadetStatus = (ask: StatusAsk | null) => useApi<CadetStatusView[]>(ask ? statusUrl(ask) : null, TOPICS);

// ---------------- the window ----------------

function Rows({ rows, team }: { rows: CadetStatusRow[]; team: boolean }) {
  // names alone stand beside each other; with something to say of each, a row each
  const names = rows.every((r) => !r.detail && !r.tag);
  return (
    <ul className={`cst-rows${names ? ' is-names' : ''}`}>
      {rows.map((r) => (
        <li key={r.id}>
          <Link className="cst-row" to={r.link}>
            <span className="grow">
              <span className="cst-name">
                {r.name}
                {team && r.teamName && <span className="tiny muted">{GAP}{r.teamName}</span>}
              </span>
              {r.detail && <span className="cst-detail">{r.detail}</span>}
            </span>
            {r.tag && <span className="badge t-orange">{r.tag}</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Group({ group: g, team }: { group: CadetStatusGroup; team: boolean }) {
  const head = (
    <>
      <span className={`dot t-${g.light}`} aria-hidden="true" />
      <span className="grow">
        {g.label}
        {g.sub && <span className="tiny muted">{GAP}{g.sub}</span>}
      </span>
      <span className="cst-count">{g.count ?? g.rows.length}</span>
    </>
  );
  if (g.folded && g.rows.length)
    return (
      <details className="cst-group">
        <summary className="cst-head">
          {head}
          <Icon name="chevronDown" size={15} className="cst-chev" />
        </summary>
        <Rows rows={g.rows} team={team} />
      </details>
    );
  return (
    <section className="cst-group">
      <h3 className="cst-head">{head}</h3>
      {g.rows.length > 0 && <Rows rows={g.rows} team={team} />}
    </section>
  );
}

/** several statuses in one window (a team's): each status is a category, and its own category opens the row's words */
export function asGroups(list: CadetStatusView[]): CadetStatusGroup[] {
  return list
    .filter((s) => s.groups.length)
    .map((s) => ({
      label: CADET_STATUS[s.key].short ?? CADET_STATUS[s.key].label,
      light: s.light,
      rows: s.groups.flatMap((g) => g.rows.map((r) => ({ ...r, id: `${s.key}-${r.id}`, detail: [g.label, r.detail].filter(Boolean).join(', ') }))),
    }));
}

/**
 * Who is behind a number: `show` picks one of the statuses asked for (all of them: a category each), and `only` one
 * of its categories.
 */
export function CadetStatusDialog({ ask, show, only, title, onClose }: { ask: StatusAsk; show?: CadetStatusKey; only?: string; title?: string; onClose: () => void }) {
  const { data, error } = useCadetStatus(ask);
  const key = show ?? (ask.keys.length === 1 ? ask.keys[0] : null);
  const about = key && CADET_STATUS[key];
  const groups = (key ? (data?.find((s) => s.key === key)?.groups ?? []) : asGroups(data ?? [])).filter((g) => !only || g.label === only);
  return (
    <Modal
      title={title ?? about?.label ?? 'סטטוס צוערים'}
      onClose={onClose}
      className="cst-modal"
      footer={
        about && (
          <Link className="btn" to={about.link}>
            {about.linkLabel}
          </Link>
        )
      }
    >
      {!data && <ErrorBox error={error} />}
      {!data ? (
        !error && (
          <div className="panel-wait" role="status" aria-label="טוען">
            <div className="skeleton" />
            <div className="skeleton" />
            <div className="skeleton" />
          </div>
        )
      ) : groups.length ? (
        groups.map((g) => <Group key={g.label} group={g} team={ask.team === undefined} />)
      ) : (
        <p className="small muted cst-none">{about?.none ?? 'אין מה להציג על הצוערים האלה כרגע.'}</p>
      )}
    </Modal>
  );
}

// ---------------- the statuses on a screen of the whole staff (the weekly, the briefing) ----------------

/** named on the line itself: everyone has to know of them. The rest say how many, and the names are in the window */
const NAMED: readonly CadetStatusKey[] = ['away', 'exempt'];
const NAMED_SHOWN = 8;

function lineDetail(s: CadetStatusView): ReactNode {
  if (NAMED.includes(s.key)) {
    const rows = s.groups.flatMap((g) => g.rows.map((r) => ({ r, what: [g.label, r.detail].filter(Boolean).join(', ') })));
    return (
      <>
        {rows.slice(0, NAMED_SHOWN).map(({ r, what }) => (
          <span key={r.id} className="cst-line-row">
            <b>{r.name}</b>
            {r.teamName && `${GAP}${r.teamName}`} - {what}
          </span>
        ))}
        {rows.length > NAMED_SHOWN && <span className="cst-line-row">ועוד {rows.length - NAMED_SHOWN}</span>}
      </>
    );
  }
  // a single category is the line over again - unless the line's name does not say which (at risk, or watched), or its
  // number counts another one (the experiences' feedback)
  if (s.groups.length < 2 && s.key !== 'standing' && s.key !== 'experiences' && s.key !== 'company') return null;
  return <Facts items={s.groups.map((g) => `${g.label}: ${g.rows.length}`)} />;
}

export function CadetStatusLines({ ask, labels = {} }: { ask: StatusAsk; labels?: Partial<Record<CadetStatusKey, string>> }) {
  const { data, error } = useCadetStatus(ask);
  const [open, setOpen] = useState<CadetStatusKey | null>(null);
  if (!data) return error ? <p className="small muted">לא הצלחנו לקרוא את הסטטוס: {error}</p> : <div className="skeleton" style={{ height: 48 }} aria-busy="true" />;
  const name = (k: CadetStatusKey) => labels[k] ?? CADET_STATUS[k].label;
  return (
    <div className="panel-lines cst-lines">
      {data
        .filter((s) => s.n > 0 || s.key === 'away')
        .map((s) => (
          <StatusLine key={s.key} light={s.light} label={name(s.key)} detail={lineDetail(s)} value={s.value} onClick={() => setOpen(s.key)} />
        ))}
      {open && <CadetStatusDialog ask={ask} show={open} title={name(open)} onClose={() => setOpen(null)} />}
    </div>
  );
}
