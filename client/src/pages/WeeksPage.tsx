// Sections 13-14, 37-38, 53-56, 70, 76: the course weeks.

import { courseWeeksWithin, sortCourseWeeks, weekWithinCourse } from '@shared/sort';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { CARRY_ACTION_LABELS, LESSON_KIND_LABELS, LESSON_KINDS, WEEK_STATUS_LABELS, type CarryAction, type LessonKind } from '@shared/constants';
import { addDays, diffDays, shortDate, weekdayName, weekdayOf } from '@shared/dates';
import type { CarryDecision, CloseCheck, PreviousCycleWeek, PreviousWeekDebriefs, Task, Template, Week, WeekDetail, WeekRenumber } from '@shared/types';
import { KindBadge, PriorLessons } from '../components/DebriefBits';
import { DoneDrawer } from '../components/DoneDrawer';
import { CalendarWeeksModal } from '../components/GoogleCalendar';
import { Icon } from '../components/Icon';
import { Remarks } from '../components/Remarks';
import { useScrollToPrevious, WeekPreviousDebriefs } from '../components/PreviousDebriefs';
import { DateTimeInputs, UserPicker, useNewTask } from '../components/NewTask';
import { BulkCheck, bulkClick, BulkScope, BulkToggle, SwipeRow, useBulk } from '../components/Bulk';
import { byOpenStatus, GroupedTaskList, TaskBulkScope, TaskRowsAround } from '../components/TaskRow';
import { useToast } from '../components/Toasts';
import { Bar, DateInput, Empty, ErrorBox, Facts, Field, Loading, Modal, MoreMenu, openable, PageError, PageHead, readinessTone, Ring, Seg, Select } from '../components/ui';
import { api, changedFields } from '../lib/api';
import { GAP, dateKeyOf, fmtDeadline, fmtTime, isoAt, todayKey } from '../lib/format';
import { leaveClass, useLeaving, type LeavePhase } from '../lib/leaving';
import { emitLocalChange } from '../lib/realtime';
import { useSession } from '../lib/session';
import { prefetch, useApi } from '../lib/useApi';
import '../week-detail.css';
import { WeekPlanningSections } from '../components/WeekPlanningSections';
import { goOnWithoutCr, PlansCrBadge } from '../components/PlansCr';
import { PlansReviewedBadge } from '../components/PlansReviewed';

export function WeeksPage() {
  const { weeks, isCommander, can, staff } = useSession();
  const { data, loading } = useApi<Week[]>('/api/weeks?course=1', ['weeks', 'tasks', 'settings', 'users']);
  const list = sortCourseWeeks(data ?? weeks);
  const [creating, setCreating] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [fromCalendar, setFromCalendar] = useState(false);
  const [renumbering, setRenumbering] = useState(false);
  const today = todayKey();

  return (
    <BulkScope
      entity="weeks"
      noun="שבועות"
      topics={['weeks', 'tasks']}
      ids={list.map((w) => w.id)}
      actions={[
        ...(can('weeks') ? [{ key: 'lead', label: 'אחראי שבוע', icon: 'users', ask: { title: 'אחראי לשבועות', label: 'אחראי', options: [{ value: '', label: 'בלי אחראי' }, ...staff.map((u) => ({ value: String(u.id), label: u.displayName }))] } }] : []),
        // deleting weeks stays the commander's
        ...(isCommander ? [{ key: 'delete', label: 'מחיקה', icon: 'trash', danger: true, confirm: 'למחוק {n} שבועות? המשימות שלהם יישארו, בלי שיוך לשבוע.' }] : []),
      ]}
    >
    <div className="page">
      <PageHead
        title="שבועות הקורס"
        actions={
          <>
            {can('weeks') && (
            <>
              <BulkToggle />
              {/* the course's Google calendar is the commander's connection */}
              {isCommander && (
                <button data-rare className="btn" onClick={() => setFromCalendar(true)}>
                  <Icon name="calendar" /> מיומן Google
                </button>
              )}
              <button data-rare className="btn" onClick={() => setGenerating(true)}>
                <Icon name="layers" /> יצירת שבועות
              </button>
              {list.length > 0 && (
                <button data-rare className="btn" onClick={() => setRenumbering(true)} title="מספר כל שבוע - מספר השבוע של התאריכים שלו ביומן">
                  <Icon name="calendar" /> מספור לפי היומן
                </button>
              )}
              <button className="btn btn-primary" onClick={() => setCreating(true)}>
                <Icon name="plus" /> שבוע
              </button>
            </>
            )}
          </>
        }
      />
      {loading && !list.length ? (
        <Loading rows={3} />
      ) : !list.length ? (
        <Empty icon="layers" title="עדיין אין שבועות" text={can('weeks') ? 'צרו את רשימת שבועות הקורס - שם, נושא ואחראי לכל שבוע.' : 'מפקד הקורס עדיין לא הגדיר שבועות.'} />
      ) : (
        <>
          {can('weeks') && <RenumberNotice />}
          <WeekCards list={list} today={today} />
        </>
      )}
      {renumbering && <RenumberDialog byCalendar onClose={() => setRenumbering(false)} />}
      {creating && <WeekForm onClose={() => setCreating(false)} />}
      {generating && <GenerateWeeks onClose={() => setGenerating(false)} />}
      {fromCalendar && <CalendarWeeksModal onClose={() => setFromCalendar(false)} />}
    </div>
    </BulkScope>
  );
}

/** weeks whose number is not their dates' in the calendar (copied into a new course before it was fixed, or
 * moved): said above the weeks, and set right in one tap */
function RenumberNotice() {
  const { data } = useApi<WeekRenumber>('/api/weeks/renumber', ['weeks']);
  const [open, setOpen] = useState(false);
  const changes = data?.changes ?? [];
  if (!changes.length) return null;
  const first = changes[0];
  return (
    <>
      <div className="info-box renumber-notice row gap-8 wrap" role="status">
        <Icon name="alert" size={16} />
        <span className="grow">
          {changes.length === 1 ? 'המספר של שבוע אחד לא תואם' : `המספרים של ${changes.length} שבועות לא תואמים`} לתאריכים שלהם ביומן - למשל {first.name} ({shortDate(first.startDate)}): בתאריכים שלו זה שבוע {first.to}.
        </span>
        <button className="btn btn-sm btn-primary" onClick={() => setOpen(true)}>
          עדכון המספרים
        </button>
      </div>
      {open && <RenumberDialog onClose={() => setOpen(false)} />}
    </>
  );
}

