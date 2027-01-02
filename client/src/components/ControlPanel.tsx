// The commander's control panel (pages/DashboardPage.tsx): the numbers on top and the cards under them - how ready the
// coming week is, the cadets, each team, the main events ahead and what waits on other screens. The same gauges are
// always in the same place, a quiet one too, so a glance finds them; each is a line that opens the screen it counts -
// and a number about the cadets opens the window with who is behind it (CadetStatus.tsx).

import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { CADET_STATUS, NO_TEAM_ID, type CadetStatusKey, type StatusLight } from '@shared/cadetStatus';
import { ABSENCE_REASON_LABELS } from '@shared/constants';
import { diffDays, shortDate, weekdayName } from '@shared/dates';
import { staffHealthLabel } from '@shared/taskLogic';
import type { DashboardData, PanelAhead, PanelData, PanelTeam, PlanStatus, StaffStatus, Week } from '@shared/types';
import { todayKey } from '../lib/format';
import { useReloadWhileLoading } from '../lib/reloadWhileLoading';
import { useSession } from '../lib/session';
import { useApi } from '../lib/useApi';
import { addAbsence } from './AbsenceReport';
import { CadetStatusDialog, CadetStatusLines, StatusLine, useCadetStatus, type StatusAsk } from './CadetStatus';
import { PlacesButtons } from './CadetPlaces';
import { RecordDiscipline } from './DisciplineCard';
import { Icon } from './Icon';
import { Bar, Facts, Ring } from './ui';

const many = (n: number, one: string, more: string) => (n === 1 ? one : `${n} ${more}`);
/** "נועה ברק, דן לוי ועוד 3" */
const names = (list: string[], show = 2) => (list.length > show ? `${list.slice(0, show).join(', ')} ועוד ${list.length - show}` : list.join(', '));
/** "היום", "מחר", "בעוד 5 ימים" */
function inDays(date: string, today: string): string {
  const n = diffDays(date, today);
  return n <= 0 ? 'היום' : n === 1 ? 'מחר' : n === 2 ? 'בעוד יומיים' : `בעוד ${n} ימים`;
}

/** the cadets' statuses of the panel, asked for together: a tap on any of them opens at once */
const CADETS: StatusAsk = { keys: ['away', 'exempt', 'standing', 'committees', 'nearLimit', 'noteTalks', 'discipline', 'experiences', 'company', 'talks'] };
const OWN_CADETS: StatusAsk = { keys: ['away', 'exempt'] };
const AWAY_TODAY = 'נעדרים היום';

// ---------------- the numbers on top ----------------

/** hint: what the number does not say by itself (out of how many); most need none */
function Tile({ n, unit, icon, label, hint, tone, to, onClick }: { n: number | null; unit?: string; icon: string; label: string; hint?: string; tone?: 'red' | 'blue'; to?: string; onClick?: () => void }) {
  const inside = (
    <>
      <span className="panel-tile-head">
        <Icon name={icon} size={16} />
        <span>{label}</span>
      </span>
      <span className="panel-tile-n">
        {n === null ? (
          <span className="faint" aria-label="טוען">
            -
          </span>
        ) : (
          <>
            {n}
            {unit}
          </>
        )}
      </span>
      {hint && <span className="panel-tile-hint">{hint}</span>}
    </>
  );
  const cls = `card panel-tile${tone && n ? ` is-${tone}` : ''}`;
  return to ? (
    <Link className={cls} to={to}>
      {inside}
    </Link>
  ) : (
    <button type="button" className={cls} onClick={onClick}>
      {inside}
    </button>
  );
}

