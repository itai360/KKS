// The three-week plan (אישור תוכניות תלת שבועי, server/src/plans.ts): the week now and the three after it
// in one document, to present the coming weeks to the commander above at once - day by day, the
// milestones and how ready they are, each week's goals and where its own plan stands, the risks, the
// staff, the cadets and what is asked of the commander above - and to record their approval. The arrows
// (and a swipe on a phone) move it a week back or on.

import { Fragment, useEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { Link, useParams } from 'react-router';
import { ABSENCE_REASON_LABELS } from '@shared/constants';
import { addDays, diffDays, shortDate, weekdayName } from '@shared/dates';
import type { PlanEvent, PlanLessonMark, PreviousWeekDebriefs, ThreeWeekPlan, ThreeWeekWeek, Week } from '@shared/types';
import { DocPager, ShareButton, useDocNav, type DocLink, WordButton } from '../components/DocNav';
import { FoldTitle, useFolds, wholeForWord } from '../components/DocFold';
import { PlanCalendars } from '../components/GoogleCalendar';
import { Icon } from '../components/Icon';
import { usePreviousWeekDebriefs, WeekPreviousDebriefs } from '../components/PreviousDebriefs';
import { ApproveDialog, LessonMarkControl, RisksDialog, RisksTable, SignOff, dateRange, EditButton, EditDialog, KIND_LABELS, PLAN_STATUS, Prep, StatusSteps, whenOf, Wording, RequestList, VisitLine } from '../components/PlanParts';
import { SectionRail, type RailItem } from '../components/SectionRail';
import { useToast } from '../components/Toasts';
import { Empty, Loading, Modal, PageError, PageHead } from '../components/ui';
import { api } from '../lib/api';
import { todayKey } from '../lib/format';
import { haptic } from '../lib/haptics';
import { emitLocalChange } from '../lib/realtime';
import { useSession } from '../lib/session';
import { usePageTitle } from '../lib/title';
import { useReloadWhileLoading } from '../lib/reloadWhileLoading';
import { useApi } from '../lib/useApi';
import { SearchInput } from '../components/SearchInput';

const TOPICS = ['plans', 'weeks', 'events', 'tasks', 'users', 'cadets', 'debriefs', 'settings'];
const NAME = 'אישור תוכניות תלת שבועי';
/** "של ארבעת השבועות" - what the approval keeps */
const SCOPE = ['של השבוע', 'של השבוע', 'של שני השבועות', 'של שלושת השבועות', 'של ארבעת השבועות'];

/** the days of a week, first to last - and the days after it up to the next week (a weekend), to a row of seven */
function daysOf(w: Week, next: Week | undefined): string[] {
  const gap = next ? addDays(next.startDate, -1) : w.endDate;
  const row = addDays(w.startDate, 6);
  const until = gap > w.endDate ? (gap < row ? gap : row > w.endDate ? row : w.endDate) : w.endDate;
  const out: string[] = [];
  for (let d = w.startDate; d <= until && out.length < 14; d = addDays(d, 1)) out.push(d);
  return out;
}

/** "היום", "מחר", "בעוד 5 ימים" - or that it is behind */
function untilLabel(date: string, today: string): string {
  const n = diffDays(date, today);
  return n < 0 ? 'עבר' : n === 0 ? 'היום' : n === 1 ? 'מחר' : n === 2 ? 'בעוד יומיים' : `בעוד ${n} ימים`;
}

const weeksLabel = (a: number, b: number) => (a === b ? `שבוע ${a}` : `שבועות ${a}-${b}`);

/** how far a week's preparation tasks are */
function Readiness({ w }: { w: Week }) {
  if (!w.totalTasks) return <span className="muted">אין משימות הכנה</span>;
  return (
    <span className="tw-ready">
      <span className="bar" aria-hidden="true">
        <span style={{ width: `${w.readiness}%` }} className={w.readiness === 100 ? 'ok' : w.readiness < 50 ? 'low' : ''} />
      </span>
      <span className="mono">
        {w.readiness}% ({w.doneTasks}/{w.totalTasks})
      </span>
      {w.overdueTasks > 0 && <span className="text-red strong">{w.overdueTasks} באיחור</span>}
    </span>
  );
}

/** a week at a glance: where its own plan stands, its lead, how ready it is, its key activities */
function WeekCard({ part, today, previous }: { part: ThreeWeekWeek; today: string; previous: PreviousWeekDebriefs | null }) {
  const { week: w, plan, key } = part;
  const now = w.startDate <= today && w.endDate >= today;
  const main = key.filter((e) => e.main);
  const shown = main.length ? main : key.slice(0, 5);
  return (
    <div className={`plan-week tw-week${now ? ' this' : ''}`}>
      <div className="row gap-6 wrap">
        {now && <span className="badge t-orange">השבוע</span>}
        <Link to={`/plans/${w.id}`} className={`badge ${PLAN_STATUS[plan.status].tone}`} title="התוכנית השבועית של השבוע הזה">
          תוכנית שבועית: {PLAN_STATUS[plan.status].label}
        </Link>
        {plan.changed && <span className="badge t-yellow">השתנה מאז האישור</span>}
      </div>
      <Link to={`/weeks/${w.id}`} className="strong tw-week-name">
        שבוע {w.number} · {w.name}
      </Link>
      {w.topic && <div className="small muted">{w.topic}</div>}
      <div className="tiny muted mono">{dateRange(w.startDate, w.endDate)}</div>
      <WeekPreviousDebriefs weekId={w.id} all={previous} />
      <div className="tiny tw-week-facts">
        <span>
          <span className="muted">אחראי השבוע: </span>
          {w.leadName ?? <span className="text-orange">לא נקבע</span>}
        </span>
        <span>
          <span className="muted">מוכנות: </span>
          <Readiness w={w} />
        </span>
      </div>
      {/* the week's main events (exams, כש"ג, committees, exercises, navigations...) - all of them; a week
          without one, its first key events */}
      {shown.length ? (
        <>
          {main.length > 0 && <div className="tiny muted mt-8">מופעים עיקריים</div>}
          <ul>
            {shown.map((e) => (
              <li key={e.key}>
                <span className="mono tiny">
                  {shortDate(e.date)}
                  {e.endDate !== e.date && `-${shortDate(e.endDate)}`}
                </span>{' '}
                {main.length > 0 ? <b>{e.title}</b> : e.title} <span className={`plan-kind k-${e.kind}`}>{KIND_LABELS[e.kind]}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <div className="small muted mt-8">אין עדיין אירועי מפתח</div>
      )}
      {key.length > shown.length && <div className="tiny muted">ועוד {key.length - shown.length} אירועי מפתח</div>}
    </div>
  );
}

/**
 * A key event on a day: its hour, name and kind - a later day of one over several days says it goes on. One
 * added by hand is marked so, and any of them is taken out from here.
 */
function Activity({ e, day, onRemove }: { e: PlanEvent; day: string; onRemove?: (e: PlanEvent) => void }) {
  const goesOn = day !== e.date;
  return (
    <>
      {e.startTime && !goesOn && <span className="mono tiny tw-time">{e.startTime}</span>}
      <span className="tw-act">{e.title}</span>
      {e.pinned && !goesOn && (
        <span className="tw-pin no-print" title='נוסף ידנית ללו"ז המפתח'>
          <Icon name="tack" size={12} />
        </span>
      )}
      {goesOn ? <span className="tiny muted"> (המשך)</span> : <span className={`plan-kind k-${e.kind}`}>{KIND_LABELS[e.kind]}</span>}
      {e.night && !goesOn && <span className="plan-kind k-night">לילה</span>}
      {e.location && !goesOn && <span className="tiny muted tw-where"> · {e.location}</span>}
      {!goesOn && onRemove && (
        <button type="button" className="tw-unpin no-print" onClick={() => onRemove(e)} aria-label={`הוצאת "${e.title}" מלו"ז המפתח`} title='הוצאה מלו"ז המפתח'>
          <Icon name="x" size={12} />
        </button>
      )}
    </>
  );
}

/** some days of the period: one tapped in the key schedule, or the empty days a phone folds into one line */
interface Days {
  from: string;
  to: string;
}

/** "ראשון 15.11", or "שישי-שבת 20.11-21.11" */
const daysLabel = ({ from, to }: Days) => (from === to ? `${weekdayName(from)} ${shortDate(from)}` : `${weekdayName(from)}-${weekdayName(to)} ${dateRange(from, to)}`);

/** a long list is searched; a day's few are seen at a glance */
const SEARCH_FROM = 9;

/**
 * More of the schedule into the key schedule: the activities the rules did not take for main blocks
 * (lessons, meetings) - of the day tapped, or of the whole period, day by day. The ones ticked become key
 * events here and in their week's plan.
 */
function KeyAdd({ weekId, days: asked, onClose }: { weekId: number; days: Days | null; onClose: () => void }) {
  const toast = useToast();
  const { data, error, loading } = useApi<PlanEvent[]>(`/api/three-week/${weekId}/candidates`, ['plans', 'events']);
  // the days tapped - and from them, the whole period
  const [only, setOnly] = useState(asked);
  const [q, setQ] = useState('');
  const [chosen, setChosen] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const words = q.trim();
  const pool = (data ?? []).filter((e) => !only || (e.date <= only.to && e.endDate >= only.from));
  const shown = pool.filter((e) => !words || `${e.title} ${e.location}`.includes(words));
  // one that began before the days tapped goes on in them: listed on the first
  const dayOf = (e: PlanEvent) => (only && e.date < only.from ? only.from : e.date);
  const days = [...new Set(shown.map(dayOf))].sort().map((d) => ({ d, events: shown.filter((e) => dayOf(e) === d) }));
  const oneDay = !!only && only.from === only.to;
  const toggle = (k: string) =>
    setChosen((c) => {
      const n = new Set(c);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  const save = async () => {
    setBusy(true);
    try {
      await api.post('/api/plan-key-events', { keys: [...chosen] });
      emitLocalChange('plans');
      haptic('success');
      toast({ title: chosen.size === 1 ? 'האירוע נוסף ללו"ז המפתח' : `${chosen.size} אירועים נוספו ללו"ז המפתח`, tone: 'green' });
      onClose();
    } catch (e) {
      toast({ title: (e as Error).message, tone: 'red' });
      setBusy(false);
    }
  };
  return (
    <Modal
      title='הוספה ללו"ז המפתח'
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-primary" disabled={!chosen.size || busy} onClick={() => void save()}>
            <Icon name="plus" /> {chosen.size ? `הוספה (${chosen.size})` : 'הוספה'}
          </button>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            ביטול
          </button>
        </>
      }
    >
      {only && (
        <div className="ka-only">
          <b>{daysLabel(only)}</b>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOnly(null)}>
            כל התקופה
          </button>
        </div>
      )}
      <p className="small muted ka-intro">
        {only
          ? `מה שיש בלו"ז ${oneDay ? 'ביום הזה' : 'בימים האלה'} ולא נכנס ללו"ז המפתח מעצמו - שיעורים, פגישות ועוד. מה שתסמנו ייכנס לתלת שבועי ולתוכנית של השבוע.`
          : 'אירועים מהלו"ז של התקופה שלא נכנסו ללו"ז המפתח מעצמם - שיעורים, פגישות ועוד. מה שתסמנו ייכנס לתלת שבועי ולתוכנית של השבוע שלו.'}
      </p>
      {(!only || pool.length >= SEARCH_FROM) && (
        <SearchInput className="input ka-search" value={q} placeholder="חיפוש לפי שם או מקום" aria-label="חיפוש אירוע" onValue={setQ} />
      )}
      {error && <p className="small text-red">{error}</p>}
      {loading && !data ? (
        <Loading rows={4} />
      ) : !days.length ? (
        <p className="small muted ka-empty">
          {words ? 'לא נמצא אירוע כזה.' : only ? `אין ${oneDay ? 'ביום הזה' : 'בימים האלה'} אירועים נוספים בלו"ז.` : 'כל האירועים של התקופה כבר בלו"ז המפתח.'}
        </p>
      ) : (
        <div className="ka-days">
          {days.map(({ d, events }) => (
            <div key={d} className="ka-day">
              {/* the day tapped is named above; the period's days, and folded ones, each by its own */}
              {!oneDay && (
                <div className="ka-date">
                  <b>{weekdayName(d)}</b> <span className="mono">{shortDate(d)}</span>
                </div>
              )}
              {events.map((e) => (
                <label key={e.key} className={`ka-row${chosen.has(e.key) ? ' on' : ''}`}>
                  <input type="checkbox" checked={chosen.has(e.key)} onChange={() => toggle(e.key)} />
                  <span className="ka-time mono">{e.date < d ? 'המשך' : (e.startTime ?? 'כל היום')}</span>
                  <span className="ka-title">
                    {e.title}
                    {e.date < d ? (
                      <span className="muted">
                        {' '}
                        · מ-{shortDate(e.date)} עד {shortDate(e.endDate)}
                      </span>
                    ) : (
                      e.endDate !== e.date && <span className="muted"> · עד {shortDate(e.endDate)}</span>
                    )}
                    {e.location && <span className="muted"> · {e.location}</span>}
                  </span>
                  {e.dropped ? <span className="ka-src">הוצא ידנית</span> : e.source === 'calendar' && <span className="ka-src">Google</span>}
                </label>
              ))}
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

/** a day shows this many activities, then says how many more */
const DAY_LINES = 6;

/**
 * One week, day by day: the main blocks of each day (one that began the week before goes on in it). A day
 * tapped opens what else its schedule holds, to add to the key schedule (its + is a keyboard's way there).
 */
function WeekDays({
  part,
  next,
  all,
  today,
  onRemove,
  onDay,
}: {
  part: ThreeWeekWeek;
  next: Week | undefined;
  all: PlanEvent[];
  today: string;
  onRemove?: (e: PlanEvent) => void;
  onDay?: (days: Days) => void;
}) {
  const { week: w } = part;
  const days = daysOf(w, next).map((d) => ({ d, key: all.filter((e) => e.date <= d && e.endDate >= d) }));
  const empty = (i: number) => !!days[i] && !days[i].key.length && days[i].d !== today;
  // a phone lists the days one under the other: days in a row with nothing on them fold into one line there
  const runEnd = (i: number) => {
    let j = i;
    while (empty(j + 1)) j++;
    return j;
  };
  // a tap on the day itself - not on a button in it, nor the end of selecting its text
  const pick = (at: Days) => (ev: MouseEvent<HTMLDivElement>) => {
    if (!onDay || (ev.target as Element).closest('button, a') || getSelection()?.toString()) return;
    onDay(at);
  };
  const plus = (at: Days) =>
    onDay && (
      <button type="button" className="tw-day-add no-print" onClick={() => onDay(at)} aria-label={`הוספה ללו"ז המפתח מהלו"ז של ${daysLabel(at)}`} title='הוספה מהלו"ז של היום'>
        <Icon name="plus" size={14} />
      </button>
    );
  const pickable = onDay ? ' is-pickable' : '';
  return (
    <div className="tw-block">
      <h3>
        שבוע {w.number} · {w.name} <span className="tiny muted mono">{dateRange(w.startDate, w.endDate)}</span>
      </h3>
      <div className="tw-days" style={{ '--days': days.length } as CSSProperties}>
        {days.map(({ d, key }, i) => {
          const starts = empty(i) && !empty(i - 1) && runEnd(i) > i;
          const inRun = empty(i) && (empty(i - 1) || runEnd(i) > i);
          const run = starts ? days[runEnd(i)].d : null;
          return (
            <Fragment key={d}>
              {/* only a phone shows it (the days in it are hidden there): tapped, what those days hold */}
              {run && (
                <div className={`tw-day tw-run is-empty${pickable}`} onClick={pick({ from: d, to: run })}>
                  <div className="tw-day-head">
                    <b>
                      {weekdayName(d)}-{weekdayName(run)}
                    </b>
                    {plus({ from: d, to: run })}
                    <span className="mono">{dateRange(d, run)}</span>
                  </div>
                  <div className="tiny muted">-</div>
                </div>
              )}
              <div
                className={`tw-day${d === today ? ' is-today' : ''}${key.length ? '' : ' is-empty'}${d > w.endDate ? ' is-off' : ''}${inRun ? ' in-run' : ''}${pickable}`}
                aria-current={d === today ? 'date' : undefined}
                title={[d > w.endDate && 'אחרי סוף השבוע בקורס', onDay && 'לחיצה - הוספה ללו"ז המפתח מהלו"ז של היום'].filter(Boolean).join(' · ') || undefined}
                onClick={pick({ from: d, to: d })}
              >
                <div className="tw-day-head">
                  <b>{weekdayName(d)}</b>
                  {plus({ from: d, to: d })}
                  <span className="mono">{shortDate(d)}</span>
                </div>
                {key.length > 0 && (
                  <ul>
                    {key.slice(0, DAY_LINES).map((e) => (
                      <li key={e.key}>
                        <Activity e={e} day={d} onRemove={onRemove} />
                      </li>
                    ))}
                  </ul>
                )}
                {key.length > DAY_LINES && <div className="tiny muted">ועוד {key.length - DAY_LINES}</div>}
                {!key.length && <div className="tiny muted">-</div>}
              </div>
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}

export function ThreeWeekPage() {
  const { weekId } = useParams();
  const toast = useToast();
  const { settings, weeks, readOnly, isCommander } = useSession();
  // each week's debriefs in the previous cycle - fetched once for the four weeks
  const previous = usePreviousWeekDebriefs();
  const { data: doc, error, status, loading, setData, reload } = useApi<ThreeWeekPlan>(weeks.length ? (weekId ? `/api/three-week/${weekId}` : '/api/three-week') : null, TOPICS);
  // a big Google calendar still on its way: the document asks again until its blocks are in
  useReloadWhileLoading(!!doc?.calendars.some((c) => c.loading), reload, doc);
  const [editing, setEditing] = useState(false);
  const [editingRisks, setEditingRisks] = useState(false);
  const [editingRequests, setEditingRequests] = useState(false);
  const [approving, setApproving] = useState(false);
  const [calendars, setCalendars] = useState(false);
  // the parts, closed to their headings until one is opened
  const folds = useFolds();
  // the key schedule by hand: more of the schedule added (of a day tapped, or of the whole period), and any
  // of it taken out (with a way back)
  const [adding, setAdding] = useState<{ days: Days | null } | null>(null);
  const remove = async (e: PlanEvent) => {
    try {
      await api.post('/api/plan-key-events/remove', { key: e.key });
      emitLocalChange('plans');
      toast({
        title: `"${e.title}" הוצא מלו"ז המפתח`,
        action: {
          label: 'ביטול',
          run: () =>
            void api
              .post('/api/plan-key-events', { keys: [e.key] })
              .then(() => emitLocalChange('plans'))
              .catch((err: Error) => toast({ title: err.message, tone: 'red' })),
        },
      });
    } catch (err) {
      toast({ title: (err as Error).message, tone: 'red' });
    }
  };
  // the approval just recorded: its line at the foot of the document comes in, stamped
  const [justApproved, setJustApproved] = useState(false);
  useEffect(() => {
    if (!justApproved) return;
    document.querySelector('.plan-approval')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
    const t = setTimeout(() => setJustApproved(false), 2200);
    return () => clearTimeout(t);
  }, [justApproved]);
  const first = doc?.weeks[0]?.week;
  const last = doc?.weeks[doc.weeks.length - 1]?.week;
  usePageTitle(first && last ? `${NAME} - ${weeksLabel(first.number, last.number)}` : NAME);
  // the four weeks from a week earlier and a week later: the arrows, a swipe on a phone
  const page = useRef<HTMLDivElement>(null);
  const at = weeks.findIndex((x) => x.id === (doc?.startWeekId ?? Number(weekId)));
  const link = (i: number): DocLink | null => {
    const x = weeks[i];
    const y = weeks[Math.min(i + 3, weeks.length - 1)];
    return x ? { to: `/three-week/${x.id}`, label: weeksLabel(x.number, y.number), api: `/api/three-week/${x.id}` } : null;
  };
  const prev = at > 0 ? link(at - 1) : null;
  const next = at >= 0 && at + 1 < weeks.length ? link(at + 1) : null;
  useDocNav({ prev, next, swipe: page });

  if (!weeks.length)
    return (
      <div className="page">
        <PageHead title={NAME} />
        <Empty
          icon="layers"
          title="אין עדיין שבועות בקורס"
          text={
            <>
              התוכנית נבנית לפי שבועות הקורס. <Link to="/weeks">להגדרת השבועות</Link>
            </>
          }
        />
      </div>
    );
  if (loading && !doc)
    return (
      <div className="page" ref={page}>
        <Loading rows={7} />
      </div>
    );
  if (!doc || !first || !last)
    return (
      <div className="page" ref={page}>
        <PageError error={error} status={status} what="התוכנית התלת שבועית" back="/plans" backLabel="לאישור תוכניות" />
      </div>
    );

  const today = todayKey();
  const canEdit = !readOnly;
  const span = doc.weeks.length;
  const label = weeksLabel(first.number, last.number);
  const approvedWeeks = doc.weeks.filter((p) => p.plan.status === 'approved').length;
  const ready = doc.readiness;
  const allKey = doc.weeks.flatMap((p) => p.key);
  const weekOf = (date: string) => doc.weeks.find((p) => p.week.startDate <= date && p.week.endDate >= date)?.week;
  const lessons = doc.weeks.filter((p) => p.lessons.total > 0);

  const save = async (body: Record<string, unknown>, done?: string) => {
    const d = await api.patch<ThreeWeekPlan>(`/api/three-week/${doc.startWeekId}`, body);
    setData(d);
    emitLocalChange('plans');
    if (done) toast({ title: done, tone: 'green' });
  };
  const setStatus = (s: 'draft' | 'ready', done: string) => void save({ status: s }, done).catch((e: Error) => toast({ title: e.message, tone: 'red' }));
  // what was done with a lesson: kept for its week - the week's own plan says the same
  const markLesson = async (weekId: number, body: string, v: PlanLessonMark | null) => {
    try {
      await api.put(`/api/plans/${weekId}/lesson-mark`, { body, status: v?.status ?? null, note: v?.note ?? '' });
      await reload();
      emitLocalChange('plans');
    } catch (e) {
      toast({ title: (e as Error).message, tone: 'red' });
    }
  };

  const parts: RailItem[] = [
    ['tw-bluf', 'השורה התחתונה'],
    ['tw-glance', 'ארבעת השבועות'],
    ['tw-days', 'יום אחר יום'],
    ['tw-milestones', 'אבני דרך'],
    ['tw-goals', 'מטרות'],
    ['tw-risks', 'סיכונים'],
    ['tw-staff', 'סגל'],
    ['tw-cadets', 'צוערים'],
    ...(lessons.length ? [['tw-lessons', 'לקחים']] : []),
    ['tw-requests', 'בקשות'],
  ].map(([id, name], i) => ({ id, label: name, n: i + 1 }));
  const n = (id: string) => parts.find((p) => p.id === id)?.n;

  return (
    <div className="page doc-page" ref={page}>
      <div className="doc-toolbar no-print">
        <DocPager prev={prev} next={next} noun="התוכניות התלת שבועיות" position={doc.current ? 'מהשבוע הנוכחי' : undefined} />
        <StatusSteps status={doc.status} />
        {doc.changes.length > 0 && <span className="badge t-yellow">השתנה מאז האישור</span>}
        <span className="grow" />
        {!doc.current && (
          <Link className="btn btn-ghost" to="/three-week">
            מהשבוע הנוכחי
          </Link>
        )}
        {canEdit && doc.status === 'draft' && (
          <button className="btn" onClick={() => setStatus('ready', 'המסמך מסומן כמוכן להצגה')}>
            <Icon name="check" /> מוכן להצגה
          </button>
        )}
        {canEdit && doc.status === 'ready' && (
          <button className="btn btn-ghost" onClick={() => setStatus('draft', 'המסמך חזר לטיוטה')}>
            חזרה לטיוטה
          </button>
        )}
        {/* approving - and taking an approval back - is the commander's */}
        {canEdit && isCommander && doc.status === 'approved' && (
          <button className="btn btn-ghost" onClick={() => setStatus('ready', 'האישור בוטל')}>
            ביטול האישור
          </button>
        )}
        {canEdit && isCommander && (
          <button className="btn" onClick={() => setApproving(true)}>
            <Icon name="shield" /> {doc.status === 'approved' ? 'עדכון האישור' : 'רישום אישור'}
          </button>
        )}
        <ShareButton title={`${NAME} - ${label}`} />
        <WordButton title={`${NAME} - ${label}`} {...wholeForWord} />
        <button className="btn btn-primary" onClick={() => window.print()}>
          <Icon name="print" /> הדפסה / PDF
        </button>
      </div>

      {/* where the activities come from: the course's schedule and each Google calendar, by the name it has there */}
      <div className={`tw-sources no-print${doc.calendars.some((c) => c.error) ? ' has-error' : ''}`} role="note">
        <Icon name="calendar" size={16} />
        <span className="grow">
          {doc.calendars.length ? (
            <>
              הלבנות העיקריות נמשכות מהלו"ז של הקורס ומ{doc.calendarsFrom === 'plan' ? 'יומן התוכנית' : 'יומני הלו"ז'}:{' '}
              {doc.calendars.map((c, i) => (
                <span key={i}>
                  {i > 0 && ', '}
                  <b>{c.name}</b>{' '}
                  <span className="muted">{c.loading ? '(Google עוד שולח את היומן - הלבנות שלו יופיעו בעוד רגע)' : `(${c.count === 1 ? 'לבנה אחת' : `${c.count} לבנות`} בתקופה)`}</span>
                  {c.error && <span className="text-red"> - {c.error}</span>}
                </span>
              ))}
            </>
          ) : (
            <>הנתונים נמשכים מהלו"ז של הקורס בלבד. כדי למשוך גם את הלבנות העיקריות מיומן Google - בחרו יומן לתוכנית.</>
          )}
        </span>
        {/* connecting a Google calendar is the commander's */}
        {canEdit && isCommander && (
          <button type="button" className={`btn btn-sm${doc.calendarsFrom === 'plan' ? ' btn-ghost' : ''}`} onClick={() => setCalendars(true)}>
            {doc.calendarsFrom === 'plan' ? 'יומן התוכנית' : 'בחירת יומן לתוכנית'}
          </button>
        )}
      </div>

      <SectionRail label="חלקי המסמך" items={parts} onGo={folds.open} />
      <article className="doc plan-doc tw-doc" aria-label={`${NAME} - ${label}`}>
        <header className="doc-head">
          <div className="doc-kicker">{settings.courseName}</div>
          <h1 data-bar-title={`תלת שבועי - ${label}`}>{NAME}</h1>
          <div className="doc-title">
            {label} · {dateRange(first.startDate, last.endDate)}
          </div>
          {doc.current && span > 1 && <div className="small muted">השבוע הנוכחי ו{span === 4 ? 'שלושת השבועות הבאים' : span === 3 ? 'שני השבועות הבאים' : 'השבוע הבא'}</div>}
          <table className="doc-meta">
            <tbody>
              <tr>
                <th>תקופה</th>
                <td className="mono">
                  {dateRange(first.startDate, last.endDate)} ({diffDays(last.endDate, first.startDate) + 1} ימים)
                </td>
                <th>מיקום בקורס</th>
                <td>
                  {doc.position.first === doc.position.last ? `שבוע ${doc.position.first}` : `שבועות ${doc.position.first}-${doc.position.last}`} מתוך {doc.position.total}
                  {doc.position.daysLeft !== null && ` · ${doc.position.daysLeft} ימים לסיום`}
                </td>
              </tr>
              <tr>
                <th>מוכנות</th>
                <td>
                  {ready.total ? `${Math.round((ready.done / ready.total) * 100)}% (${ready.done}/${ready.total} משימות הכנה)` : 'אין משימות הכנה'}
                  {ready.overdue > 0 && <span className="text-red strong"> · {ready.overdue} באיחור</span>}
                </td>
                <th>תוכניות שבועיות</th>
                <td>
                  {approvedWeeks} מתוך {span} אושרו
                </td>
              </tr>
            </tbody>
          </table>
          <div className="plan-progress" role="img" aria-label={`${label} מתוך ${doc.position.total} שבועות בקורס`}>
            {Array.from({ length: doc.position.total }, (_, i) => (
              <span key={i} className={i + 1 < doc.position.first ? 'past' : i + 1 <= doc.position.last ? 'now' : ''} />
            ))}
          </div>
        </header>

        {doc.changes.length > 0 && (
          <div className="plan-changes" role="note">
            <b>השתנה מאז האישור ב-{doc.approval ? shortDate(doc.approval.on) : ''}:</b>
            <ul>
              {doc.changes.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          </div>
        )}

        <section id="tw-bluf" className={folds.cls('tw-bluf')}>
          <div className="plan-h2">
            <FoldTitle folds={folds} id="tw-bluf">{n('tw-bluf')}. השורה התחתונה</FoldTitle>
            <Wording edited={doc.bluf.edited} />
            {canEdit && <EditButton label="השורה התחתונה" onClick={() => setEditing(true)} />}
          </div>
          <p className="plan-bluf">{doc.bluf.text}</p>
        </section>

        <section id="tw-glance" className={folds.cls('tw-glance')}>
          <FoldTitle folds={folds} id="tw-glance">
            {n('tw-glance')}. {span === 4 ? 'ארבעת השבועות' : 'השבועות'} במבט אחד
          </FoldTitle>
          <div className="plan-horizon">
            {doc.weeks.map((p) => (
              <WeekCard key={p.week.id} part={p} today={today} previous={previous} />
            ))}
            {span < 4 && (
              <div className="plan-week end">
                <div className="strong">סיום הקורס</div>
              </div>
            )}
          </div>
        </section>

        <section id="tw-days" className={folds.cls('tw-days')}>
          <div className="tw-days-head">
            <FoldTitle folds={folds} id="tw-days">{n('tw-days')}. לו"ז מפתח - יום אחר יום</FoldTitle>
            {/* more of the schedule, by hand: what the rules did not take but matters here */}
            <button type="button" className="btn btn-sm no-print" onClick={() => setAdding({ days: null })}>
              <Icon name="plus" size={14} /> הוספת אירוע מהלו"ז
            </button>
          </div>
          {doc.weeks.map((p, i) => (
            <WeekDays key={p.week.id} part={p} next={doc.weeks[i + 1]?.week} all={allKey} today={today} onRemove={(e) => void remove(e)} onDay={(days) => setAdding({ days })} />
          ))}
          <p className="tiny muted no-print">
            הלבנות העיקריות, מהלו"ז של הקורס ומיומן התוכנית: מבחנים ובחנים, כש"ג, ועדות, טקסים, תרגילים, ניווטים, מטווחים, ביקורים ובלוקים של כמה ימים. שיעורים, שגרה ופעילויות קטנות לא נכנסים מעצמם - אירוע חשוב מהם מוסיפים בלחיצה על היום, או ב"הוספת אירוע מהלו"ז" (מסומן <Icon name="tack" size={11} />), ואירוע שלא צריך מוציאים ב-×. <Link to="/schedule">ללו"ז המלא</Link>
          </p>
        </section>

        <section id="tw-milestones" className={folds.cls('tw-milestones')}>
          <FoldTitle folds={folds} id="tw-milestones">{n('tw-milestones')}. אבני דרך ומוכנות</FoldTitle>
          {doc.milestones.length ? (
            <table className="doc-table plan-events tw-milestones">
              <thead>
                <tr>
                  <th style={{ width: 120 }}>מתי</th>
                  <th>פעילות</th>
                  <th style={{ width: '16%' }}>אחראי</th>
                  <th style={{ width: 110 }}>הכנות</th>
                  <th style={{ width: 92 }}>עוד</th>
                </tr>
              </thead>
              <tbody>
                {doc.milestones.map((e) => (
                  <tr key={e.key} className={e.endDate < today ? 'done' : ''}>
                    <td className="mono">
                      {whenOf(e)}
                      {e.startTime && e.endDate === e.date && <div className="tiny muted">{e.startTime}{e.endTime ? `-${e.endTime}` : ''}</div>}
                    </td>
                    <td>
                      {e.title} <span className={`plan-kind k-${e.kind}`}>{KIND_LABELS[e.kind]}</span>
                      {e.night && <span className="plan-kind k-night">לילה</span>}
                      <div className="tiny muted">
                        {weekOf(e.date) ? `שבוע ${weekOf(e.date)!.number}` : ''}
                        {e.location && ` · ${e.location}`}
                      </div>
                    </td>
                    {/* an activity from a connected calendar has no one in charge to name */}
                    <td>{e.ownerName ?? (e.source === 'course' ? <span className="text-orange">ללא אחראי</span> : '-')}</td>
                    <td>
                      <Prep e={e} />
                    </td>
                    <td className="small">{untilLabel(e.date, today)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">
              אין עדיין מבחנים, כש"ג, ועדות, טקסים, תרגילים, ניווטים או מטווחים בלו"ז של התקופה. <Link className="no-print" to="/schedule">ללו"ז</Link>
            </p>
          )}
          <h3>מוכנות לפי שבוע</h3>
          <ul className="doc-list tw-ready-list">
            {doc.weeks.map((p) => (
              <li key={p.week.id}>
                <b>
                  שבוע {p.week.number} · {p.week.name}:
                </b>{' '}
                <Readiness w={p.week} />
              </li>
            ))}
          </ul>
        </section>

        <section id="tw-goals" className={folds.cls('tw-goals')}>
          <FoldTitle folds={folds} id="tw-goals">{n('tw-goals')}. מטרות לפי שבוע</FoldTitle>
          {doc.weeks.map((p) => (
            <div key={p.week.id} className="tw-goals">
              <div className="plan-h2">
                <h3>
                  שבוע {p.week.number} · {p.week.name}
                </h3>
                <Wording edited={p.goals.edited} />
                <Link className="btn btn-ghost btn-sm no-print" to={`/plans/${p.week.id}#plan-goals`}>
                  לתוכנית השבוע <Icon name="chevronLeft" size={14} />
                </Link>
              </div>
              <ol className="doc-list">
                {p.goals.items.map((g, i) => (
                  <li key={i}>{g}</li>
                ))}
              </ol>
            </div>
          ))}
        </section>

        <section id="tw-risks" className={folds.cls('tw-risks')}>
          <div className="plan-h2">
            <FoldTitle folds={folds} id="tw-risks">{n('tw-risks')}. סיכונים ומענה</FoldTitle>
            <Wording edited={doc.risksEdited} />
            {canEdit && <EditButton label="סיכונים ומענה" onClick={() => setEditingRisks(true)} />}
          </div>
          {!doc.risksEdited && <p className="tiny muted no-print">מהתוכניות של ארבעת השבועות - כל שבוע כפי שנכתב בתוכנית שלו.</p>}
          <RisksTable risks={doc.risks} weekOf empty={doc.risksEdited ? 'אין נקודות.' : 'לא זוהו נקודות שדורשות מענה מיוחד.'} />
        </section>

        <section id="tw-staff" className={folds.cls('tw-staff')}>
          <FoldTitle folds={folds} id="tw-staff">{n('tw-staff')}. סגל וכוח אדם</FoldTitle>
          <h3>מפק"צי השבועות</h3>
          <ul className="doc-list">
            {doc.weeks.map((p) => (
              <li key={p.week.id}>
                <b>
                  שבוע {p.week.number} · {p.week.name}:
                </b>{' '}
                {p.week.leadName ?? <span className="text-orange">לא נקבע מפק"צ</span>}
              </li>
            ))}
          </ul>
          <h3>היעדרויות סגל בתקופה</h3>
          {doc.absences.length ? (
            <ul className="doc-list">
              {doc.absences.map((a) => {
                const owns = allKey.filter((e) => e.ownerName === a.userName && e.date <= a.endDate && e.endDate >= a.startDate);
                return (
                  <li key={a.id}>
                    <b>{a.userName}</b> <span className="mono">{dateRange(a.startDate, a.endDate)}</span> · {ABSENCE_REASON_LABELS[a.reason]}
                    {a.note && ` - ${a.note}`}
                    {owns.length > 0 && <span className="text-red strong"> · אחראי על {owns.map((e) => e.title).join(', ')} באותם ימים</span>}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="muted">אין היעדרויות סגל רשומות בתקופה.</p>
          )}
        </section>

        <section id="tw-cadets" className={folds.cls('tw-cadets')}>
          <FoldTitle folds={folds} id="tw-cadets">{n('tw-cadets')}. תמונת מצב צוערים</FoldTitle>
          <div className="plan-kpis">
            <div>
              <b>{doc.cadets.active}</b>
              <span>צוערים פעילים</span>
            </div>
            <div>
              <b>{doc.cadets.dropped}</b>
              <span>הודחו / פרשו</span>
            </div>
            <div className={doc.cadets.watch ? 'warn' : ''}>
              <b>{doc.cadets.watch}</b>
              <span>במעקב</span>
            </div>
            <div className={doc.cadets.risk ? 'bad' : ''}>
              <b>{doc.cadets.risk}</b>
              <span>בסיכון</span>
            </div>
            <div className={doc.cadets.committees ? 'warn' : ''}>
              <b>{doc.cadets.committees}</b>
              <span>בוועדת הערכה</span>
            </div>
            <div className={doc.cadets.twoNotes ? 'warn' : ''}>
              <b>{doc.cadets.twoNotes}</b>
              <span>עם 2 הערות משמעת</span>
            </div>
          </div>
        </section>

        {lessons.length > 0 && (
          <section id="tw-lessons" className={folds.cls('tw-lessons')}>
            <FoldTitle folds={folds} id="tw-lessons">{n('tw-lessons')}. לקחים מהמחזור הקודם</FoldTitle>
            {lessons.map((p) => (
              <div key={p.week.id}>
                <h3>
                  שבוע {p.week.number} · {p.week.name}{' '}
                  <span className="tiny muted">
                    {p.lessons.total === 1 ? 'לקח אחד' : `${p.lessons.total} לקחים`}
                    {p.lessons.open > 0 && ` · ${p.lessons.open} עוד בלי החלטה`}
                  </span>
                </h3>
                <ul className="doc-list">
                  {p.lessons.items.map((l, i) => (
                    <li key={i} className="plan-lesson">
                      {l.body}
                      <div>
                        <LessonMarkControl mark={l.mark} canEdit={canEdit} label={l.body} onSave={(v) => markLesson(p.week.id, l.body, v)} />
                      </div>
                    </li>
                  ))}
                  {p.lessons.total > p.lessons.items.length && <li className="muted">ועוד {p.lessons.total - p.lessons.items.length} בתוכנית השבוע</li>}
                </ul>
              </div>
            ))}
          </section>
        )}

        <section id="tw-requests" className={folds.cls('tw-requests')}>
          <div className="plan-h2">
            <FoldTitle folds={folds} id="tw-requests">{n('tw-requests')}. בקשות מהמפקד הממונה</FoldTitle>
            <Wording edited={doc.requestsEdited} />
            {canEdit && <EditButton label="בקשות מהמפקד הממונה" onClick={() => setEditingRequests(true)} />}
          </div>
          <RequestList items={doc.requests} edited={doc.requestsEdited} canEdit={canEdit} empty="אין בקשות מיוחדות לתקופה." onSave={(items) => save({ requests: items })} />
          {<VisitLine visit={doc.visit} note={doc.visitNote} canEdit={canEdit} onSave={(v) => save({ visit: v })} />}
        </section>

        <footer className="doc-foot">
          <SignOff approval={doc.approval} signoff={doc.signoff} justApproved={justApproved} canEdit={canEdit} onSave={(v) => save({ signoff: v }, v ? 'נשמר באזור האישור' : 'אזור האישור נוקה')} />
          <div className="tiny muted">
            הופק ב-{shortDate(today)} ממערכת ניהול הקורס{doc.calendars.length > 0 && `, מהלו"ז ומיומן Google: ${doc.calendars.map((c) => c.name).join(', ')}`}
            {doc.updatedByName && doc.updatedAt && ` · נערך לאחרונה ע"י ${doc.updatedByName}`}
          </div>
        </footer>
      </article>

      {editingRisks && <RisksDialog risks={doc.risks.map(({ level, text, answer }) => ({ level, text, answer }))} edited={doc.risksEdited} onSave={(v) => save({ risks: v })} onClose={() => setEditingRisks(false)} />}
      {editingRequests && (
        <EditDialog
          title="בקשות מהמפקד הממונה"
          initial={doc.requests.join('\n')}
          edited={doc.requestsEdited}
          hint="בקשה בכל שורה."
          onSave={(value) =>
            save({ requests: value === null ? null : value.split('\n').map((l) => l.replace(/^\s*(?:[-*•·]|\d+[.)])\s*/, '').trim()).filter(Boolean) })
          }
          onClose={() => setEditingRequests(false)}
        />
      )}
      {editing && (
        <EditDialog
          title="השורה התחתונה"
          initial={doc.bluf.text}
          edited={doc.bluf.edited}
          single
          hint="כמה משפטים שמסכמים את התקופה למי שיש לו שתי דקות."
          onSave={(value) => save({ bluf: value === null ? null : value.trim() })}
          onClose={() => setEditing(false)}
        />
      )}
      {adding && doc && <KeyAdd weekId={doc.startWeekId} days={adding.days} onClose={() => setAdding(null)} />}
      {calendars && (
        <Modal
          title="יומן התוכנית"
          onClose={() => setCalendars(false)}
          footer={
            <button type="button" className="btn btn-ghost" onClick={() => setCalendars(false)}>
              סגירה
            </button>
          }
        >
          <PlanCalendars />
        </Modal>
      )}
      {approving && (
        <ApproveDialog<ThreeWeekPlan>
          name={`${NAME} - ${label}`}
          approval={doc.approval}
          signoff={doc.signoff}
          url={`/api/three-week/${doc.startWeekId}/approve`}
          scope={SCOPE[span] ?? SCOPE[4]}
          onClose={() => setApproving(false)}
          onDone={(d) => {
            setData(d);
            setApproving(false);
            emitLocalChange('plans');
            haptic('success');
            setJustApproved(true);
            toast({ title: 'האישור נרשם', tone: 'green' });
          }}
        />
      )}
    </div>
  );
}
