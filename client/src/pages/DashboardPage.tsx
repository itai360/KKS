// Sections 4, 5, 32, 49 - the commander's home: understand the course in 10 seconds. For the commander it is a control
// panel (components/ControlPanel.tsx): the numbers, what needs them, today, the coming week, the cadets, the teams and
// the main events ahead, each where it always is. Anyone else's is their own tasks and their day.

import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import type { AttentionItem, AttentionKind, DashboardData, ExternalEvent, PanelData } from '@shared/types';
import { PendingAnnouncements } from '../components/Announcements';
import { CheckMark } from '../components/CheckMark';
import { AheadCard, CadetsCard, courseLine, PanelTiles, PrepCard, TeamsCard, WaitingCard } from '../components/ControlPanel';
import { Decided, useDecision } from '../components/Decision';
import { DoneDrawer } from '../components/DoneDrawer';
import { Icon } from '../components/Icon';
import { PhoneNudge } from '../components/InstallApp';
import { WeeklyCard } from '../components/WeeklyCard';
import { useNewTask } from '../components/NewTask';
import { Bar, CountUp, Empty, ErrorBox, Loading, PageHead } from '../components/ui';
import { api } from '../lib/api';
import { endMinutes, inMinutes, leftMinutes, nowAndNext } from '../lib/agenda';
import { BOTTOM_BAR_MEDIA } from '../lib/bottomBar';
import { dayWithCalendars, firstOf, type DayEvent } from '../lib/dayEvents';
import { fmtDeadline, fmtLongDate, fmtTime, greetName, greeting, todayKey, tomorrowKey } from '../lib/format';
import { leaveClass, useLeaving, type LeavePhase } from '../lib/leaving';
import { useMedia } from '../lib/media';
import { useSession } from '../lib/session';
import { useApi, useTick } from '../lib/useApi';

const KIND_LABEL: Record<AttentionKind, string> = {
  overdue: 'באיחור',
  due_soon: 'דד-ליין קרוב',
  stale: 'לא עודכן',
  blocked: 'חסם',
  approval: 'ממתין לאישורך',
  request: 'בקשה',
  decision: 'נדרשת החלטה',
  readiness: 'מוכנות נמוכה',
  overload: 'עומס',
  debrief: 'תחקיר שבועי',
  lessons: 'לקחי המחזור הקודם',
  away: 'היעדרות',
};

const PANEL_TOPICS = ['cadets', 'tasks', 'weeks', 'plans', 'events', 'debriefs', 'entries', 'alignment', 'alignment-seen', 'announcements', 'users', 'settings'];

export function DashboardPage() {
  // the commander's overview is the whole course; anyone else's is their own (the server's too)
  const { user, isCommander: whole } = useSession();
  const { data, error, loading, reload } = useApi<DashboardData>('/api/dashboard', ['tasks', 'weeks', 'events', 'requests', 'cadets', 'debriefs', 'users', 'settings']);
  const { data: panel } = useApi<PanelData>(whole ? '/api/panel' : null, PANEL_TOPICS);
  const navigate = useNavigate();
  // a task in one sentence: under the header once asked for, so the panel itself stays numbers and lists
  const [words, setWords] = useState(false);
  useTick();

  return (
    <div className={`page dashboard-page${whole ? ' control-panel' : ''}`}>
      <PageHead
        eyebrow={[fmtLongDate(todayKey()), whole && courseLine(panel)].filter(Boolean).join(' · ')}
        title={`${greeting()}, ${greetName(user.displayName)}`}
        docTitle="דף הבית"
        sub={whole ? undefined : 'תמונת המצב שלך, והדברים שצריכים אותך היום.'}
        actions={
          <>
            {whole && (
              <button className="btn" data-keep aria-expanded={words} aria-controls="task-in-words" onClick={() => setWords(!words)}>
                <Icon name="zap" /> משימה במשפט אחד
              </button>
            )}
            <button className="btn" onClick={() => navigate('/briefing')}>
              <Icon name="sun" /> תדריך בוקר
            </button>
            {/* on a phone the bar at the bottom has the tasks */}
            <Link className={`btn${whole ? ' hide-mobile' : ''}`} to="/my">
              <Icon name="my" /> המשימות שלי
            </Link>
          </>
        }
      />
      {/* on a phone still in its browser: the app for its home screen */}
      <PhoneNudge />
      <ErrorBox error={error} />
      {error && (
        <button className="btn mb-12" onClick={() => void reload()}>
          <Icon name="repeat" /> ניסיון נוסף
        </button>
      )}
      {loading && !data ? (
        <Loading rows={4} />
      ) : data ? (
        <div className="fade-in col gap-16">
          {whole && words && (
            <div className="card panel-words" id="task-in-words">
              <WordsForm autoFocus />
            </div>
          )}
          <SetupNudge />
          <PendingAnnouncements />
          {whole ? <Panel data={data} panel={panel} /> : <Own data={data} userId={user.id} />}
          <TwoStepNudge />
        </div>
      ) : null}
    </div>
  );
}

