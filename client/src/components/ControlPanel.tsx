// The commander's control panel (pages/DashboardPage.tsx): the numbers on top and the cards under them - how ready the
// coming week is, the cadets, each team, the main events ahead and what waits on other screens. The same gauges are
// always in the same place, a quiet one too, so a glance finds them; each is a line that opens the screen it counts.

import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { ABSENCE_REASON_LABELS, DISCIPLINE_NOTE_LIMIT } from '@shared/constants';
import { diffDays, shortDate, weekdayName } from '@shared/dates';
import { staffHealthLabel } from '@shared/taskLogic';
import type { DashboardData, PanelAhead, PanelData, PanelTeam, PlanStatus, StaffStatus, Week } from '@shared/types';
import { todayKey } from '../lib/format';
import { useReloadWhileLoading } from '../lib/reloadWhileLoading';
import { useApi } from '../lib/useApi';
import { RecordDiscipline } from './DisciplineCard';
import { Icon } from './Icon';
import { Bar, CountUp, Ring } from './ui';

type Light = 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'gray';

const many = (n: number, one: string, more: string) => (n === 1 ? one : `${n} ${more}`);
/** "נועה ברק, דן לוי ועוד 3" */
const names = (list: string[], show = 2) => (list.length > show ? `${list.slice(0, show).join(', ')} ועוד ${list.length - show}` : list.join(', '));
/** "היום", "מחר", "בעוד 5 ימים" */
function inDays(date: string, today: string): string {
  const n = diffDays(date, today);
  return n <= 0 ? 'היום' : n === 1 ? 'מחר' : n === 2 ? 'בעוד יומיים' : `בעוד ${n} ימים`;
}

// ---------------- the numbers on top ----------------

function Tile({ n, unit, icon, label, hint, tone, meter, to, onClick }: { n: number | null; unit?: string; icon: string; label: string; hint: ReactNode; tone?: 'red' | 'blue'; meter?: boolean; to?: string; onClick?: () => void }) {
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
            <CountUp value={n} />
            {unit}
          </>
        )}
      </span>
      {meter && n !== null && <Bar value={n} label={label} />}
      <span className="panel-tile-hint">{hint}</span>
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
  return (
    <div className="panel-tiles" role="group" aria-label="הקורס במספרים">
      <Tile n={s.overdue} icon="clock" label="באיחור" hint={s.overdue ? 'נדרש טיפול' : 'אין משימות באיחור'} tone="red" to="/tasks?scope=overdue" />
      <Tile n={toDecide} icon="stamp" label="לאישורך" hint={toDecide ? 'להחלטתך' : 'אין מה לאשר'} tone="blue" onClick={onApprovals} />
      <Tile n={s.today} icon="sun" label="לביצוע היום" hint="לסיום היום" to="/tasks?scope=today" />
      <Tile n={s.week} icon="calendar" label="לשבוע הקרוב" hint={`${s.doneThisWeek} הושלמו השבוע`} to="/tasks?scope=week" />
      <Tile n={away ? away.length : null} icon="cap" label="צוערים נעדרים" hint={panel ? `מתוך ${panel.cadets.active}` : ''} to="/cadets" />
      {next ? (
        <Tile n={next.readiness} unit="%" icon="layers" label={data.nextWeek ? 'השבוע הבא' : 'השבוע'} hint={<>מוכנות<span className="hide-mobile"> - {next.name}</span></>} meter to={`/weeks/${next.id}`} />
      ) : (
        <Tile n={s.doneThisWeek} icon="check" label="הושלמו השבוע" hint="נסגרו מתחילת השבוע" to="/tasks?scope=done" />
      )}
    </div>
  );
}

// ---------------- a gauge: a light, what it is, and its number ----------------

function Line({ light, label, detail, value, to, children }: { light: Light; label: string; detail?: ReactNode; value: ReactNode; to: string; children?: ReactNode }) {
  return (
    <Link className={`panel-line${light === 'gray' ? ' is-quiet' : ''}`} to={to}>
      <span className={`dot t-${light}`} aria-hidden="true" />
      <span className="panel-line-main">
        <span className="panel-line-label">{label}</span>
        {detail && <span className="panel-line-detail">{detail}</span>}
        {children}
      </span>
      <span className="panel-line-value">{value}</span>
    </Link>
  );
}