/** what each week's number becomes, and doing it */
function RenumberDialog({ byCalendar, onClose }: { byCalendar?: boolean; onClose: () => void }) {
  const { data, error, loading } = useApi<WeekRenumber>(`/api/weeks/renumber${byCalendar ? '?calendar=1' : ''}`, ['weeks']);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const toast = useToast();
  const changes = data?.changes ?? [];
  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api.post<{ updated: number }>('/api/weeks/renumber', { calendar: !!byCalendar });
      emitLocalChange('weeks');
      toast({ title: r.updated === 1 ? 'מספר של שבוע אחד עודכן' : `המספרים של ${r.updated} שבועות עודכנו`, tone: 'green' });
      onClose();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title="מספרי השבועות לפי התאריכים"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>
            {changes.length ? 'ביטול' : 'סגירה'}
          </button>
          {changes.length > 0 && (
            <button className="btn btn-primary" onClick={() => void submit()} disabled={busy}>
              {busy ? 'מעדכן...' : changes.length === 1 ? 'עדכון השבוע' : `עדכון ${changes.length} שבועות`}
            </button>
          )}
        </>
      }
    >
      <div className="col gap-12">
        <ErrorBox error={error ?? err} />
        {loading && !data ? (
          <Loading rows={3} />
        ) : !changes.length ? (
          <Empty icon="check" title="כל המספרים תואמים לתאריכים" text="מספר כל שבוע הוא מספר השבוע של התאריכים שלו ביומן." />
        ) : (
          <>
            <p className="small muted">כל שבוע יקבל את מספר השבוע של התאריכים שלו ביומן{changes.some((c) => c.newName !== c.name) ? ', וגם המספר שבשם שלו' : ''}.</p>
            <div className="renumber-list">
              {changes.map((c) => (
                <div key={c.id} className="renumber-row">
                  <span className="mono tiny muted">{shortDate(c.startDate)}</span>
                  <span className="grow small">{c.newName !== c.name ? `${c.name} ← ${c.newName}` : c.name}</span>
                  <span className="small strong nowrap">
                    {c.from} ← {c.to}
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

function WeekCards({ list, today }: { list: Week[]; today: string }) {
  const navigate = useNavigate();
  const bulk = useBulk();
  // each week's debrief in the previous course, a link on its card
  const { viewing } = useSession();
  const previous = useApi<PreviousWeekDebriefs | null>(viewing ? null : '/api/weeks-previous-debriefs', ['weeks', 'debriefs']).data;
  // what is over folds into a row of small links; the week now - and the ones to come - lead the page
  const past = bulk?.active ? [] : list.filter((w) => w.endDate < today);
  const ahead = bulk?.active ? list : list.filter((w) => w.endDate >= today);
  return (
    <>
      {past.length > 0 && (
        <section className="weeks-past" aria-label="שבועות שעברו">
          <span className="label-caps">שבועות שעברו</span>
          <div className="weeks-past-list">
            {past.map((w) => {
              const open = w.status !== 'closed';
              return (
                <Link key={w.id} to={`/weeks/${w.id}`} className={`week-pill${open ? ' is-open' : ''}`} onPointerEnter={() => prefetch(`/api/weeks/${w.id}`)}>
                  <span className="week-pill-num">{w.number}</span>
                  <span className="week-pill-name">{w.name}</span>
                  <span className={`week-pill-pct t-${open ? 'orange' : readinessTone(w.readiness, w.totalTasks)}`}>{open ? 'לא נסגר' : `${w.readiness}%`}</span>
                </Link>
              );
            })}
          </div>
        </section>
      )}
      {!ahead.length && <p className="small muted mt-12">כל שבועות הקורס כבר מאחור.</p>}
        <div className="weeks-track fade-in">
          {ahead.map((w) => {
            const current = w.startDate <= today && w.endDate >= today;
            const until = diffDays(w.startDate, today);
            const day = diffDays(today, w.startDate) + 1;
            const days = diffDays(w.endDate, w.startDate) + 1;
            return (
              <SwipeRow key={w.id} itemId={w.id} label={w.name}>
              <div
                className={`card week-card${current ? ' current' : ''}${bulk?.selected.has(w.id) ? ' selected' : ''}`}
                {...openable(bulkClick(bulk, w.id, () => navigate(`/weeks/${w.id}`)))}
                onPointerEnter={() => prefetch(`/api/weeks/${w.id}`)}
                onFocus={() => prefetch(`/api/weeks/${w.id}`)}
              >
                <BulkCheck id={w.id} />
                <div style={{ position: 'relative' }}>
                  <div className="row gap-6 wrap">
                    {current && <span className="badge t-orange">השבוע</span>}
                    {/* open while it goes on, planned until then: said only when it is otherwise */}
                    {w.status !== (current ? 'open' : 'planning') && <span className={`badge${w.status === 'closed' ? ' t-green' : w.status === 'open' ? ' t-blue' : ''}`}>{WEEK_STATUS_LABELS[w.status]}</span>}
                    {w.approvedAt && <span className="badge t-green">אושר</span>}
                    <PlansCrBadge week={w} />
                    <PlansReviewedBadge value={w.plansReviewed} />
                    {w.staffPrep && <PrepBadge prep={w.staffPrep} />}
                  </div>
                  <div className="strong mt-8" style={{ fontSize: 17 }}>
                    {w.name}
                  </div>
                  {w.topic && <div className="small muted">{w.topic}</div>}
                  <WeekPreviousDebriefs weekId={w.id} all={previous ?? null} />
                  <div className="tiny muted mt-8">
                    <Facts
                      items={[
                        w.name.trim() !== `שבוע ${w.number}` && `שבוע ${w.number}`,
                        `${shortDate(w.startDate)}-${shortDate(w.endDate)}`,
                        until > 0 && until <= 21 && (until === 1 ? 'מתחיל מחר' : `בעוד ${until} ימים`),
                      ]}
                    />
                  </div>
                  {/* the week now: how far into it, day by day */}
                  {current && (
                    <div className="week-days" aria-label={`יום ${day} מתוך ${days}`}>
                      {Array.from({ length: days }, (_, i) => (
                        <i key={i} className={i + 1 < day ? 'past' : i + 1 === day ? 'today' : ''} />
                      ))}
                      <span className="tiny muted">
                        יום {day} מתוך {days}
                      </span>
                    </div>
                  )}
                </div>
                <div className="row">
                  <div className="grow">
                    <div className="small">{w.leadName ? `אחראי: ${w.leadName}` : <span className="text-orange">בלי אחראי שבוע</span>}</div>
                    <div className="tiny muted">
                      <Facts
                        items={[
                          w.totalTasks > 0 ? `${w.doneTasks}/${w.totalTasks} משימות` : 'אין עדיין משימות',
                          w.overdueTasks > 0 && <span className="text-red strong">{w.overdueTasks} באיחור</span>,
                        ]}
                      />
                    </div>
                  </div>
                  {w.totalTasks > 0 && <Ring value={w.readiness} size={56} />}
                </div>
              </div>
              </SwipeRow>
            );
          })}
        </div>
    </>
  );
}

/** one of the staff's preparation weeks after the closing week */
function PrepBadge({ prep }: { prep: NonNullable<Week['staffPrep']> }) {
  return (
    <span className="badge t-purple" title="שבוע הכנת סגל אחרי שבוע הסיום - כל הלקחים למחזור הבא מוצגים בו">
      הכנת סגל {prep.index}/{prep.of}
    </span>
  );
}

export function WeekForm({ week, onClose }: { week?: Week; onClose: () => void }) {
  const { staff, can, weeks } = useSession();
  const isCommander = can('weeks');
  const toast = useToast();
  const last = weeks[weeks.length - 1];
  const defaultStart = week?.startDate ?? (last ? addDays(last.endDate, 1) : todayKey());
  const [name, setName] = useState(week?.name ?? `שבוע ${(last?.number ?? 0) + 1}`);
  const [topic, setTopic] = useState(week?.topic ?? '');
  const [goals, setGoals] = useState(week?.goals ?? '');
  const [start, setStart] = useState(defaultStart);
  const [end, setEnd] = useState(week?.endDate ?? addDays(defaultStart, 6));
  const [lead, setLead] = useState<number[]>(week?.leadId ? [week.leadId] : []);
  const [weekendIn, setWeekendIn] = useState(week?.weekendIn ?? false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    try {
      const body = isCommander ? { name, topic, goals, startDate: start, endDate: end, leadId: lead[0] ?? null, weekendIn } : { topic, goals };
      if (week) {
        const patch = changedFields<Record<string, unknown>>({ ...week }, body);
        if (Object.keys(patch).length) await api.patch(`/api/weeks/${week.id}`, patch);
      } else await api.post('/api/weeks', body);
      toast({ title: 'השבוע נשמר', tone: 'green' });
      emitLocalChange('weeks');
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Modal
      title={week ? `עריכת ${week.name}` : 'שבוע חדש'}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-primary" onClick={() => void save()}>
            שמור
          </button>
          <button className="btn btn-ghost" onClick={onClose}>
            ביטול
          </button>
        </>
      }
    >
      <div className="form-grid">
        {isCommander && (
          <>
            <Field label="שם השבוע" required className="span-2">
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="לדוגמה: שבוע התקפה" />
            </Field>
            <Field label="תאריך התחלה" required>
              <DateInput
                value={start}
                onChange={(v) => {
                  setStart(v);
                  if (v) setEnd(addDays(v, 6));
                }}
              />
            </Field>
            <Field label="תאריך סיום" required>
              <DateInput value={end} onChange={(v) => setEnd(v)} />
            </Field>
            <Field label="אחראי השבוע" className="span-2">
              <UserPicker value={lead} onChange={setLead} multiple={false} />
            </Field>
            <label className="check span-2">
              <input type="checkbox" checked={weekendIn} onChange={(e) => setWeekendIn(e.target.checked)} />
              <span>
                הפלוגה סוגרת שבת בסוף השבוע
                <span className="small muted">{GAP}נקרא גם מהיומן "תכנון קק"ס כללי" (סגירת שבת). בשבת שיוצאים, ביום שישי ב-07:00 כל מפק"צ מקבל את השעות ביציאה של הצוערים שלו</span>
              </span>
            </label>
          </>
        )}
        <Field label="נושא" className="span-2">
          <input className="input" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="לדוגמה: התקפה - מחלקה בהתקפה" />
        </Field>
        <Field label="מטרות השבוע" className="span-2">
          <textarea className="textarea" value={goals} onChange={(e) => setGoals(e.target.value)} />
        </Field>
      </div>
      {!staff.length && isCommander && <p className="tiny muted mt-8">טיפ: הוסיפו אנשי סגל במסך ההגדרות כדי לשייך אחראי לכל שבוע.</p>}
      <div className="mt-12">
        <ErrorBox error={error} />
      </div>
    </Modal>
  );
}

export function GenerateWeeks({ onClose }: { onClose: () => void }) {
  const { staff, weeks } = useSession();
  const toast = useToast();
  const last = weeks[weeks.length - 1];
  const base = last ? addDays(last.endDate, 1) : addDays(todayKey(), (7 - weekdayOf(todayKey())) % 7);
  const [start, setStart] = useState(base);
  const [rows, setRows] = useState<{ name: string; lead: number | null }[]>(
    ['קליטה', 'יסודות', 'התקפה', 'הגנה', 'ניווט', 'תרגיל', 'סיכום'].map((n) => ({ name: `שבוע ${n}`, lead: null })),
  );
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    try {
      await api.post('/api/weeks/generate', { startDate: start, count: rows.length, names: rows.map((r) => r.name), leadIds: rows.map((r) => r.lead) });
      toast({ title: `נוצרו ${rows.length} שבועות`, tone: 'green' });
      emitLocalChange('weeks');
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Modal
      title="יצירת שבועות הקורס"
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn btn-primary" onClick={() => void save()} disabled={!rows.length}>
            צור {rows.length} שבועות
          </button>
          <button className="btn btn-ghost" onClick={onClose}>
            ביטול
          </button>
        </>
      }
    >
      <div className="col gap-16">
        <Field label="תאריך תחילת השבוע הראשון" hint={`${weekdayName(start || todayKey())} · כל שבוע נמשך 7 ימים`}>
          <DateInput value={start} onChange={(v) => setStart(v)} style={{ maxWidth: 220 }} />
        </Field>
        <div className="col gap-6">
          {rows.map((r, i) => (
            <div key={i} className="row wrap">
              <span className="mono small muted" style={{ width: 90 }}>
                {start && `${shortDate(addDays(start, i * 7))}-${shortDate(addDays(start, i * 7 + 6))}`}
              </span>
              <input className="input grow" value={r.name} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} style={{ minWidth: 160 }} />
              <Select
                className="select"
                style={{ width: 170 }}
                value={r.lead ?? ''}
                onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, lead: e.target.value ? Number(e.target.value) : null } : x)))}
                aria-label="אחראי השבוע"
              >
                <option value="">אחראי השבוע...</option>
                {staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.displayName}
                  </option>
                ))}
              </Select>
              <button className="icon-btn" aria-label="הסר" onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                <Icon name="x" size={16} />
              </button>
            </div>
          ))}
          <button className="btn btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setRows([...rows, { name: `שבוע ${rows.length + 1}`, lead: null }])}>
            <Icon name="plus" /> שבוע נוסף
          </button>
        </div>
        <ErrorBox error={error} />
      </div>
    </Modal>
  );
}