export function PanelTiles({ data, panel, onApprovals }: { data: DashboardData; panel: PanelData | undefined; onApprovals: () => void }) {
  const s = data.stats;
  const toDecide = data.pendingApprovals + data.pendingRequests;
  const next = data.nextWeek ?? data.currentWeek;
  const away = panel?.cadets.away;
  const [showAway, setShowAway] = useState(false);
  return (
    <div className="panel-tiles" role="group" aria-label="הקורס במספרים">
      <Tile n={s.overdue} icon="clock" label="באיחור" tone="red" to="/tasks?scope=overdue" />
      <Tile n={toDecide} icon="stamp" label="לאישורך" tone="blue" onClick={onApprovals} />
      <Tile n={s.today} icon="sun" label="לביצוע היום" to="/tasks?scope=today" />
      <Tile n={s.week} icon="calendar" label="לשבוע הקרוב" hint={`${s.doneThisWeek} הושלמו השבוע`} to="/tasks?scope=week" />
      <Tile n={away ? away.length : null} icon="cap" label="צוערים נעדרים" hint={panel ? `מתוך ${panel.cadets.active}` : ' '} onClick={() => setShowAway(true)} />
      {next ? (
        <Tile n={next.readiness} unit="%" icon="layers" label={data.nextWeek ? 'השבוע הבא' : 'השבוע'} hint="מוכנות" to={`/weeks/${next.id}`} />
      ) : (
        <Tile n={s.doneThisWeek} icon="check" label="הושלמו השבוע" to="/tasks?scope=done" />
      )}
      {showAway && <CadetStatusDialog ask={CADETS} show="away" title={AWAY_TODAY} onClose={() => setShowAway(false)} />}
    </div>
  );
}

/** the staff's own tasks in numbers, the same tiles */
export function OwnTiles({ data, userId }: { data: DashboardData; userId: number }) {
  const s = data.stats;
  const to = (scope: string) => `/tasks?scope=${scope}&owner=${userId}`;
  return (
    <div className="panel-tiles is-own" role="group" aria-label="המשימות שלך במספרים">
      <Tile n={s.overdue} icon="clock" label="באיחור" tone="red" to={to('overdue')} />
      <Tile n={s.today} icon="sun" label="לביצוע היום" to={to('today')} />
      <Tile n={s.week} icon="calendar" label="לשבוע הקרוב" to={to('week')} />
      <Tile n={s.doneThisWeek} icon="check" label="הושלמו השבוע" to={to('done')} />
    </div>
  );
}

/** the panel's shape while it is first read: the same tiles and cards, so nothing moves when it comes */
export function PanelLoading({ own }: { own: boolean }) {
  return (
    <div className="col gap-16" role="status" aria-busy="true" aria-label="טוען">
      <div className={`panel-tiles${own ? ' is-own' : ''}`}>
        {Array.from({ length: own ? 4 : 6 }, (_, i) => (
          <div key={i} className="skeleton panel-tile-wait" />
        ))}
      </div>
      <div className={`panel-grid is-wait${own ? ' is-own' : ''}`}>
        {Array.from({ length: own ? 2 : 3 }, (_, i) => (
          <div key={i} className="skeleton" />
        ))}
      </div>
    </div>
  );
}

// ---------------- the cards ----------------

function CardHead({ icon, title, to, more, children }: { icon: string; title: string; to?: string; more?: string; children?: ReactNode }) {
  return (
    <div className="card-head">
      <Icon name={icon} />
      <h3 className="grow">{title}</h3>
      {children}
      {to && (
        <Link className="btn btn-ghost btn-sm" to={to}>
          {more}
        </Link>
      )}
    </div>
  );
}

const Waiting = ({ rows }: { rows: number }) => (
  <div className="panel-wait" role="status" aria-label="טוען">
    {Array.from({ length: rows }, (_, i) => (
      <div key={i} className="skeleton" />
    ))}
  </div>
);

// ---------------- the week now, and the one being prepared ----------------

const PLAN: Record<PlanStatus, { label: string; light: StatusLight }> = {
  draft: { label: 'טיוטה', light: 'orange' },
  ready: { label: 'מוכנה להצגה', light: 'blue' },
  approved: { label: 'אושרה', light: 'green' },
};

function WeekRow({ label, w }: { label: string; w: Week }) {
  return (
    <Link className="panel-week" to={`/weeks/${w.id}`}>
      <span className="grow">
        <Facts className="tiny muted" items={[label, `${shortDate(w.startDate)}-${shortDate(w.endDate)}`]} />
        <b>{w.name}</b>
        <Facts
          className="tiny muted"
          items={[w.leadName ?? 'בלי אחראי שבוע', w.totalTasks ? `${w.doneTasks}/${w.totalTasks} משימות` : 'אין משימות', w.overdueTasks > 0 && <span className="text-red">{w.overdueTasks} באיחור</span>]}
        />
      </span>
      <Ring value={w.readiness} size={52} tone={w.totalTasks ? undefined : 'gray'} />
    </Link>
  );
}