/** anyone but the commander: their own numbers, what needs them, and today */
function Own({ data, userId }: { data: DashboardData; userId: number }) {
  const mine = `&owner=${userId}`;
  return (
    <>
      <div className="stats dashboard-stats" aria-label="סיכום המשימות">
        <Stat n={data.stats.today} icon="sun" label="לביצוע היום" hint="משימות לסיום היום" to={`/tasks?scope=today${mine}`} />
        <Stat n={data.stats.overdue} icon="clock" label="באיחור" hint="עבר המועד, נדרש טיפול" alert={data.stats.overdue > 0} to={`/tasks?scope=overdue${mine}`} />
        <Stat n={data.stats.week} icon="calendar" label="לביצוע השבוע" hint="ב-7 הימים הקרובים" to={`/tasks?scope=week${mine}`} />
        <Stat n={data.stats.doneThisWeek} icon="check" label="הושלמו השבוע" hint="נסגרו מתחילת השבוע" to={`/tasks?scope=done${mine}`} />
      </div>
      <TaskInWords />
      <div className="dashboard-workspace">
        <TodayEvents events={data.todayEvents} />
        <Attention items={data.attention} />
      </div>
    </>
  );
}

const NO_EVENTS: ExternalEvent[] = [];

/** the commander's control panel: the whole course */
function Panel({ data, panel }: { data: DashboardData; panel: PanelData | undefined }) {
  const today = todayKey();
  const tomorrow = tomorrowKey();
  // the course's day as the calendar shows it: with the Google calendars connected to it
  const external = useApi<ExternalEvent[]>(`/api/calendar/external?from=${today}&to=${tomorrow}`, ['events']).data ?? NO_EVENTS;
  const events = useMemo(() => dayWithCalendars(data.todayEvents, external, today), [data.todayEvents, external, today]);
  const next = useMemo(() => (panel?.tomorrow.date === tomorrow ? firstOf(panel.tomorrow.events, external, tomorrow) : null), [panel, external, tomorrow]);
  const [filter, setFilter] = useState('all');
  const attention = useRef<HTMLDivElement>(null);
  return (
    <>
      <PanelTiles
        data={data}
        panel={panel}
        onApprovals={() => {
          setFilter('approve');
          attention.current?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        }}
      />
      <div className="panel-grid">
        <div className="panel-col is-first">
          <div className="panel-attention" ref={attention}>
            <Attention items={data.attention} brief room={panel?.waiting.length ? 6 : 8} filter={filter} onFilter={setFilter} />
          </div>
          <WaitingCard panel={panel} />
        </div>
        <div className="panel-col">
          <TodayEvents events={events} next={next} />
          <AheadCard />
          <WeeklyCard />
        </div>
        <div className="panel-col is-wide">
          <PrepCard data={data} panel={panel} />
          <TracksCard />
        </div>
        <CadetsCard panel={panel} />
        <TeamsCard data={data} panel={panel} />
      </div>
    </>
  );
}