// ---------------- week page ----------------

type Dialog = null | 'edit' | 'open' | 'close';

/** what was done in this week in the previous course - and repeating it, at the same point of the week */
/**
 * The week's debriefs in the previous course: a link to read each, and the lessons the week's own (its weekly, its
 * company's) kept for this cycle - the week's lessons. One already among the lessons from the previous cycle
 * (PriorLessons, decided on there) is not listed twice. The other debriefs of its days (an activity's, a track's):
 * links only - their lessons are for that activity or track, not for the week.
 */
function PreviousWeekDebrief({ week: w }: { week: Week }) {
  const { viewing } = useSession();
  const { data } = useApi<PreviousCycleWeek | null>(viewing ? null : `/api/weeks/${w.id}/previous-cycle`, ['tasks', 'weeks', 'debriefs']);
  useScrollToPrevious(!!data?.debriefs.length);
  if (!data?.week || !data.debriefs.length) return null;
  const own = data.debriefs.filter((d) => d.kind === 'weekly' || d.kind === 'company');
  const others = data.debriefs.filter((d) => d.kind !== 'weekly' && d.kind !== 'company');
  const link = (d: (typeof data.debriefs)[number]) => (
    <Link to={`/weeks/${w.id}/previous-debrief/${d.id}`} className="prev-debrief-link">
      <span className="grow col">
        <span className="small strong">{d.title}</span>
        <span className="tiny muted row gap-6 wrap">
          <KindBadge kind={d.kind} />
          {data.archiveName}{GAP}{shortDate(d.occurredOn)}
          {d.status === 'draft' && `${GAP}לא סוכם`}
        </span>
      </span>
      <Icon name="chevronLeft" size={16} />
    </Link>
  );
  return (
    <div className="card prev-debrief-card" id="prev-debriefs">
      <div className="card-head">
        <Icon name="history" />
        <h3 className="grow">{data.debriefs.length === 1 ? 'תחקיר השבוע במחזור הקודם' : 'התחקירים של השבוע במחזור הקודם'}</h3>
      </div>
      <div className="card-body col gap-12">
        {own.map((d) => (
          <div key={d.id} className="col gap-8">
            {link(d)}
            {d.lessons.length > 0 && (
              <div>
                <div className="label-caps">לקחים למחזור הבא</div>
                <ul className="prev-lessons">
                  {d.lessons.map((l) => (
                    <li key={l.id} className="small">
                      {l.body}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {d.inBank > 0 && (
              <p className="tiny muted">
                {d.inBank === 1 ? 'לקח אחד ממנו' : `${d.inBank} לקחים ממנו`} ב״לקחים מהמחזור הקודם לשבוע הזה״, עם החלטה על כל אחד.
              </p>
            )}
            {d.plans.length > 0 && (
              <div>
                <div className="label-caps">מערכים לשיפור</div>
                <ul className="prev-lessons">
                  {d.plans.map((p, i) => (
                    <li key={i} className="small">
                      <span className="strong">{p.plan}</span>
                      {p.improvement && ` - ${p.improvement}`}
                      {p.ownerName && <span className="muted">{GAP}אחראי: {p.ownerName}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {!d.lessons.length && !d.inBank && !d.plans.length && <p className="tiny muted">לא נשמרו בו לקחים או מערכים לשיפור למחזור הבא.</p>}
          </div>
        ))}
        {others.length > 0 && (
          <div className="col gap-8">
            {own.length > 0 && <div className="label-caps">תחקירים נוספים מימי השבוע</div>}
            {others.map((d) => (
              <div key={d.id}>{link(d)}</div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function PreviousCycle({ week: w, canCopy }: { week: Week; canCopy: boolean }) {
  const { viewing } = useSession();
  const { data } = useApi<PreviousCycleWeek | null>(viewing ? null : `/api/weeks/${w.id}/previous-cycle`, ['tasks', 'weeks', 'debriefs']);
  const [picked, setPicked] = useState<Set<number> | null>(null);
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  const toast = useToast();
  // what is not in this week yet; one opened here goes - a moment, then folded - to "already in this week"
  const open = useMemo(() => (data?.tasks ?? []).filter((t) => !t.exists), [data]);
  const added = useMemo(() => (data?.tasks ?? []).filter((t) => t.exists), [data]);
  const leaving = useLeaving(open, (t) => t.id, (id) => added.find((t) => t.id === id));
  if (!data?.week || !data.tasks.length) return null;
  const FOLD = 8;
  const shown = all ? leaving.rows : leaving.rows.slice(0, FOLD);
  const chosen = picked ?? new Set(open.map((t) => t.id));
  const toggle = (id: number) => {
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  };
  const when = (offset: number, time: string) => {
    const day = addDays(w.startDate, offset);
    return `${weekdayName(day)} ${shortDate(day)} ${time}`;
  };
  const copy = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ created: number; skipped: number }>(`/api/weeks/${w.id}/previous-cycle/copy`, { archiveId: data.archiveId, taskIds: [...chosen] });
      toast({ title: r.created === 1 ? 'נפתחה משימה אחת בשבוע הזה' : `נפתחו ${r.created} משימות בשבוע הזה`, tone: 'green' });
      setPicked(null);
      emitLocalChange('tasks');
    } catch (e) {
      toast({ title: (e as Error).message, tone: 'red' });
    } finally {
      setBusy(false);
    }
  };
  const Row = canCopy ? 'label' : 'div';
  const row = (t: (typeof data.tasks)[number], phase?: LeavePhase) => (
    <div key={t.id} className={leaveClass(phase)}>
      <Row className={`prev-task${t.exists ? ' done' : ''}`}>
        {canCopy && <input type="checkbox" disabled={t.exists} checked={!t.exists && chosen.has(t.id)} onChange={() => toggle(t.id)} />}
        <span className="grow">
          <span className="small strong">{t.title}</span>
          <span className="tiny muted prev-meta">
            {when(t.dayOffset, t.time)}
            {t.people > 1 ? `${GAP}עותק לכל אחד (${t.people})` : t.assigneeName && `${GAP}${t.assigneeName}`}
            {t.ownerName && t.assigneeName && t.ownerName !== t.assigneeName && ` (במקום ${t.ownerName})`}
            {t.exists && `${GAP}כבר בשבוע הזה`}
          </span>
        </span>
      </Row>
    </div>
  );
  return (
    <div className="card">
      <div className="card-head">
        <Icon name="history" />
        <h3 className="grow">במחזור הקודם</h3>
        <span className="mono tiny muted">{data.tasks.length}</span>
      </div>
      <p className="card-body small muted prev-intro">
        המשימות של {data.week.name} ב{data.archiveName}, באותו מועד בשבוע הזה.
      </p>
      {shown.map((t) => row(t, leaving.phaseOf(t.id)))}
      {!leaving.rows.length && (
        <p className="card-body small all-done-line">
          <Icon name="check" size={15} /> כל המשימות של אז כבר בשבוע הזה.
        </p>
      )}
      {leaving.rows.length > FOLD && (
        <button type="button" className="btn btn-ghost btn-sm prev-more" onClick={() => setAll(!all)} aria-expanded={all}>
          {all ? 'פחות' : `הצגת כל ${leaving.rows.length}`}
        </button>
      )}
      {canCopy && open.length > 0 && (
        <div className="card-body">
          <button className="btn btn-sm" onClick={() => void copy()} disabled={busy || !chosen.size}>
            <Icon name="plus" /> {busy ? 'פותח...' : `פתיחה בשבוע הזה (${chosen.size})`}
          </button>
        </div>
      )}
      {added.length > 0 && (
        <div className="card-body prev-added">
          <DoneDrawer id="prev-added" count={added.length} label="כבר בשבוע הזה">
            {added.map((t) => row(t))}
          </DoneDrawer>
        </div>
      )}
    </div>
  );
}

export function WeekPage() {
  const { id } = useParams();
  return <WeekWorkspace key={id} id={Number(id)} />;
}

const WEEK_SECTIONS = [
  { key: 'overview', label: 'סקירה' },
  { key: 'tasks', label: 'משימות' },
  { key: 'review', label: 'תחקירים ולקחים' },
] as const;

// Keep a draft when switching sections within the week. Open other sections on demand.
function WeekPanel({ active, children }: { active: boolean; children: ReactNode }) {
  const [visited, setVisited] = useState(active);
  useEffect(() => { if (active) setVisited(true); }, [active]);
  if (!active && !visited) return null;
  return <section className="week-panel" hidden={!active}>{children}</section>;
}

function WeekWorkspace({ id }: { id: number }) {
  const { search, hash } = useLocation();
  const requested = new URLSearchParams(search).get('section');
  const section = hash === '#prior' || hash === '#prev-debriefs'
    ? 'review'
    : WEEK_SECTIONS.find((s) => s.key === requested)?.key ?? 'overview';
  const { data, error, loading, status } = useApi<WeekDetail>(`/api/weeks/${id}`, ['weeks', 'tasks', 'events', 'debriefs', 'cadets', 'templates', 'users', 'settings']);
  const { isCommander, can, user, settings, weeks } = useSession();
  const newTask = useNewTask();
  const toast = useToast();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [groupBy, setGroupBy] = useState<'domain' | 'status' | 'owner'>('domain');

  if (loading && !data)
    return (
      <div className="page">
        <Loading rows={4} />
      </div>
    );
  if (!data)
    return (
      <div className="page">
        <PageError error={error} status={status} what="השבוע" back="/weeks" backLabel="לשבועות הקורס" />
      </div>
    );
  const w = data.week;
  const canManage = can('weeks') || w.leadId === user.id;
  const today = todayKey();
  const until = diffDays(w.startDate, today);

  const timeline = courseWeeksWithin(weeks, settings);
  const index = timeline.findIndex((week) => week.id === w.id);
  const previous = index > 0 ? timeline[index - 1] : undefined;
  const next = index >= 0 ? timeline[index + 1] : undefined;
  const weekPath = (weekId: number) => `/weeks/${weekId}${section === 'overview' ? '' : `?section=${section}`}`;
  const approve = async () => {
    if (!w.approvedAt && !(await goOnWithoutCr(w))) return;
    try {
      await api.post(`/api/weeks/${w.id}/approve`);
      toast({ title: `${w.name} אושר`, tone: 'green' });
      emitLocalChange('weeks');
    } catch (e) {
      toast({ title: (e as Error).message, tone: 'red' });
    }
  };

  return (
    <TaskBulkScope tasks={data.tasks}>
    <div className="page week-workspace">
      <PageHead
        eyebrow={<Link className="week-index-link" to="/weeks"><Icon name="layers" size={14} /> שבועות הקורס</Link>}
        title={w.name}
        tags={<><span className={`badge t-${w.status === 'closed' ? 'green' : w.status === 'open' ? 'blue' : 'gray'}`}>{WEEK_STATUS_LABELS[w.status]}</span>{w.staffPrep && <PrepBadge prep={w.staffPrep} />}</>}
        sub={<span className="week-byline">
          {w.name.trim() !== `שבוע ${w.number}` && <span>שבוע {w.number}</span>}
          <span><Icon name="calendar" size={14} /><bdi>{shortDate(w.startDate)} – {shortDate(w.endDate)}</bdi></span>
          <span><Icon name="users" size={14} />{w.leadName ? `אחראי השבוע${GAP}${w.leadName}` : 'טרם נקבע אחראי'}</span>
          {w.approvedAt && <span><Icon name="check" size={14} />{w.approvedByName ? `אושר ע״י ${w.approvedByName}` : 'השבוע אושר'}</span>}
        </span>}
        actions={<>
            <button className="btn btn-primary" onClick={() => newTask({ weekId: w.id, deadline: isoAt(w.startDate < today ? today : addDays(w.startDate, -1), '18:00') })}>
              <Icon name="plus" /> משימה לשבוע
            </button>
            {canManage && (
              <MoreMenu title="פעולות לשבוע">
                <button className="btn" onClick={() => setDialog('edit')}>
                  <Icon name="edit" /> עריכת השבוע
                </button>
                {w.status !== 'closed' && <>
                  <button className="btn" onClick={() => setDialog('open')}>
                    <Icon name="template" /> פתיחת שבוע
                  </button>
                  {isCommander && <button className="btn" onClick={() => void approve()}>
                    <Icon name="check" /> {w.approvedAt ? 'אשר מחדש' : 'אשר שבוע'}
                  </button>}
                  <button className="btn" onClick={() => setDialog('close')}>
                    <Icon name="lock" /> סגור שבוע
                  </button>
                </>}
              </MoreMenu>
            )}
        </>}
      />
      <div className="week-nav-bar">
        <nav className="week-section-nav" aria-label="חלקי השבוע">
          {WEEK_SECTIONS.map(({ key, label }) => (
            <Link key={key} to={key === 'overview' ? `/weeks/${w.id}` : `/weeks/${w.id}?section=${key}`}
              preventScrollReset aria-current={section === key ? 'page' : undefined}>
              {label}
            </Link>
          ))}
        </nav>
        {(previous || next) && <nav className="week-siblings" aria-label="מעבר בין שבועות">
          {previous && <Link to={weekPath(previous.id)} aria-label={`השבוע הקודם · ${previous.name}`} title={previous.name}><Icon name="chevronRight" size={16} /><span>הקודם</span></Link>}
          {next && <Link to={weekPath(next.id)} aria-label={`השבוע הבא · ${next.name}`} title={next.name}><span>הבא</span><Icon name="chevronLeft" size={16} /></Link>}
        </nav>}
      </div>
      <WeekPanel active={section === 'overview'}>
        <div className="week-overview-summary card">
          <div className="week-overview-readiness">
            {w.totalTasks > 0 && <Ring value={w.readiness} size={64} />}
            <div>
              <h2>מוכנות השבוע</h2>
              <Link to="?section=tasks">{w.totalTasks ? `${w.doneTasks} מתוך ${w.totalTasks} משימות הושלמו` : 'עדיין אין משימות לשבוע'}</Link>
              {w.overdueTasks > 0 && <div className="small text-red">{w.overdueTasks} באיחור</div>}
            </div>
          </div>
          <div className="week-brief">
            {w.topic && <strong>{w.topic}</strong>}
            <span className="small muted">{until > 0 ? (until === 1 ? 'מתחיל מחר' : `מתחיל בעוד ${until} ימים`) : w.endDate >= today ? 'השבוע מתקיים עכשיו' : 'השבוע הסתיים'}</span>
            {w.goals && <details><summary>מטרות השבוע</summary><p className="small prewrap">{w.goals}</p></details>}
          </div>
        </div>
        <WeekPlanningSections week={w} inCourse={weekWithinCourse(w, settings)} />
        {w.staffPrep && <Link className="btn" to={`/weeks/${w.id}#prior`}><Icon name="lightbulb" /> לקחים להכנת הסגל</Link>}
        <div className="week-secondary-grid">
          <WeekEvents detail={data} />
          {data.experiences.length > 0 && (
            <div className="card">
              <div className="card-head">
                <Icon name="target" />
                <h3 className="grow">התנסויות בשבוע</h3>
                <span className="mono tiny muted">{data.experiences.length}</span>
              </div>
              {data.experiences.map((x) => (
                <Link key={x.id} to={`/cadets/${x.cadetId}`} className="health">
                  <span className="grow small">
                    <b>{x.cadetName}</b>{GAP}{x.role}
                  </span>
                  <span className="tiny muted">{x.mentorName ?? ''}</span>
                  {x.status === 'done' ? <span className="badge t-green">הושלמה</span> : <span className="badge">{shortDate(x.startDate)}</span>}
                </Link>
              ))}
            </div>
          )}
        </div>
      </WeekPanel>
      <WeekPanel active={section === 'tasks'}>
        <div className="week-task-layout">
          <div>
            <div className="row wrap list-head">
              <div className="section-title grow" style={{ margin: '6px 0' }}>
                <h2>משימות השבוע</h2>
                <span className="count-pill">{data.tasks.length}</span>
              </div>
              <BulkToggle />
              <Seg
                value={groupBy}
                onChange={setGroupBy}
                options={[
                  { value: 'domain', label: 'לפי תחום' },
                  { value: 'status', label: 'לפי מצב' },
                  { value: 'owner', label: 'לפי אחראי' },
                ]}
              />
            </div>
            <TaskRowsAround weekId={w.id}>
              <GroupedTasks tasks={data.tasks} by={groupBy} />
            </TaskRowsAround>
          </div>
          <aside className="week-side-stack">
            <section className="card card-pad week-domains">
              <h2>מוכנות לפי תחום</h2>
              {data.byDomain.length === 0 ? (
                <p className="small muted">אין עדיין משימות לשבוע. השתמשו ב"פתיחת שבוע" כדי לפתוח את רשימת התיוג הקבועה.</p>
              ) : (
                <div className="col gap-6">
                  {/* a line opens the week's tasks of that domain */}
                  {data.byDomain.map((d) => (
                    <Link key={d.domain} to={`/tasks?week=${data.week.id}&scope=all${d.domain === 'ללא תחום' ? '' : `&domain=${encodeURIComponent(d.domain)}`}`} className="row small domain-line">
                      <span style={{ width: 110 }} className="strong">
                        {d.domain}
                      </span>
                      <div className="grow">
                        <Bar value={d.readiness} label={`מוכנות ${d.domain}`} />
                      </div>
                      <span className="mono" style={{ width: 90, textAlign: 'left' }}>
                        {d.readiness}%{GAP}{d.done}/{d.total}
                      </span>
                    </Link>
                  ))}
                </div>
              )}
            </section>
            <details className="card week-disclosure"><summary>מסלול אחראי השבוע</summary><LeadWorkflow week={w} /></details>
            <Remarks subject="week" id={w.id} />
          </aside>
        </div>
      </WeekPanel>
      <WeekPanel active={section === 'review'}>
        <div className="week-review-layout">
          <div className="week-side-stack">
            <WeekDebriefs detail={data} />
            <Lessons detail={data} />
          </div>
          <div className="week-side-stack">
            <PreviousWeekDebrief week={w} />
            <PriorLessons title={w.staffPrep ? 'כל הלקחים למחזור הבא' : 'לקחים מהמחזור הקודם לשבוע הזה'} prep={w.staffPrep}
              context={{ weekId: w.id, canDecide: isCommander || w.leadId === user.id, owner: w.leadId, due: w.staffPrep ? (w.endDate < today ? today : w.endDate) : addDays(w.startDate, -2) }} />
            <PreviousCycle week={w} canCopy={canManage} />
          </div>
        </div>
      </WeekPanel>

      {dialog === 'edit' && <WeekForm week={w} onClose={() => setDialog(null)} />}
      {dialog === 'open' && <OpenWeek detail={data} onClose={() => setDialog(null)} />}
      {dialog === 'close' && <CloseWeek detail={data} onClose={() => setDialog(null)} />}
    </div>
    </TaskBulkScope>
  );
}

function WeekEvents({ detail }: { detail: WeekDetail }) {
  const w = detail.week;
  const upcoming = detail.events.filter((event) => !event.cancelled);
  return (
    <div className="card">
      <div className="card-head">
        <h3 className="grow">אירועים מרכזיים</h3>
        <Link to={`/schedule?date=${w.startDate}&view=week`} className="btn btn-ghost btn-sm">
          ללו"ז
        </Link>
      </div>
      {upcoming.length === 0 && <div className="card-body small muted">אין אירועים בלו"ז לשבוע זה.</div>}
      {upcoming
        .slice(0, 12)
        .map((e) => (
          <Link key={e.id} to={`/schedule?date=${e.date}&event=${e.id}`} className="health">
            <span className="mono tiny" style={{ width: 74 }}>
              {weekdayName(e.date)} {e.startTime}
            </span>
            <span className="grow small">{e.title}</span>
            {e.taskTotal > 0 && (
              <span className="tiny mono muted">
                {e.taskDone}/{e.taskTotal}
              </span>
            )}
          </Link>
        ))}
    </div>
  );
}

function WeekDebriefs({ detail }: { detail: WeekDetail }) {
  const w = detail.week;
  return (
    <div className="card">
      <div className="card-head">
        <Icon name="lightbulb" />
        <h3 className="grow">תחקירים</h3>
        <Link to={`/debriefs?new=1&week=${w.id}`} className="btn btn-ghost btn-sm">
          <Icon name="plus" /> תחקיר
        </Link>
      </div>
      {/* the weekly debrief: one per week, about this week and the same week next cycle */}
      {!detail.debriefs.some((d) => d.kind === 'weekly') && (
        <div className="card-body">
          <Link to={`/debriefs?new=weekly&week=${w.id}`} className="btn btn-sm">
            <Icon name="calendar" /> פתיחת תחקיר שבועי
          </Link>
          {/* what the staff added on the way (the "+"): it goes in once the debrief is opened */}
          {detail.debriefNotesWaiting > 0 && (
            <div className="week-notes-waiting small mt-8">
              <Icon name="lightbulb" size={14} /> {detail.debriefNotesWaiting === 1 ? 'פריט אחד מחכה' : `${detail.debriefNotesWaiting} פריטים מחכים`} לתחקיר - ייכנסו אליו כשייפתח
            </div>
          )}
        </div>
      )}
      {[...detail.debriefs].sort((a, b) => Number(b.kind === 'weekly') - Number(a.kind === 'weekly')).map((d) => (
        <Link key={d.id} to={`/debriefs/${d.id}`} className="health">
          <span className="grow small strong">{d.title}</span>
          <KindBadge kind={d.kind} />
          <span className="tiny muted">{d.itemCounts.lesson === 1 ? 'לקח אחד' : `${d.itemCounts.lesson} לקחים`}</span>
          {d.kind !== 'general' && <span className={`badge ${d.status === 'final' ? 't-green' : 't-yellow'}`}>{d.status === 'final' ? 'סוכם' : 'טיוטה'}</span>}
          {d.openTasks > 0 && <span className="badge t-orange">{d.openTasks}</span>}
        </Link>
      ))}
    </div>
  );
}

const WEEK_GROUPS: Record<'domain' | 'status' | 'owner', (t: Task) => string> = {
  domain: (t) => t.domain || 'ללא תחום',
  owner: (t) => t.ownerName,
  status: byOpenStatus,
};

/** the week's open tasks under headings - what is done, in one drawer under them */
function GroupedTasks({ tasks, by }: { tasks: Task[]; by: 'domain' | 'status' | 'owner' }) {
  return <GroupedTaskList tasks={tasks} by={WEEK_GROUPS[by]} drawerId="week-done" empty={<Empty title="אין משימות" text='התחילו ב"פתיחת שבוע" או הוסיפו משימה.' />} />;
}

// Section 70 - the week lead's timeline, highlighting where we are now.
function LeadWorkflow({ week }: { week: Week }) {
  const today = todayKey();
  const until = diffDays(week.startDate, today);
  const phases = [
    { key: 'two', label: 'שבועיים לפני', items: ['קבלת אחריות', 'לקחי המחזור הקודם', 'פתיחת תבנית השבוע', 'בניית משימות', 'תיאומים ראשוניים'], active: until <= 14 && until > 7 },
    { key: 'one', label: 'שבוע לפני', items: ['סגירת לו"ז', 'סגירת מדריכים', 'סגירת שטחים', 'וידוא לוגיסטיקה', 'CR של מפק"צ עם ניסיון', 'אישור תוכניות עם המ"פ'], active: until <= 7 && until > 2 },
    { key: '48', label: '48 שעות לפני', items: ['וידוא אחרון', 'טיפול בפערים', 'תדרוך הסגל'], active: until <= 2 && until > 0 },
    { key: 'during', label: 'בזמן השבוע', items: ['ניהול ביצוע', 'עדכון חריגות', 'טיפול בשינויים'], active: until <= 0 && week.endDate >= today },
    { key: 'end', label: 'בסוף השבוע', items: ['סגירת משימות', 'תחקיר שבועי', 'לקחים להמשך ולמחזור הבא', 'העברת משימות המשך'], active: diffDays(week.endDate, today) <= 1 && week.endDate >= today },
  ];
  return (
    <div className="timeline">
      {phases.map((p) => (
        <div key={p.key} className="tl-item" style={p.active ? { fontWeight: 600 } : undefined}>
          <div className="row gap-6">
            {p.label}
            {p.active && <span className="badge t-orange">עכשיו</span>}
          </div>
          <div className="tiny muted">{p.items.join(', ')}</div>
        </div>
      ))}
    </div>
  );
}

function OpenWeek({ detail, onClose }: { detail: WeekDetail; onClose: () => void }) {
  const toast = useToast();
  const { userName } = useSession();
  const templates = detail.checklistTemplates;
  const [tplId, setTplId] = useState<number | null>(templates[0]?.id ?? null);
  const tpl: Template | undefined = templates.find((t) => t.id === tplId);
  const [selected, setSelected] = useState<Set<number>>(() => new Set(tpl?.items.map((_, i) => i) ?? []));
  const [owners, setOwners] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const w = detail.week;
  const existing = new Set(detail.tasks.map((t) => t.title));
  const applied = tplId !== null && detail.appliedTemplateIds.includes(tplId);

  const pickTemplate = (id: number) => {
    setTplId(id);
    const t = templates.find((x) => x.id === id);
    setSelected(new Set((t?.items ?? []).map((_, i) => i).filter((i) => !existing.has(t!.items[i].title))));
    setOwners({});
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ ids: number[] }>(`/api/weeks/${w.id}/open`, tpl ? { templateId: tpl.id, itemIndexes: [...selected], owners } : {});
      toast({ title: res.ids.length ? `נפתחו ${res.ids.length} משימות ל${w.name}` : `${w.name} נפתח`, tone: 'green' });
      emitLocalChange('tasks', 'weeks');
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const ownerLabel = (spec?: string) => (spec === 'week_lead' ? (w.leadName ?? 'אחראי השבוע') : spec && /^\d+$/.test(spec) ? userName(Number(spec)) : (w.leadName ?? 'אחראי השבוע'));

  return (
    <Modal
      title={`פתיחת שבוע - ${w.name}`}
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn btn-primary" onClick={() => void submit()} disabled={busy}>
            {tpl && selected.size ? `פתח ${selected.size} משימות` : 'סמן את השבוע כפתוח'}
          </button>
          <button className="btn btn-ghost" onClick={onClose}>
            ביטול
          </button>
        </>
      }
    >
      <div className="col gap-16">
        <div className="info-box">רשימת התיוג הקבועה לפתיחת שבוע. כל סעיף מסומן יהפוך למשימה עם אחראי ודד-ליין (יחסית לתחילת השבוע).</div>
        {templates.length === 0 ? (
          <p className="small muted">
            אין תבניות פתיחת שבוע. ניתן ליצור במסך <Link to="/templates">תבניות</Link>.
          </p>
        ) : (
          <>
            {templates.length > 1 && (
              <div className="chips">
                {templates.map((t) => (
                  <button key={t.id} className={`chip${t.id === tplId ? ' on' : ''}`} onClick={() => pickTemplate(t.id)}>
                    {t.name}
                  </button>
                ))}
              </div>
            )}
            {applied && <div className="info-box">תבנית זו כבר הופעלה על השבוע. סעיפים שכבר קיימים כמשימות אינם מסומנים.</div>}
            <div className="col gap-6">
              {tpl?.items.map((it, i) => {
                const deadlineDate = addDays(w.startDate, it.offsetDays);
                return (
                  <div key={i} className="row wrap" style={{ padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8, background: selected.has(i) ? 'var(--card)' : 'transparent' }}>
                    <label className="check grow">
                      <input
                        type="checkbox"
                        checked={selected.has(i)}
                        onChange={(e) => {
                          const n = new Set(selected);
                          if (e.target.checked) n.add(i);
                          else n.delete(i);
                          setSelected(n);
                        }}
                      />
                      <span>
                        <b>{it.title}</b>
                        {existing.has(it.title) && <span className="badge t-green" style={{ marginInlineStart: 6 }}>קיימת</span>}
                        <span className="tiny muted mono">
                          {' '}
                          {GAP}{weekdayName(deadlineDate)} {shortDate(deadlineDate)} {it.time || ''}
                        </span>
                      </span>
                    </label>
                    <Select
                      className="select"
                      style={{ width: 170, height: 32 }}
                      value={owners[String(i)] ?? ''}
                      onChange={(e) => {
                        const next = { ...owners };
                        if (e.target.value) next[String(i)] = Number(e.target.value);
                        else delete next[String(i)];
                        setOwners(next);
                      }}
                      aria-label="אחראי"
                    >
                      <option value="">{ownerLabel(it.owner)}</option>
                      <OwnerOptions />
                    </Select>
                  </div>
                );
              })}
            </div>
          </>
        )}
        <ErrorBox error={error} />
      </div>
    </Modal>
  );
}

function OwnerOptions() {
  const { users } = useSession();
  return (
    <>
      {users.map((u) => (
        <option key={u.id} value={u.id}>
          {u.displayName}
        </option>
      ))}
    </>
  );
}

function CloseWeek({ detail, onClose }: { detail: WeekDetail; onClose: () => void }) {
  const w = detail.week;
  const toast = useToast();
  const { data: check, error: checkError } = useApi<CloseCheck>(`/api/weeks/${w.id}/close-check`, ['tasks', 'weeks']);
  const [decisions, setDecisions] = useState<Record<number, CarryDecision>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const unfinished = check ? [...check.overdue, ...check.open] : [];
  const decisionFor = (t: Task): CarryDecision => decisions[t.id] ?? { taskId: t.id, action: check?.nextWeek ? 'move' : 'keep' };
  // the date shown for "move" is the date sent - a week after the deadline, or after today if already late
  const defaultMoveDate = (t: Task) => addDays(dateKeyOf(t.deadline) < todayKey() ? todayKey() : dateKeyOf(t.deadline), 7);
  const moveDeadline = (t: Task, d: CarryDecision) => d.newDeadline ?? isoAt(defaultMoveDate(t), fmtTime(t.deadline));
  const update = (t: Task, patch: Partial<CarryDecision>) => setDecisions({ ...decisions, [t.id]: { ...decisionFor(t), ...patch } });

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const list = unfinished.map((t) => {
        const d = decisionFor(t);
        return d.action === 'move' ? { ...d, newDeadline: moveDeadline(t, d) } : d;
      });
      if (list.some((d) => d.action === 'cancel' && !(d.reason ?? '').trim())) throw new Error('יש לכתוב סיבת ביטול לכל משימה שמבוטלת');
      await api.post(`/api/weeks/${w.id}/close`, { decisions: list });
      toast({ title: `${w.name} נסגר`, tone: 'green' });
      emitLocalChange('tasks', 'weeks');
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const checks = check
    ? [
        { ok: check.overdue.length === 0, text: check.overdue.length ? `${check.overdue.length} משימות באיחור` : 'אין משימות באיחור' },
        { ok: check.open.length === 0, text: check.open.length ? `${check.open.length} משימות פתוחות` : 'אין משימות פתוחות' },
        { ok: check.blocked.length === 0, text: check.blocked.length ? `${check.blocked.length} חסמים פתוחים` : 'אין חסמים' },
        { ok: check.lessonsCount > 0, text: check.lessonsCount ? check.lessonsCount === 1 ? 'הוזן לקח אחד' : `הוזנו ${check.lessonsCount} לקחים` : 'עדיין לא הוזנו לקחים' },
        { ok: !!check.nextWeek, text: check.nextWeek ? `משימות להמשך יועברו ל${check.nextWeek.name}` : 'אין שבוע הבא מוגדר' },
      ]
    : [];

  return (
    <Modal
      title={`סגירת ${w.name}`}
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn btn-primary" onClick={() => void submit()} disabled={busy || !check}>
            <Icon name="lock" /> סגור שבוע
          </button>
          <button className="btn btn-ghost" onClick={onClose}>
            ביטול
          </button>
        </>
      }
    >
      <ErrorBox error={checkError} />
      {!check ? (
        <Loading rows={2} />
      ) : (
        <div className="col gap-16">
          <div className="col gap-4">
            <div className="label-caps">בדיקות לפני סגירה</div>
            {checks.map((c) => (
              <div key={c.text} className="row small">
                <span className={`dot t-${c.ok ? 'green' : 'orange'}`} /> {c.text}
              </div>
            ))}
          </div>
          {unfinished.length > 0 && (
            <div className="col gap-6">
              <div className="label-caps">מה עושים עם כל משימה שלא הסתיימה?</div>
              {unfinished.map((t) => {
                const d = decisionFor(t);
                return (
                  <div key={t.id} className="card card-pad" style={{ padding: 12 }}>
                    <div className="row wrap">
                      <div className="grow">
                        <div className="strong">{t.title}</div>
                        <div className="tiny muted">
                          {t.ownerName}{GAP}<span className={t.overdue ? 'text-red' : ''}>{fmtDeadline(t.deadline)}</span>
                        </div>
                      </div>
                      <Seg
                        value={d.action}
                        onChange={(v: CarryAction) => update(t, { action: v })}
                        options={(['keep', 'move', 'cancel'] as CarryAction[]).filter((a) => a !== 'move' || check.nextWeek).map((a) => ({ value: a, label: CARRY_ACTION_LABELS[a] }))}
                      />
                    </div>
                    {d.action === 'move' && (
                      <div className="row mt-8 wrap">
                        <span className="small muted">דד-ליין חדש:</span>
                        <div style={{ width: 280 }}>
                          <DateTimeInputs
                            date={dateKeyOf(moveDeadline(t, d))}
                            time={fmtTime(moveDeadline(t, d))}
                            onDate={(v) => v && update(t, { newDeadline: isoAt(v, fmtTime(moveDeadline(t, d))) })}
                            onTime={(v) => v && update(t, { newDeadline: isoAt(dateKeyOf(moveDeadline(t, d)), v) })}
                          />
                        </div>
                      </div>
                    )}
                    {d.action === 'cancel' && (
                      <input className="input mt-8" placeholder="סיבת ביטול" value={d.reason ?? ''} onChange={(e) => update(t, { reason: e.target.value })} />
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {check.lessonsCount === 0 && <div className="info-box">אפשר להוסיף לקח לפני הסגירה בלשונית ״תחקירים ולקחים״ של השבוע.</div>}
          <ErrorBox error={error} />
        </div>
      )}
    </Modal>
  );
}

function Lessons({ detail }: { detail: WeekDetail }) {
  const { can, user, staff, users } = useSession();
  const toast = useToast();
  const w = detail.week;
  const canAssign = can('weeks') || w.leadId === user.id;
  const [kind, setKind] = useState<LessonKind>('change');
  const [body, setBody] = useState('');
  const [withTask, setWithTask] = useState(false);
  const [taskTitle, setTaskTitle] = useState('');
  const [owner, setOwner] = useState<number[]>([detail.nextWeek?.id && staff[0] ? staff[0].id : user.id]);
  const next = detail.nextWeek;
  const [date, setDate] = useState(next ? addDays(next.startDate, 2) : addDays(todayKey(), 7));
  const [time, setTime] = useState('18:00');
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    try {
      await api.post(`/api/weeks/${w.id}/lessons`, {
        kind,
        body: body.trim(),
        task: withTask ? { title: taskTitle.trim() || body.trim(), ownerId: canAssign ? owner[0] : user.id, deadline: isoAt(date, time) } : undefined,
      });
      toast({ title: withTask ? 'הלקח נשמר ונפתחה משימה' : 'הלקח נשמר', tone: 'green' });
      setBody('');
      setTaskTitle('');
      setWithTask(false);
      emitLocalChange('weeks', 'tasks');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="card">
      <div className="card-head">
        <Icon name="lightbulb" />
        <h3 className="grow">לקחים</h3>
        <span className="mono tiny muted">{detail.lessons.length}</span>
      </div>
      <div className="card-body col gap-6">
        {LESSON_KINDS.map((k) => {
          const list = detail.lessons.filter((l) => l.kind === k);
          if (!list.length) return null;
          return (
            <div key={k}>
              <div className="label-caps mt-8">{LESSON_KIND_LABELS[k]}</div>
              {list.map((l) => (
                <div key={l.id} className="small" style={{ padding: '6px 0', borderBottom: '1px dashed var(--line)' }}>
                  {l.body}
                  <div className="tiny muted">
                    {l.createdByName}
                    {l.taskId && (
                      <>
                        {`${GAP}משימה: `}
                        <Link to={`/tasks/${l.taskId}`}>{l.taskTitle}</Link>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          );
        })}
        <div className="divider" />
        <Seg wrap value={kind} onChange={setKind} options={LESSON_KINDS.map((k) => ({ value: k, label: LESSON_KIND_LABELS[k] }))} />
        <textarea className="textarea" placeholder="לדוגמה: יש לסגור מדריכים מוקדם יותר" value={body} onChange={(e) => setBody(e.target.value)} style={{ minHeight: 60 }} />
        <label className="check small">
          <input type="checkbox" checked={withTask} onChange={(e) => setWithTask(e.target.checked)} />
          צור משימה בעקבות הלקח{next ? ` (ל${next.name})` : ''}
        </label>
        {withTask && (
          <div className="col gap-6">
            <input className="input" placeholder="שם המשימה (לדוגמה: סגירת מדריכים עד יום שלישי)" value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} />
            {canAssign ? (
              <Select className="select" value={owner[0]} onChange={(e) => setOwner([Number(e.target.value)])} aria-label="אחראי">
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.displayName}
                  </option>
                ))}
              </Select>
            ) : (
              <div className="tiny muted">המשימה תיפתח עליך</div>
            )}
            <DateTimeInputs date={date} time={time} onDate={setDate} onTime={setTime} />
          </div>
        )}
        <button className="btn btn-sm" style={{ alignSelf: 'flex-start' }} disabled={body.trim().length < 2} onClick={() => void submit()}>
          הוסף לקח
        </button>
        <ErrorBox error={error} />
      </div>
    </div>
  );
}