export function PrepCard({ data, panel }: { data: DashboardData; panel: PanelData | undefined }) {
  const p = panel?.prep;
  return (
    <section className="card panel-prep" aria-label="מוכנות השבועות">
      <CardHead icon="layers" title="מוכנות" to="/weeks" more="לכל השבועות" />
      {data.currentWeek && <WeekRow label="השבוע" w={data.currentWeek} />}
      {data.nextWeek && <WeekRow label="השבוע הבא" w={data.nextWeek} />}
      {!data.currentWeek && !data.nextWeek && (
        <div className="card-body small muted">
          אין שבועות קרובים בקורס. <Link to="/weeks">לשבועות הקורס</Link>
        </div>
      )}
      {!panel ? (
        <Waiting rows={5} />
      ) : (
        p && (
          <div className="panel-lines">
            <div className="panel-lines-title">לקראת {p.name}</div>
            {p.plan && <StatusLine light={PLAN[p.plan].light} label="תוכנית השבוע" value={PLAN[p.plan].label} to={`/plans/${p.weekId}`} />}
            <StatusLine
              light={p.cr.done ? 'green' : p.cr.reviewerName ? 'orange' : 'gray'}
              label="CR לתוכניות"
              detail={p.cr.reviewerName}
              value={p.cr.done ? 'בוצע' : p.cr.reviewerName ? 'ממתין' : 'לא נבחר'}
              to={`/weeks/${p.weekId}`}
            />
            <StatusLine light={p.reviewed ? 'green' : 'orange'} label='אישור תוכניות עם המ"פ' value={p.reviewed ? 'בוצע' : 'טרם'} to={`/weeks/${p.weekId}`} />
            <StatusLine
              light={p.files.total === 0 ? 'gray' : p.files.ready === p.files.total ? 'green' : 'orange'}
              label='תיקי פעילות שאושרו ע"י המ"פ'
              value={p.files.total ? `${p.files.ready}/${p.files.total}` : 'אין'}
              to="/activity-files"
            />
            {p.window && <StatusLine light={PLAN[p.window].light} label="תוכנית תלת שבועית" value={PLAN[p.window].label} to={p.windowWeekId ? `/three-week/${p.windowWeekId}` : '/three-week'} />}
          </div>
        )
      )}
    </section>
  );
}

// ---------------- the cadets ----------------

/** anyone but the commander: where the cadets are today - to look at, and to add an absence */
export function OwnCadetsCard() {
  const { readOnly } = useSession();
  return (
    <section className="card panel-cadets" aria-label="סטטוס צוערים">
      <CardHead icon="cap" title="סטטוס צוערים" to="/cadets" more="לכולם" />
      <div className="panel-tools">
        <PlacesButtons />
        {!readOnly && (
          <button type="button" className="btn btn-sm" aria-haspopup="dialog" onClick={() => addAbsence()}>
            <Icon name="plus" /> חיסור
          </button>
        )}
      </div>
      <CadetStatusLines ask={OWN_CADETS} labels={{ away: AWAY_TODAY }} />
    </section>
  );
}