function CardHead({ icon, title, to, more, children }: { icon: string; title: string; to?: string; more?: string; children?: ReactNode }) {
  return (
    <div className="card-head">
      <Icon name={icon} />
      <h3 className="grow">{title}</h3>
      {children}
      {to && (
        <Link className="btn btn-ghost btn-sm" to={to}>
          {more}
          <Icon name="chevronLeft" size={15} />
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

const PLAN: Record<PlanStatus, { label: string; light: Light }> = {
  draft: { label: 'טיוטה', light: 'orange' },
  ready: { label: 'מוכנה להצגה', light: 'blue' },
  approved: { label: 'אושרה', light: 'green' },
};

function WeekRow({ label, w }: { label: string; w: Week }) {
  return (
    <Link className="panel-week" to={`/weeks/${w.id}`}>
      <span className="grow">
        <span className="tiny muted">
          {label} · {shortDate(w.startDate)}-{shortDate(w.endDate)}
        </span>
        <b>{w.name}</b>
        <span className="tiny muted">
          {w.leadName ?? 'בלי אחראי שבוע'} · {w.totalTasks ? `${w.doneTasks}/${w.totalTasks} משימות` : 'אין משימות'}
          {w.overdueTasks > 0 && <span className="text-red"> · {w.overdueTasks} באיחור</span>}
        </span>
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
        <Waiting rows={3} />
      ) : (
        p && (
          <div className="panel-lines">
            <div className="panel-lines-title">לקראת {p.name}</div>
            {p.plan && <Line light={PLAN[p.plan].light} label="תוכנית השבוע" value={PLAN[p.plan].label} to={`/plans/${p.weekId}`} />}
            <Line
              light={p.cr.done ? 'green' : p.cr.reviewerName ? 'orange' : 'gray'}
              label="CR לתוכניות"
              detail={p.cr.reviewerName}
              value={p.cr.done ? 'בוצע' : p.cr.reviewerName ? 'ממתין' : 'לא נבחר'}
              to={`/weeks/${p.weekId}`}
            />
            <Line light={p.reviewed ? 'green' : 'orange'} label='אישור תוכניות עם המ"פ' value={p.reviewed ? 'בוצע' : 'טרם'} to={`/weeks/${p.weekId}`} />
            <Line
              light={p.files.total === 0 ? 'gray' : p.files.ready === p.files.total ? 'green' : 'orange'}
              label='תיקי פעילות שאושרו ע"י המ"פ'
              value={p.files.total ? `${p.files.ready}/${p.files.total}` : 'אין'}
              to="/activity-files"
            />
            {p.window && <Line light={PLAN[p.window].light} label="תוכנית תלת שבועית" value={PLAN[p.window].label} to={p.windowWeekId ? `/three-week/${p.windowWeekId}` : '/three-week'} />}
          </div>
        )
      )}
    </section>
  );
}

// ---------------- the cadets ----------------

export function CadetsCard({ panel }: { panel: PanelData | undefined }) {
  const c = panel?.cadets;
  return (
    <section className="card panel-cadets" aria-label="צוערים">
      <CardHead icon="cap" title="צוערים" to="/cadets" more="לכולם">
        {c && c.active > 0 && <RecordDiscipline />}
      </CardHead>
      {!c ? (
        <Waiting rows={8} />
      ) : (
        <div className="panel-lines">
          <Line light={c.away.length ? 'orange' : 'green'} label="נעדרים היום" detail={names(c.away.map((a) => (a.reason ? `${a.name} (${a.reason})` : a.name)))} value={c.away.length} to={c.away.length === 1 ? `/cadets/${c.away[0].cadetId}` : '/cadets'} />
          <Line light={c.exempt ? 'yellow' : 'gray'} label="עם פטור בתוקף" value={c.exempt} to="/cadets?exempt=1" />
          <Line light={c.risk ? 'red' : c.watch ? 'yellow' : 'gray'} label="בסיכון / במעקב" value={`${c.risk} / ${c.watch}`} to="/evaluations?view=watch" />
          <Line
            light={c.committees.length ? 'red' : 'gray'}
            label="ועדות שממתינות להחלטה"
            detail={names(c.committees.map((m) => (m.meetingDate ? `${m.name} (${shortDate(m.meetingDate)})` : m.name)))}
            value={c.committees.length}
            to={c.committees.length === 1 ? `/evaluations/committee/${c.committees[0].id}` : '/evaluations?view=committee'}
          />
          <Line light={c.nearLimit.length ? 'red' : 'gray'} label={`עם ${DISCIPLINE_NOTE_LIMIT - 1} הערות משמעת ומעלה`} detail={names(c.nearLimit.map((x) => x.name))} value={c.nearLimit.length} to="/cadets?notes=1" />
          <Line light={c.noteTalks ? 'orange' : 'gray'} label="הערות משמעת בלי שיחה" value={c.noteTalks} to="/cadets?notes=1" />
          <Line light={c.week.notes ? 'orange' : c.week.events ? 'yellow' : 'gray'} label="אירועי משמעת השבוע" detail={c.week.notes ? `מתוכם ${many(c.week.notes, 'הערת משמעת אחת', 'הערות משמעת')}` : undefined} value={c.week.events} to="/procedures" />
          <Line
            light={c.experiences.awaitingFeedback ? 'orange' : c.experiences.active ? 'blue' : 'gray'}
            label="התנסויות שמחכות למשוב"
            detail={`${c.experiences.active} פעילות עכשיו · ${c.experiences.upcoming} בשבוע הקרוב`}
            value={c.experiences.awaitingFeedback}
            to="/experiences"
          />
          {c.company.active + c.company.awaitingFeedback > 0 && (
            <Line light={c.company.awaitingFeedback ? 'orange' : 'blue'} label={'ס\' מ"פ וקב"ט שמחכים למשוב'} detail={`${c.company.active} פעילים עכשיו`} value={c.company.awaitingFeedback} to="/company" />
          )}
          {c.talks.total > 0 && (
            <Line light={c.talks.done === c.talks.total ? 'green' : 'blue'} label='שיחה אישית - מ"פ' value={`${c.talks.done}/${c.talks.total}`} to="/staff-checks">
              <Bar value={(100 * c.talks.done) / c.talks.total} tone="blue" label='שיחות אישיות שהמ"פ קיים' />
            </Line>
          )}
        </div>
      )}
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

export function TeamsCard({ data, panel }: { data: DashboardData; panel: PanelData | undefined }) {
  const navigate = useNavigate();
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
              <th scope="col">משמעת</th>
              <th scope="col" className="is-meter">
                מעקב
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
                  <td title={s ? staffHealthLabel(s.overdue) : undefined}>{s ? s.overdue ? <span className={`panel-count t-${s.overdue > 1 ? 'red' : 'orange'}`}>{s.overdue}</span> : <span className="muted">0</span> : none}</td>
                  <td className="is-wide">{s ? s.open : none}</td>
                  <td>
                    {t ? (
                      <>
                        {t.cadets}
                        {t.away > 0 && <span className="panel-table-sub text-orange">{many(t.away, 'נעדר אחד', 'נעדרים')}</span>}
                      </>
                    ) : (
                      none
                    )}
                  </td>
                  <td>{t ? t.notes || <span className="muted">0</span> : none}</td>
                  <td className="is-meter">
                    {pct === null ? (
                      none
                    ) : (
                      <span className="panel-meter">
                        <Bar value={pct} tone="blue" label={`מעקב על צוערים - ${name}`} />
                        <span>{pct}%</span>
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p className="panel-table-note tiny muted">
        משמעת - סך הערות המשמעת בצוות. מעקב - כמה מהמשבצות של הצוות ב<Link to="/staff-checks">מעקב על צוערים</Link> סומנו.
      </p>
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
          <Waiting rows={4} />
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
                <span className={`badge${near ? ' t-orange' : ''}`}>{e.date < today ? 'עכשיו' : inDays(e.date, today)}</span>
              </Link>
            );
          })}
          {events.length > AHEAD_SHOWN && (
            <button type="button" className="btn btn-ghost btn-sm panel-more" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? 'הצג פחות' : `עוד ${events.length - AHEAD_SHOWN}`}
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
          <Line key={w.key} light="orange" label={w.label} value={w.n} to={w.link} />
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