/** a task in one sentence: who, what and by when */
function TaskInWords() {
  return (
    <details className="dashboard-command-details">
      <summary>
        <Icon name="zap" />
        <span className="grow strong">משימה במשפט אחד</span>
        <span className="small muted hide-mobile">מי, מה ועד מתי</span>
        <Icon name="chevronDown" />
      </summary>
      <WordsForm />
    </details>
  );
}

function WordsForm({ autoFocus }: { autoFocus?: boolean }) {
  const newTask = useNewTask();
  const [cmd, setCmd] = useState('');
  return (
    <form
      className="dashboard-command"
      onSubmit={(e) => {
        e.preventDefault();
        if (!cmd.trim()) return newTask();
        newTask({ text: cmd.trim(), heading: 'פקודה מהירה' }, () => setCmd(''));
      }}
    >
      <label htmlFor="dashboard-command" className="sr-only">
        משימה במשפט אחד
      </label>
      <input
        id="dashboard-command"
        className="input"
        value={cmd}
        autoFocus={autoFocus}
        onChange={(e) => setCmd(e.target.value)}
        placeholder='למשל: מפק"צ 2 להכין תדריך עד מחר ב-12:00'
        aria-describedby="command-hint"
      />
      <button className="btn btn-primary" type="submit">
        <Icon name="plus" /> יצירת משימה
      </button>
      <span id="command-hint" className="tiny muted">
        כותבים מי, מה ועד מתי. אפשר לבדוק ולערוך לפני השליחה.
      </span>
    </form>
  );
}

function Stat({ n, icon, label, hint, alert, to }: { n: number; icon: string; label: string; hint: string; alert?: boolean; to: string }) {
  return (
    <Link className={`card stat${alert ? ' alert' : ''}`} to={to}>
      <span className="stat-heading">
        <span className="stat-label">{label}</span>
        <Icon name={icon} />
      </span>
      <span className="stat-num">
        <CountUp value={n} />
      </span>
      <span className="stat-footer">
        <span className="stat-hint">{hint}</span>
        <Icon name="chevronLeft" size={16} />
      </span>
    </Link>
  );
}

// Lanes follow the colour language of section 18: red first, then decisions,
// then what is about to slip, then quiet signals.
const LANES: { key: string; label: string; title: string; tone: string; kinds: AttentionKind[] }[] = [
  { key: 'red', label: 'דחוף', title: 'באיחור, חסמים והחלטות', tone: 'red', kinds: ['decision', 'overdue'] },
  { key: 'approve', label: 'לאישורך', title: 'ממתין לאישורך', tone: 'blue', kinds: ['approval', 'request'] },
  { key: 'soon', label: 'בקרוב', title: 'דד-ליין ב-24 השעות הקרובות', tone: 'orange', kinds: ['due_soon'] },
  { key: 'risk', label: 'שבועות בסיכון', title: 'שבועות בסיכון', tone: 'orange', kinds: ['readiness'] },
  { key: 'quiet', label: 'למעקב', title: 'חסמים, עומס, היעדרויות ומשימות שלא עודכנו', tone: 'yellow', kinds: ['blocked', 'stale', 'overload', 'away'] },
  { key: 'learn', label: 'למידה', title: 'למידה ושיפור', tone: 'purple', kinds: ['debrief', 'lessons'] },
];
const LANE_LIMIT = 4;

/** an item's key by what it is (not where it stands), so a refreshed list keeps telling the same items apart */
function attnKeys(items: AttentionItem[]): string[] {
  const seen = new Map<string, number>();
  return items.map((i) => {
    const k = [i.kind, i.taskId, i.weekId, i.userId, i.requestId, i.title].join('|');
    const n = seen.get(k) ?? 0;
    seen.set(k, n + 1);
    return n ? `${k}#${n}` : k;
  });
}

/** what an item is about: a task or a request stays one thing when it moves on (due soon, then late) */
const subjectOf = (i: AttentionItem) => (i.taskId ? `t${i.taskId}` : i.requestId ? `r${i.requestId}` : [i.kind, i.weekId, i.userId, i.title].join('|'));
/** these go by the calendar (an absence over, a week begun), not because someone took care of them */
const PASSING: ReadonlySet<AttentionKind> = new Set(['away', 'overload', 'readiness']);