export function CadetsCard({ panel }: { panel: PanelData | undefined }) {
  const c = panel?.cadets;
  useCadetStatus(CADETS);
  const [open, setOpen] = useState<CadetStatusKey | null>(null);
  // a line of the card: a tap opens who is behind it
  const line = (key: CadetStatusKey) => ({ label: key === 'away' ? AWAY_TODAY : CADET_STATUS[key].label, onClick: () => setOpen(key) });
  return (
    <section className="card panel-cadets" aria-label="צוערים">
      <CardHead icon="cap" title="צוערים" to="/cadets" more="לכולם" />
      {c && c.active > 0 && (
        <div className="panel-tools">
          <PlacesButtons />
          <RecordDiscipline />
        </div>
      )}
      {!c ? (
        <Waiting rows={8} />
      ) : (
        <div className="panel-lines">
          <StatusLine {...line('away')} light={c.away.length ? 'orange' : 'green'} detail={names(c.away.map((a) => (a.reason ? `${a.name} (${a.reason})` : a.name)))} value={c.away.length} />
          <StatusLine {...line('exempt')} light={c.exempt ? 'yellow' : 'gray'} value={c.exempt} />
          <StatusLine {...line('standing')} light={c.risk ? 'red' : c.watch ? 'yellow' : 'gray'} detail={<Facts items={[c.risk > 0 && `${c.risk} בסיכון`, c.watch > 0 && `${c.watch} במעקב`]} />} value={c.risk + c.watch} />
          <StatusLine {...line('committees')} light={c.committees.length ? 'red' : 'gray'} detail={names(c.committees.map((m) => (m.meetingDate ? `${m.name} (${shortDate(m.meetingDate)})` : m.name)))} value={c.committees.length} />
          <StatusLine {...line('nearLimit')} light={c.nearLimit.length ? 'red' : 'gray'} detail={names(c.nearLimit.map((x) => x.name))} value={c.nearLimit.length} />
          <StatusLine {...line('noteTalks')} light={c.noteTalks ? 'orange' : 'gray'} value={c.noteTalks} />
          <StatusLine {...line('discipline')} light={c.week.notes ? 'orange' : c.week.events ? 'yellow' : 'gray'} detail={c.week.notes ? `מתוכם ${many(c.week.notes, 'הערת משמעת אחת', 'הערות משמעת')}` : undefined} value={c.week.events} />
          <StatusLine
            {...line('experiences')}
            light={c.experiences.awaitingFeedback ? 'orange' : c.experiences.active ? 'blue' : 'gray'}
            detail={<Facts items={[c.experiences.active > 0 && `${c.experiences.active} פעילות עכשיו`, c.experiences.upcoming > 0 && `${c.experiences.upcoming} בשבוע הקרוב`]} />}
            value={c.experiences.awaitingFeedback}
          />
          {c.company.active + c.company.awaitingFeedback > 0 && (
            <StatusLine {...line('company')} light={c.company.awaitingFeedback ? 'orange' : 'blue'} detail={c.company.active > 0 && `${c.company.active} פעילים עכשיו`} value={c.company.awaitingFeedback} />
          )}
          {c.talks.total > 0 && (
            <StatusLine {...line('talks')} light={c.talks.done === c.talks.total ? 'green' : 'blue'} value={`${c.talks.done}/${c.talks.total}`}>
              <Bar value={(100 * c.talks.done) / c.talks.total} tone="blue" label='שיחות אישיות שהמ"פ קיים' />
            </StatusLine>
          )}
        </div>
      )}
      {open && <CadetStatusDialog ask={CADETS} show={open} title={line(open).label} onClose={() => setOpen(null)} />}
    </section>
  );
}

// ---------------- the teams and the staff ----------------

interface TeamRow {
  key: string;
  name: string;
  sub: string;
  to: string | null;
  staff: StaffStatus | null;
  team: PanelTeam | null;
}

/** a row for each team with whoever commands it, then the staff with no team of their own, then cadets with no team */
export function teamRows(staff: StaffStatus[], teams: PanelTeam[]): TeamRow[] {
  const byId = new Map(staff.map((s) => [s.userId, s]));
  const placed = new Set<number>();
  const rows = teams
    .filter((t) => t.id !== null)
    .map((t): TeamRow => {
      const s = t.commanderId === null ? undefined : byId.get(t.commanderId);
      // someone who commands two teams has their tasks counted once
      const first = !!s && !placed.has(s.userId);
      if (s) placed.add(s.userId);
      return { key: `t${t.id}`, name: t.name, sub: t.commanderName ?? 'בלי מפקד', to: s ? `/team/${s.userId}` : null, staff: first ? s : null, team: t };
    });
  const others = staff.filter((s) => !placed.has(s.userId)).map((s): TeamRow => ({ key: `s${s.userId}`, name: s.name, sub: s.title, to: `/team/${s.userId}`, staff: s, team: null }));
  const loose = teams.filter((t) => t.id === null && t.cadets > 0).map((t): TeamRow => ({ key: 'loose', name: t.name, sub: '', to: null, staff: null, team: t }));
  return [...rows, ...others, ...loose];
}

const none = (
  <span className="faint" aria-label="אין">
    -
  </span>
);

/** what a team's number opens: where all its cadets stand, its discipline notes, or its tracking */
const TEAM_ASK: Record<'cadets' | 'notes' | 'checks', { keys: CadetStatusKey[]; label: string }> = {
  cadets: { keys: ['away', 'exempt', 'standing', 'committees', 'notes', 'experiences', 'company'], label: 'סטטוס הצוערים' },
  notes: { keys: ['notes'], label: CADET_STATUS.notes.label },
  checks: { keys: ['checks'], label: CADET_STATUS.checks.label },
};

export function TeamsCard({ data, panel }: { data: DashboardData; panel: PanelData | undefined }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState<{ team: PanelTeam; what: keyof typeof TEAM_ASK } | null>(null);
  /** a number in the row: it opens its own window, the rest of the row - whoever commands the team */
  const cell = (team: PanelTeam, what: keyof typeof TEAM_ASK, inside: ReactNode) => (
    <button
      type="button"
      className="panel-cell"
      aria-haspopup="dialog"
      title={`${TEAM_ASK[what].label} - ${team.name}`}
      onClick={(e) => {
        e.stopPropagation();
        setOpen({ team, what });
      }}
    >
      {inside}
    </button>
  );
  const rows = teamRows(data.staff, panel?.teams ?? []);
  return (
    <section className="card panel-teams" aria-label="הצוותים והסגל">
      <CardHead icon="users" title="הצוותים והסגל" to="/team" more="לכל הסגל" />
      {rows.length === 0 ? (
        <div className="card-body small muted">לא הוגדרו צוותים ואנשי סגל.</div>
      ) : (
        <table className="panel-table">
          <thead>
            <tr>
              <th scope="col">צוות</th>
              <th scope="col">באיחור</th>
              <th scope="col" className="is-wide">
                פתוחות
              </th>
              <th scope="col">צוערים</th>
              <th scope="col">
                <span className="hide-mobile">הערות </span>משמעת
              </th>
              <th scope="col" className="is-meter">
                מעקב<span className="hide-mobile"> על צוערים</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ key, name, sub, to, staff: s, team: t }) => {
              const pct = t && t.checks.total ? Math.round((100 * t.checks.done) / t.checks.total) : null;
              return (
                <tr key={key} className={to ? 'is-link' : undefined} onClick={to ? () => navigate(to) : undefined}>
                  <th scope="row">
                    {to ? (
                      <Link to={to} onClick={(e) => e.stopPropagation()}>
                        {name}
                      </Link>
                    ) : (
                      name
                    )}
                    {sub && <span className="panel-table-sub">{sub}</span>}
                    {s?.away && (
                      <span className="badge t-purple">
                        {ABSENCE_REASON_LABELS[s.away.reason]} עד {shortDate(s.away.endDate)}
                      </span>
                    )}
                  </th>
                  <td title={s ? staffHealthLabel(s.overdue) : undefined}>{s ? s.overdue ? <b className={s.overdue > 1 ? 'text-red' : 'text-orange'}>{s.overdue}</b> : <span className="muted">0</span> : none}</td>
                  <td className="is-wide">{s ? s.open : none}</td>
                  <td>
                    {t
                      ? cell(
                          t,
                          'cadets',
                          <>
                            {t.cadets}
                            {t.away > 0 && <span className="panel-table-sub text-orange">{many(t.away, 'נעדר אחד', 'נעדרים')}</span>}
                          </>,
                        )
                      : none}
                  </td>
                  <td>{t ? t.notes ? cell(t, 'notes', t.notes) : <span className="muted">0</span> : none}</td>
                  <td className="is-meter">
                    {t && pct !== null
                      ? cell(
                          t,
                          'checks',
                          <span className="panel-meter">
                            <Bar value={pct} tone="blue" label={`מעקב על צוערים - ${name}`} />
                            <span>{pct}%</span>
                          </span>,
                        )
                      : none}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {open && <CadetStatusDialog ask={{ keys: TEAM_ASK[open.what].keys, team: open.team.id ?? NO_TEAM_ID }} title={`${TEAM_ASK[open.what].label} - ${open.team.name}`} onClose={() => setOpen(null)} />}
    </section>
  );
}

// ---------------- the main events ahead ----------------

const AHEAD_SHOWN = 6;

export function AheadCard() {
  const { data, error, reload } = useApi<PanelAhead>('/api/panel/ahead', ['events', 'plans', 'weeks', 'tasks', 'settings']);
  useReloadWhileLoading(!!data?.loading, reload, data);
  const [all, setAll] = useState(false);
  const today = todayKey();
  const events = data?.events ?? [];
  const shown = all ? events : events.slice(0, AHEAD_SHOWN);
  return (
    <section className="card panel-ahead" aria-label="מופעים מרכזיים בדרך">
      <CardHead icon="flag" title="מופעים מרכזיים בדרך" to="/three-week" more="תלת שבועי" />
      {!data ? (
        error ? (
          <div className="card-body small muted">לא ניתן לקרוא כרגע את היומנים.</div>
        ) : (
          <Waiting rows={AHEAD_SHOWN} />
        )
      ) : events.length === 0 ? (
        <div className="card-body small muted">{data.loading ? 'Google שולח את היומן - האירועים יופיעו כאן מעצמם.' : 'אין מופעים מרכזיים ביומן בארבעת השבועות הקרובים.'}</div>
      ) : (
        <>
          {shown.map((e) => {
            const from = e.date < today ? today : e.date;
            const near = diffDays(from, today) <= 3;
            return (
              <Link key={e.key} className="panel-event" to={`/schedule?date=${from}`}>
                <span className="panel-event-day">
                  <b>{shortDate(e.date)}</b>
                  <span>{weekdayName(e.date)}</span>
                </span>
                <span className="panel-line-main">
                  <span className="panel-line-label">{e.title}</span>
                  {e.prep && e.prep.total > 0 && (
                    <span className={`panel-line-detail${e.prep.done < e.prep.total && near ? ' text-orange' : ''}`}>
                      {e.prep.done}/{e.prep.total} משימות הכנה
                    </span>
                  )}
                </span>
                <span className={near ? 'badge t-orange' : 'panel-event-when'}>{e.date < today ? 'עכשיו' : inDays(e.date, today)}</span>
              </Link>
            );
          })}
          {events.length > AHEAD_SHOWN && (
            <button type="button" className="btn btn-ghost btn-sm panel-more" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? 'הצג פחות' : events.length - AHEAD_SHOWN === 1 ? 'עוד מופע אחד' : `עוד ${events.length - AHEAD_SHOWN} מופעים`}
            </button>
          )}
        </>
      )}
    </section>
  );
}

// ---------------- what waits on other screens ----------------

export function WaitingCard({ panel }: { panel: PanelData | undefined }) {
  if (!panel?.waiting.length) return null;
  return (
    <section className="card panel-waiting" aria-label="ממתין במסכים אחרים">
      <CardHead icon="inbox" title="ממתין במסכים אחרים" />
      <div className="panel-lines">
        {panel.waiting.map((w) => (
          <StatusLine key={w.key} light="orange" label={w.label} value={w.n} to={w.link} />
        ))}
      </div>
    </section>
  );
}

/** where the course stands, over the title: "שבוע 5 מתוך 9 · עוד 29 ימים לסיום" */
export function courseLine(panel: PanelData | undefined): string {
  if (!panel) return '';
  const { index, total, daysLeft } = panel.course;
  return [index && `שבוע ${index} מתוך ${total}`, daysLeft !== null && (daysLeft === 0 ? 'היום האחרון של הקורס' : `עוד ${many(daysLeft, 'יום אחד', 'ימים')} לסיום`)].filter(Boolean).join(' · ');
}