/** in brief, how many of each lane before the rest is asked for: a glance over all of them, the red ones most */
const BRIEF: Record<string, number> = { red: 3, approve: 2, soon: 1, risk: 1, quiet: 1, learn: 0 };

/** how many rows of each lane fit in `room`: each lane's own few, then what is left over, by the lanes' order */
export function briefRows(lanes: { key: string; n: number }[], room: number): Record<string, number> {
  const out: Record<string, number> = {};
  let left = room;
  for (const want of [(key: string) => BRIEF[key] ?? 0, () => Infinity]) {
    for (const l of lanes) {
      const more = Math.min(l.n - (out[l.key] ?? 0), want(l.key), left);
      out[l.key] = (out[l.key] ?? 0) + more;
      left -= more;
    }
  }
  return out;
}

/** `brief`: on the control panel - the first few of each lane (`room` in all), and the whole list a tap away */
function Attention({ items, brief, room = 8, filter: asked, onFilter }: { items: AttentionItem[]; brief?: boolean; room?: number; filter?: string; onFilter?: (key: string) => void }) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [own, setOwn] = useState('all');
  const filter = asked ?? own;
  const setFilter = onFilter ?? setOwn;
  const [everything, setEverything] = useState(false);
  const phone = useMedia(BOTTOM_BAR_MEDIA);
  // decided here: out of the counts once its row has folded away (the list catches up a moment later)
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [cleared, setCleared] = useState(false);

  const keyed = useMemo(() => {
    const keys = attnKeys(items);
    return items.map((i, idx) => ({ i, key: keys[idx] }));
  }, [items]);
  // taken care of somewhere else (the task done, the request decided - from the bell, by its owner): it
  // says so where it stood, then folds away; one that only moved on (due soon, now late) just moves
  const subjects = useMemo(() => new Set(keyed.map((x) => subjectOf(x.i))), [keyed]);
  const leaving = useLeaving(keyed, (x) => x.key, (k, last) => !gone.has(k) && !PASSING.has(last.i.kind) && !subjects.has(subjectOf(last.i)) && last);
  const left = keyed.filter((x) => !gone.has(x.key));
  const going = leaving.rows.length > keyed.length;
  // a blocker the owner escalated to the commander belongs with the red items
  const laneOf = (i: AttentionItem) => (i.kind === 'blocked' && i.tone === 'red' ? 'red' : LANES.find((l) => l.kinds.includes(i.kind))?.key);
  const lanes = LANES.map((l) => {
    const rows = leaving.rows.filter((x) => laneOf(x.i) === l.key);
    const n = left.filter((x) => laneOf(x.i) === l.key).length;
    // its last one going: the lane goes with it
    const phases = n ? [] : rows.map((x) => leaving.phaseOf(x.key)).filter(Boolean);
    return { ...l, items: rows, left: n, phase: phases.length ? (phases.includes('done') ? ('done' as const) : ('fold' as const)) : undefined };
  });
  const visible = lanes.filter((l) => (l.left || l.phase) && (filter === 'all' || l.key === filter));
  const short = !!brief && filter === 'all' && !everything;
  const quota = short ? briefRows(visible.map((l) => ({ key: l.key, n: l.items.length })), phone ? 5 : room) : null;
  const laneLimit = brief ? 8 : LANE_LIMIT;
  const decided = (key: string) =>
    setTimeout(() => {
      setGone((g) => {
        const next = new Set(g).add(key);
        if (keyed.every((x) => next.has(x.key))) setCleared(true);
        return next;
      });
    }, 700);

  return (
    <section className={`card dashboard-attention${brief ? ' is-brief' : ''}`} aria-labelledby="attn-title">
      <div className="card-head">
        <span className="dashboard-section-icon">
          <Icon name="target" />
        </span>
        <div className="grow">
          <h2 id="attn-title">לטיפול שלך</h2>
          {!brief && <p className="small muted">מהדחוף ביותר ועד הדברים שכדאי לעקוב אחריהם</p>}
        </div>
        <span className="badge" aria-label={`${left.length} פריטים לטיפול`} key={left.length}>
          {left.length}
        </span>
      </div>
      {(left.length > 0 || going) && (
        <div className="attention-filters" role="group" aria-label="סינון פריטים לטיפול">
          <button className={`chip${filter === 'all' ? ' on' : ''}`} aria-pressed={filter === 'all'} aria-controls="attention-results" onClick={() => setFilter('all')}>
            הכל <span>{left.length}</span>
          </button>
          {lanes
            .filter((l) => l.left || filter === l.key)
            .map((l) => (
              <button
                key={l.key}
                className={`chip${filter === l.key ? ' on' : ''}`}
                aria-pressed={filter === l.key}
                aria-controls="attention-results"
                onClick={() => setFilter(l.key)}
              >
                <span className={`dot t-${l.tone}`} />
                {l.label}
                <span>{l.left}</span>
              </button>
            ))}
        </div>
      )}
      <div id="attention-results">
        {left.length === 0 && !going ? (
          <div className={cleared ? 'just-cleared attention-cleared' : undefined}>
            <Empty
              mark={cleared ? <CheckMark size={44} /> : undefined}
              title="הכל מתקדם כמתוכנן"
              text={cleared ? 'טיפלת בכל מה שחיכה לך. דברים חדשים יופיעו כאן כשיגיעו.' : 'אין חריגות שמחייבות את התערבותך כרגע.'}
            />
          </div>
        ) : visible.length === 0 ? (
          <Empty
            icon="check"
            title="אין כרגע פריטים בקבוצה הזו"
            text={
              <button className="btn btn-ghost" onClick={() => setFilter('all')}>
                לכל הפריטים
              </button>
            }
          />
        ) : (
          visible.map((l) => {
            const all = !!expanded[l.key];
            const list = quota ? l.items.slice(0, quota[l.key]) : all ? l.items : l.items.slice(0, laneLimit);
            if (!list.length) return null;
            return (
              <div key={l.key} className={leaveClass(l.phase)}>
                <div id={`lane-${l.key}`} className="attn">
                  {!quota && (
                    <div className="group-title attention-group-title">
                      <span className={`dot t-${l.tone}`} />
                      <span>{l.title}</span>
                      {l.left > 0 && <span className="n">{l.left}</span>}
                      <span className="line" />
                    </div>
                  )}
                  {list.map(({ i, key }) => (
                    <AttentionRow key={key} i={i} onDecided={() => decided(key)} leaving={leaving.phaseOf(key)} />
                  ))}
                  {!quota && l.items.length > laneLimit && (
                    <button className="btn btn-ghost attention-more" aria-expanded={all} onClick={() => setExpanded({ ...expanded, [l.key]: !all })}>
                      {all ? 'הצג פחות' : `הצג עוד ${l.items.length - laneLimit}`}
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
      {brief && filter === 'all' && (everything || Object.values(quota ?? {}).reduce((n, x) => n + x, 0) < left.length) && (
        <button className="btn btn-ghost attention-more" aria-expanded={everything} aria-controls="attention-results" onClick={() => setEverything(!everything)}>
          {everything ? 'בקצרה' : `לרשימה המלאה · ${left.length}`}
        </button>
      )}
    </section>
  );
}

const destination = (i: AttentionItem) => i.link || (i.taskId ? `/tasks/${i.taskId}` : i.weekId ? `/weeks/${i.weekId}` : i.userId ? `/team/${i.userId}` : '/tasks');

/** one thing that needs the commander: approved or rejected right here, it says so and folds away - and
 *  so does one taken care of elsewhere meanwhile (leaving) */
function AttentionRow({ i, onDecided, leaving }: { i: AttentionItem; onDecided: () => void; leaving?: LeavePhase }) {
  const d = useDecision(onDecided);
  // a debrief or an activity file is read before it is approved: on its own screen
  const decides = (i.kind === 'approval' && !!i.taskId) || i.kind === 'request';
  const approve = () =>
    void d.decide(
      'approved',
      () => (i.kind === 'approval' && i.taskId ? api.post(`/api/tasks/${i.taskId}/transition`, { action: 'approve' }) : api.post(`/api/requests/${i.requestId}/decide`, { approve: true })),
      i.kind === 'approval' ? 'המשימה אושרה ונסגרה' : 'הבקשה אושרה',
    );
  const reject = () => void d.decide('rejected', () => api.post(`/api/requests/${i.requestId}/decide`, { approve: false }), 'הבקשה נדחתה');
  return (
    <div className={`swipe-wrap attn-decide${d.fold || leaving === 'fold' ? ' is-removing' : ''}${leaving ? ' is-finished' : ''}`}>
      <div className="swipe-row">
        <div className={`attn-item dashboard-attn-item t-${i.tone}`}>
          <Link className="attention-link" to={destination(i)}>
            <span className="attn-bar" />
            <div style={{ minWidth: 0 }}>
              <div className="attn-kind">
                {KIND_LABEL[i.kind]}
                {i.count && i.count > 1 ? ` · ${i.count} אנשי סגל` : ''}
              </div>
              <div className="attn-title">{i.title}</div>
              <div className="attn-sub">
                {[i.ownerName && `אחראי: ${i.ownerName}`, i.deadline && `דד-ליין: ${fmtDeadline(i.deadline)}`, i.subtitle].filter(Boolean).join(' · ')}
              </div>
              {d.error && <div className="tiny text-red">{d.error}</div>}
            </div>
            <Icon name="chevronLeft" className="faint" size={18} />
          </Link>
          {leaving && !d.verdict ? (
            <div className="attention-actions">
              <span className="verdict-pill t-green" role="status">
                <Icon name="check" size={15} />
                טופל
              </span>
            </div>
          ) : (
            decides &&
            (d.verdict ? (
              <div className="attention-actions">
                <Decided verdict={d.verdict} />
              </div>
            ) : (
              <div className="row gap-6 attention-actions">
                <button className="btn btn-sm btn-primary" onClick={approve} aria-label={`אישור: ${i.title}`}>
                  אשר
                </button>
                {i.kind === 'request' && (
                  <button className="btn btn-sm" onClick={reject} aria-label={`דחייה: ${i.title}`}>
                    דחה
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

/** the course's tracks in a glance: those with tasks, what needs attention first */
function TracksCard() {
  const { tracks } = useSession();
  const live = tracks
    .filter((t) => t.totalTasks > 0)
    .sort((a, b) => b.overdueTasks - a.overdueTasks || a.readiness - b.readiness)
    .slice(0, 6);
  const noLead = tracks.filter((t) => !t.leadId).length;
  if (!tracks.length) return null;
  return (
    <section className="card" aria-label="צירים בקורס">
      <div className="card-head">
        <Icon name="route" />
        <h3 className="grow">צירים בקורס</h3>
        <Link className="btn btn-ghost btn-sm" to="/tracks">
          לכל הצירים
          <Icon name="chevronLeft" size={15} />
        </Link>
      </div>
      {live.length === 0 ? (
        <div className="card-body small muted">עדיין אין משימות בצירים. משימה נכנסת לציר לפי השדה "ציר בקורס" שלה.</div>
      ) : (
        live.map((t) => (
          <Link key={t.id} to={`/tracks/${t.id}`} className="health track-line">
            <span className="strong track-line-name">{t.name}</span>
            <div className="grow track-line-bar">
              <Bar value={t.readiness} label={`מוכנות ${t.name}`} />
            </div>
            <span className="mono tiny track-line-count">
              {t.doneTasks}/{t.totalTasks}
            </span>
            <span className="track-line-flag">{t.overdueTasks > 0 && <span className="badge t-red">{t.overdueTasks} באיחור</span>}</span>
          </Link>
        ))
      )}
      {noLead > 0 && (
        <div className="card-body tiny muted" style={{ paddingTop: 8 }}>
          {noLead === tracks.length ? 'לאף ציר עוד לא נקבע אחראי' : `${noLead} צירים בלי אחראי`} - <Link to="/tracks">קביעת אחראים</Link>
        </div>
      )}
    </section>
  );
}

/** today, by the hour: what goes on now and what comes next first; `next` - how tomorrow starts, on the control panel */
function TodayEvents({ events: todayEvents, next }: { events: DayEvent[]; next?: ReturnType<typeof firstOf> }) {
  const [expanded, setExpanded] = useState(false);
  const today = todayKey();
  const nowTime = fmtTime(new Date().toISOString());
  // with no hour of its own (all day, or some days): said once above the hours, not something that passed at 01:00
  const { hours, allDay } = useMemo(() => ({ hours: todayEvents.filter((e) => !e.allDay), allDay: todayEvents.filter((e) => e.allDay) }), [todayEvents]);
  const live = nowAndNext(hours, today, nowTime);
  const nowMin = Number(nowTime.slice(0, 2)) * 60 + Number(nowTime.slice(3, 5));
  // what is over is out of the way - one line at the top that opens to it; one that ends while the page is
  // open goes there (a moment, then folded), as in the schedule (components/Agenda.tsx)
  const liveNow = live.now?.id;
  const { over, ahead } = useMemo(() => {
    const ended = (e: DayEvent) => e.id !== liveNow && endMinutes(e) <= nowMin;
    return { over: hours.filter(ended), ahead: hours.filter((e) => !ended(e)) };
  }, [hours, nowMin, liveNow]);
  const leaving = useLeaving(ahead, (e) => e.id, (id) => over.find((e) => e.id === id));
  // folded, the three that come next (the one going on first); one leaving stays until it has folded
  const shown = new Set((expanded ? ahead : ahead.slice(0, 3)).map((e) => e.id));
  const events = leaving.rows.filter((e) => shown.has(e.id) || leaving.phaseOf(e.id));
  const row = (e: DayEvent) => {
    const isNow = live.now?.id === e.id;
    const isNext = live.next?.id === e.id;
    const past = !isNow && endMinutes(e) <= nowMin;
    return (
      <Link key={e.id} className={`dashboard-event${isNow ? ' is-now' : ''}${past ? ' is-past' : ''}`} to={e.external ? `/schedule?date=${today}` : `/schedule?date=${e.date}&event=${e.id}`}>
        <span className="dashboard-event-time mono">
          <b>{e.startTime}</b>
          {e.endTime && <span>{e.endTime}</span>}
        </span>
        <span className="dashboard-event-marker" aria-hidden="true" />
        <span className="grow">
          <b>{e.title}</b>
          {isNow && <span className="badge t-orange dashboard-event-when">עכשיו · {leftMinutes(live.left)}</span>}
          {isNext && <span className="badge t-blue dashboard-event-when">{inMinutes(live.until)}</span>}
          {(e.location || e.ownerName) && <span className="dashboard-event-detail">{[e.location, e.ownerName].filter(Boolean).join(' · ')}</span>}
          {isNow && (
            <span className="un-bar dashboard-event-bar" aria-hidden="true">
              <i style={{ inlineSize: `${Math.round(live.progress * 100)}%` }} />
            </span>
          )}
        </span>
        {e.taskTotal > 0 && (
          <span className={`badge ${e.taskDone < e.taskTotal ? 't-orange' : 't-green'}`} title="משימות הכנה שהושלמו">
            <span className="mono">
              {e.taskDone}/{e.taskTotal}
            </span>
            <span className="sr-only"> משימות הכנה שהושלמו</span>
          </span>
        )}
      </Link>
    );
  };
  return (
    <section className="card dashboard-schedule" aria-labelledby="today-title">
      <div className="card-head">
        <Icon name="calendar" />
        <h3 id="today-title" className="grow">
          לו"ז היום
        </h3>
        <Link className="btn btn-ghost btn-sm" to="/schedule">
          ללו"ז המלא
          <Icon name="chevronLeft" size={15} />
        </Link>
      </div>
      {allDay.length > 0 && (
        <div className="dashboard-all-day small">
          <span className="muted">כל היום</span> {allDay.map((e) => e.title).join(' · ')}
        </div>
      )}
      {todayEvents.length === 0 ? (
        <div className="card-body small muted">
          אין אירועים מתוכננים להיום.{' '}
          <Link to="/schedule?new=1" className="dashboard-inline-link">
            הוספת אירוע
          </Link>
        </div>
      ) : (
        <>
          <DoneDrawer row id="dashboard-earlier" count={over.length} label="מוקדם יותר היום">
            {over.map(row)}
          </DoneDrawer>
          {events.length === 0 ? (
            <div className="card-body small muted dashboard-day-over">אין עוד אירועים היום</div>
          ) : (
            events.map((e) => (
              <div key={e.id} className={leaveClass(leaving.phaseOf(e.id))}>
                {row(e)}
              </div>
            ))
          )}
        </>
      )}
      {ahead.length > 3 && (
        <button className="btn btn-ghost agenda-more" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'הצג פחות' : `עוד ${ahead.length - 3} אירועים היום`}
          <Icon name="chevronDown" size={16} />
        </button>
      )}
      {next && (
        <Link className="dashboard-tomorrow small" to={`/schedule?date=${next.date}`}>
          <b>מחר</b>
          <span className="grow">
            {next.time && <span className="mono">{next.time}</span>} {next.title}
          </span>
          {next.more > 0 && <span className="muted">ועוד {next.more}</span>}
        </Link>
      )}
    </section>
  );
}

/** A new course: the few steps that make the system useful, until they are done. */
const NUDGE_KEY = 'kks.twoStepNudge';

/** the commander's account opens everything: until two-step sign-in is on, a reminder (can wait a week) */
function TwoStepNudge() {
  const { user, viewing, isCommander } = useSession();
  const navigate = useNavigate();
  const [later, setLater] = useState(() => {
    try {
      return Number(localStorage.getItem(NUDGE_KEY) ?? 0) > Date.now();
    } catch {
      return false;
    }
  });
  if (!isCommander || user.twoFactor || viewing || later) return null;
  const wait = () => {
    try {
      localStorage.setItem(NUDGE_KEY, String(Date.now() + 7 * 86_400_000));
    } catch {
      /* this visit only */
    }
    setLater(true);
  };
  return (
    <div className="card card-pad row wrap setup-nudge">
      <Icon name="shield" />
      <div className="grow">
        <div className="strong">אימות דו-שלבי לחשבון מפקד הקורס</div>
        <div className="small muted">החשבון שלך פותח את כל נתוני הקורס. עם קוד מאפליקציה בטלפון, גם מי שיודע את הסיסמה לא ייכנס. לוקח דקה.</div>
      </div>
      <div className="setup-nudge-actions">
        <button className="btn btn-primary" onClick={() => navigate('/settings#security')}>
          הפעלה
        </button>
        <button className="btn btn-ghost" onClick={wait}>
          בשבוע הבא
        </button>
      </div>
    </div>
  );
}

function SetupNudge() {
  const { settings, weeks, staff } = useSession();
  const navigate = useNavigate();
  const steps = [
    { done: !!settings.startDate && !!settings.endDate, label: 'תאריכי הקורס' },
    { done: staff.length > 0, label: 'אנשי הסגל' },
    { done: weeks.length > 0, label: 'שבועות הקורס' },
  ];
  const next = steps.find((s) => !s.done);
  if (!next) return null;
  const done = steps.filter((s) => s.done).length;
  return (
    <div className="card card-pad row wrap setup-nudge">
      <Icon name="flag" />
      <div className="grow">
        <div className="strong">
          הקמת הקורס - {done} מתוך {steps.length}
        </div>
        <div className="small muted">הצעד הבא: {next.label}. אחרי ההקמה המערכת מתחילה לעבוד בשבילך - משימות, לו"ז ותמונת מצב.</div>
      </div>
      <div className="setup-nudge-actions">
        <button className="btn btn-primary" onClick={() => navigate('/settings')}>
          להמשך ההקמה
        </button>
      </div>
    </div>
  );
}
