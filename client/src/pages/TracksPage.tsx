// The course's tracks (צירים בקורס) - its lines of work alongside the weeks: a lead, goals and the
// tasks marked with the track, with readiness by course week (server/src/tracks.ts).

import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { addDays, shortDate } from '@shared/dates';
import { STATUS_LABELS } from '@shared/constants';
import { DEBRIEF_KIND_LABELS, type DebriefKind } from '@shared/debriefForms';
import type { PreviousTrackDebriefs, Task, Track, TrackDetail, TrackLeadHistory, TrackLesson } from '@shared/types';
import { BulkToggle } from '../components/Bulk';
import { Remarks } from '../components/Remarks';
import { PlansReviewedBadge, PlansReviewedRow } from '../components/PlansReviewed';
import { TrackActivityFiles } from '../components/ActivityFiles';
import { PreviousDebriefLinks, TrackPreviousDebriefs, usePreviousTrackDebriefs, useScrollToPrevious } from '../components/PreviousDebriefs';
import { ask } from '../components/Confirm';
import { Icon } from '../components/Icon';
import { UserPicker, useNewTask } from '../components/NewTask';
import { unlessHeld, useRowMenu } from '../components/RowMenu';
import { byOpenStatus, GroupedTaskList, TaskBulkScope, TaskRowsAround } from '../components/TaskRow';
import { useToast } from '../components/Toasts';
import { Bar, Empty, ErrorBox, Field, Loading, Modal, openable, PageError, PageHead, Ring, Seg, Select } from '../components/ui';
import { api, changedFields } from '../lib/api';
import { fmtDateTime, fmtDeadline, isoAt, todayKey } from '../lib/format';
import { emitLocalChange } from '../lib/realtime';
import { useSession } from '../lib/session';
import { useApi } from '../lib/useApi';

export function TracksPage() {
  const { tracks, can, parallel } = useSession();
  const isCommander = can('tracks');
  const { data, loading } = useApi<Track[]>('/api/tracks', ['weeks', 'tasks', 'users']);
  // each track's debriefs in the previous cycle - fetched once for the list
  const previous = usePreviousTrackDebriefs();
  const list = data ?? tracks;
  const [creating, setCreating] = useState(false);
  const [leads, setLeads] = useState(false);
  const [history, setHistory] = useState(false);
  const noLead = list.filter((t) => !t.leadId).length;
  // the backups are the current course's
  const inCurrent = !parallel?.slot;
  return (
    <div className="page">
      <PageHead
        title="צירים בקורס"
        sub="קווי העבודה של הקורס לצד השבועות: אחראי, משימות ואחוז מוכנות לכל ציר. משימה נכנסת לציר לפי השדה 'ציר בקורס' שלה."
        actions={
          isCommander && (
            <>
              {/* only this course's own list, as it is now - never one kept from before or from another course */}
              {!!data?.length && (
                <button className="btn" onClick={() => setLeads(true)}>
                  <Icon name="users" /> קביעת אחראים{noLead > 0 && <span className="count-pill">{noLead}</span>}
                </button>
              )}
              <button className="btn btn-primary" onClick={() => setCreating(true)}>
                <Icon name="plus" /> ציר
              </button>
            </>
          )
        }
      />
      {isCommander && inCurrent && !!data && noLead > 0 && (
        <div className="card track-lead-check no-print" role="status">
          <Icon name="history" size={18} />
          <span className="grow small">
            {noLead === 1 ? 'לציר אחד אין אחראי.' : `ל-${noLead} צירים אין אחראי.`} אם היה להם אחראי קודם - אפשר למצוא אותו בגיבויים האוטומטיים ולהחזיר.
          </span>
          <button className="btn btn-sm" onClick={() => setHistory(true)}>
            בדיקה בגיבויים
          </button>
        </div>
      )}
      {loading && !list.length ? (
        <Loading rows={3} />
      ) : !list.length ? (
        <Empty icon="route" title="עדיין אין צירים" text={isCommander ? 'הוסיפו את צירי הקורס - שם ואחראי לכל ציר.' : 'מפקד הקורס עדיין לא הגדיר צירים.'} />
      ) : (
        <div className="weeks-track fade-in">
          {list.map((t) => (
            <TrackCard key={t.id} t={t} previous={previous} />
          ))}
        </div>
      )}
      {creating && <TrackForm onClose={() => setCreating(false)} />}
      {leads && data && <LeadsDialog tracks={data} onClose={() => setLeads(false)} />}
      {history && <LeadHistory onClose={() => setHistory(false)} />}
    </div>
  );
}

/** one track: opened with a tap; held or right-clicked, a task for it or its tasks without opening it first */
function TrackCard({ t, previous }: { t: Track; previous: PreviousTrackDebriefs | null }) {
  const navigate = useNavigate();
  const newTask = useNewTask();
  const { readOnly } = useSession();
  const today = todayKey();
  const menu = useRowMenu({
    title: `ציר ${t.name}`,
    items: [
      { key: 'open', label: 'פתיחת הציר', icon: 'route', primary: true, run: () => navigate(`/tracks/${t.id}`) },
      ...(readOnly ? [] : [{ key: 'task', label: 'משימה לציר', icon: 'plus', run: () => newTask({ trackId: t.id, ownerIds: t.leadId ? [t.leadId] : undefined, deadline: isoAt(addDays(today, 7), '18:00') }) }]),
      { key: 'tasks', label: 'משימות הציר בכל המשימות', icon: 'tasks', run: () => navigate(`/tasks?track=${t.id}&scope=all`) },
      ...(t.overdueTasks ? [{ key: 'late', label: `${t.overdueTasks} באיחור`, icon: 'clock', run: () => navigate(`/tasks?track=${t.id}&scope=overdue`) }] : []),
    ],
  });
  return (
            <div className={`card week-card track-card holdable${t.totalTasks === 0 ? ' is-empty' : ''}${menu.lifted ? ' is-lifted' : ''}`} {...openable(unlessHeld(menu, () => navigate(`/tracks/${t.id}`)))} {...menu.bind}>
              <div>
                <div className="row gap-6 wrap">
                  <span className="strong" style={{ fontSize: 19 }}>
                    {t.name}
                  </span>
                  <PlansReviewedBadge value={t.plansReviewed} />
                </div>
                <div className="small mt-8">
                  {t.leadName ? `אחראי: ${t.leadName}` : <span className="text-orange">ללא אחראי</span>}
                  {/* nothing in it yet: said in the same line - no empty ring of 0% */}
                  {t.totalTasks === 0 && <span className="muted"> · אין עדיין משימות</span>}
                </div>
                <TrackPreviousDebriefs trackId={t.id} all={previous} />
              </div>
              {t.totalTasks > 0 && (
                <div className="row">
                  <div className="grow">
                    <div className="tiny muted">
                      {t.doneTasks}/{t.totalTasks} משימות
                      {t.overdueTasks > 0 && <span className="text-red strong"> · {t.overdueTasks} באיחור</span>}
                      {t.blockedTasks > 0 && <span className="text-orange"> · {t.blockedTasks} חסומות</span>}
                    </div>
                    {t.nextDeadline && <div className="tiny muted mt-8">הבא: {fmtDeadline(t.nextDeadline)}</div>}
                  </div>
                  <Ring value={t.readiness} size={64} />
                </div>
              )}
              {menu.menu}
            </div>
  );
}

/** Tracks without a lead: who led each, as the automatic backups kept it - put back in a tap. */
function LeadHistory({ onClose }: { onClose: () => void }) {
  const { data, error, loading } = useApi<TrackLeadHistory>('/api/tracks/lead-history', []);
  const toast = useToast();
  const [picked, setPicked] = useState<Set<number> | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const back = (data?.missing ?? []).filter((m) => m.lead?.active);
  const chosen = picked ?? new Set(back.map((m) => m.trackId));
  const restore = async () => {
    setBusy(true);
    setErr(null);
    try {
      const list = back.filter((m) => chosen.has(m.trackId));
      for (const m of list) await api.patch(`/api/tracks/${m.trackId}`, { leadId: m.lead!.id });
      emitLocalChange('weeks');
      toast({ title: list.length === 1 ? 'האחראי הוחזר' : `הוחזרו ${list.length} אחראים`, tone: 'green' });
      onClose();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title="אחראים על הצירים - בגיבויים"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-primary" disabled={busy || !back.some((m) => chosen.has(m.trackId))} onClick={() => void restore()}>
            {busy ? 'מחזיר...' : 'החזרת האחראים שסומנו'}
          </button>
          <button className="btn btn-ghost" onClick={onClose}>
            סגירה
          </button>
        </>
      }
    >
      <div className="col gap-12">
        {loading && !data ? (
          <>
            <p className="small muted">בודק בגיבויים האוטומטיים - זה לוקח כמה שניות...</p>
            <Loading rows={3} />
          </>
        ) : (
          <>
            <ErrorBox error={error ?? err} />
            {data && (
              <p className="small muted">
                נבדקו {data.checked} גיבויים - האחרונים, ואז אחד לכל יום אחורה. מה שנמצא מסומן להחזרה.
              </p>
            )}
            <div className="col gap-6">
              {[...(data?.missing ?? [])].sort((a, b) => Number(!!b.lead) - Number(!!a.lead)).map((m) => (
                <label key={m.trackId} className={`check track-lead-found${m.lead?.active ? '' : ' is-none'}`}>
                  <input
                    type="checkbox"
                    disabled={!m.lead?.active}
                    checked={!!m.lead?.active && chosen.has(m.trackId)}
                    onChange={() => {
                      const n = new Set(chosen);
                      if (n.has(m.trackId)) n.delete(m.trackId);
                      else n.add(m.trackId);
                      setPicked(n);
                    }}
                  />
                  <span className="grow col">
                    <b>{m.name}</b>
                    <span className="small muted">
                      {!m.lead
                        ? 'לא נמצא אחראי בגיבויים'
                        : `${m.lead.name || 'איש סגל'} - בגיבוי מ-${fmtDateTime(m.lead.at)}${m.lead.goneBy ? `, כבר לא ב-${fmtDateTime(m.lead.goneBy)}` : ''}${m.lead.active ? '' : ' (כבר לא בסגל)'}`}
                    </span>
                  </span>
                </label>
              ))}
            </div>
            {!!data?.activity.length && (
              <details className="small">
                <summary className="muted">מה נרשם ביומן הפעילות על הצירים והסגל</summary>
                <ul className="track-lead-log">
                  {data.activity.map((a, i) => (
                    <li key={i}>
                      <span className="mono tiny muted">{fmtDateTime(a.at)}</span> {a.text}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

/** Every track's lead, set in one place. */
function LeadsDialog({ tracks, onClose }: { tracks: Track[]; onClose: () => void }) {
  const { staff, users } = useSession();
  const toast = useToast();
  // the leads as the dialog opened: only what is changed here is saved (a lead changed meanwhile elsewhere stays)
  const [opened] = useState<Record<number, string>>(() => Object.fromEntries(tracks.map((t) => [t.id, t.leadId ? String(t.leadId) : ''])));
  const [chosen, setChosen] = useState<Record<number, string>>(opened);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const people = staff.length ? [...users.filter((u) => u.role === 'commander'), ...staff] : users;
  // a track that came after the dialog opened is not touched: only what was chosen here changes
  const changes = tracks.filter((t) => t.id in opened && (chosen[t.id] || '') !== opened[t.id]);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      for (const t of changes) await api.patch(`/api/tracks/${t.id}`, { leadId: chosen[t.id] ? Number(chosen[t.id]) : null });
      emitLocalChange('weeks');
      toast({ title: changes.length === 1 ? 'האחראי נשמר' : `נשמרו ${changes.length} אחראים`, body: 'כל אחראי חדש קיבל הודעה', tone: 'green' });
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="אחראים על הצירים"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-primary" disabled={busy || !changes.length} onClick={() => void save()}>
            {changes.length > 1 ? `שמירת ${changes.length} שינויים` : 'שמירה'}
          </button>
          <button className="btn btn-ghost" onClick={onClose}>
            ביטול
          </button>
        </>
      }
    >
      <div className="col gap-6">
        {tracks.map((t) => (
          <div key={t.id} className="row gap-12 track-lead-row">
            <span className="strong grow">{t.name}</span>
            <Select value={chosen[t.id] ?? ''} onChange={(e) => setChosen({ ...chosen, [t.id]: e.target.value })} aria-label={`אחראי על ציר ${t.name}`} style={{ maxWidth: 220 }}>
              <option value="">ללא אחראי</option>
              {people.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.displayName}
                </option>
              ))}
            </Select>
          </div>
        ))}
        <ErrorBox error={error} />
      </div>
    </Modal>
  );
}

function TrackForm({ track, onClose }: { track?: Track; onClose: () => void }) {
  const isCommander = useSession().can('tracks');
  const toast = useToast();
  const [name, setName] = useState(track?.name ?? '');
  const [lead, setLead] = useState<number[]>(track?.leadId ? [track.leadId] : []);
  const [goals, setGoals] = useState(track?.goals ?? '');
  const [words, setWords] = useState((track?.keywords ?? []).join(', '));
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    try {
      const keywords = words.split(/[,\n]/).map((w) => w.trim()).filter(Boolean);
      const body = isCommander ? { name: name.trim(), leadId: lead[0] ?? null, goals, keywords } : { goals, keywords };
      if (track) {
        const patch = changedFields<Record<string, unknown>>({ ...track }, body);
        if (Object.keys(patch).length) await api.patch(`/api/tracks/${track.id}`, patch);
      } else await api.post('/api/tracks', body);
      toast({ title: 'הציר נשמר', tone: 'green' });
      emitLocalChange('weeks');
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Modal
      title={track ? `עריכת ציר ${track.name}` : 'ציר חדש'}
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
            <Field label="שם הציר" required className="span-2">
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="לדוגמה: מסע פתיחה" />
            </Field>
            <Field label="אחראי על הציר" className="span-2">
              <UserPicker value={lead} onChange={setLead} multiple={false} />
            </Field>
          </>
        )}
        <Field label="מטרות הציר" className="span-2">
          <textarea className="textarea" value={goals} onChange={(e) => setGoals(e.target.value)} placeholder="מה הציר צריך להשיג בקורס, ואבני הדרך שלו" />
        </Field>
        <Field label='מילות מפתח בלו"ז' className="span-2" hint='פעילות בלו"ז ששמה כולל את שם הציר או אחת מהמילים האלה שייכת לציר, ונכנסת לאישור התוכנית שלו. מפרידים בפסיק.'>
          <input className="input" value={words} onChange={(e) => setWords(e.target.value)} placeholder='לדוגמה: כש"ג, ריצה, קא"ח' maxLength={600} />
        </Field>
      </div>
      <div className="mt-12">
        <ErrorBox error={error} />
      </div>
    </Modal>
  );
}

type GroupBy = 'week' | 'status' | 'owner';

export function TrackPage() {
  const { id } = useParams();
  const { data, error, loading, status } = useApi<TrackDetail>(`/api/tracks/${id}`, ['weeks', 'tasks', 'debriefs', 'users', 'settings']);
  const { can } = useSession();
  const isCommander = can('tracks');
  // the track's plan, to present to the commander above (pages/TrackPlanPage.tsx)
  const canPlans = can('plans');
  const newTask = useNewTask();
  const toast = useToast();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [groupBy, setGroupBy] = useState<GroupBy>('week');
  // a week picked from the readiness bars: its tasks, grouped by week, come into view and light up
  const [pointed, setPointed] = useState<{ key: string; at: number } | null>(null);
  useScrollToPrevious(!!data?.previous?.debriefs.length);
  const showWeek = (name: string) => {
    setGroupBy('week');
    setPointed({ key: name, at: Date.now() });
  };

  if (loading && !data)
    return (
      <div className="page">
        <Loading rows={4} />
      </div>
    );
  if (!data)
    return (
      <div className="page">
        <PageError error={error} status={status} what="הציר" back="/tracks" backLabel="לצירים בקורס" />
      </div>
    );
  const t = data.track;
  const today = todayKey();
  const remove = async () => {
    const ok = await ask({
      title: `למחוק את הציר "${t.name}"?`,
      body: t.totalTasks ? `${t.totalTasks} המשימות שלו יישארו, בלי שיוך לציר.` : undefined,
      confirm: 'מחיקה',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.del(`/api/tracks/${t.id}`);
      emitLocalChange('weeks');
      toast({ title: `הציר "${t.name}" נמחק`, tone: 'green' });
      navigate('/tracks');
    } catch (e) {
      toast({ title: (e as Error).message, tone: 'red' });
    }
  };

  return (
    <TaskBulkScope tasks={data.tasks}>
      <div className="page">
        <PageHead
          eyebrow={
            <Link to="/tracks" className="muted">
              צירים בקורס
            </Link>
          }
          title={`ציר ${t.name}`}
          sub={t.leadName ? `אחראי: ${t.leadName}` : 'ללא אחראי'}
          actions={
            <>
              <BulkToggle />
              {data.canManage && (
                <button className="btn btn-ghost" onClick={() => setEditing(true)}>
                  <Icon name="edit" /> עריכה
                </button>
              )}
              {isCommander && (
                <button className="btn btn-ghost" onClick={() => void remove()}>
                  <Icon name="trash" /> מחיקה
                </button>
              )}
              <Link to={`/tasks?track=${t.id}&scope=all`} className="btn btn-ghost">
                <Icon name="tasks" /> בכל המשימות
              </Link>
              {canPlans && (
                <Link to={`/plans/tracks/${t.id}`} className="btn btn-ghost">
                  <Icon name="stamp" /> אישור תוכנית
                </Link>
              )}
              <button className="btn btn-primary" onClick={() => newTask({ trackId: t.id, ownerIds: t.leadId ? [t.leadId] : undefined, deadline: isoAt(addDays(today, 7), '18:00') })}>
                <Icon name="plus" /> משימה לציר
              </button>
            </>
          }
        />

        <PlansReviewedRow of="tracks" id={t.id} leadId={t.leadId} value={t.plansReviewed} />

        {!!data.previous?.debriefs.length && (
          <div className="prev-debrief-row" id="prev-debriefs">
            <PreviousDebriefLinks items={data.previous.debriefs} to={(d) => `/tracks/${t.id}/previous-debrief/${d}`} archiveName={data.previous.courseName} />
          </div>
        )}
        <div className="grid-3 fade-in">
          <div className="card card-pad row">
            <Ring value={t.readiness} size={104} tone={t.totalTasks === 0 ? 'gray' : undefined} />
            <div>
              <div className="label-caps">מוכנות</div>
              <div className="strong" style={{ fontSize: 18 }}>
                {t.doneTasks} מתוך {t.totalTasks} הושלמו
              </div>
              {t.overdueTasks > 0 && <div className="small text-red strong">{t.overdueTasks} באיחור</div>}
              {t.blockedTasks > 0 && <div className="small text-orange">{t.blockedTasks} חסומות</div>}
              {t.nextDeadline && <div className="tiny muted">הדד-ליין הבא: {fmtDeadline(t.nextDeadline)}</div>}
            </div>
          </div>
          <div className="card card-pad grid-span-2">
            <div className="label-caps mb-12">מוכנות לפי שבוע בקורס</div>
            {data.byWeek.length === 0 ? (
              <p className="small muted">אין עדיין משימות בציר. משימה שתסמנו בה "ציר בקורס: {t.name}" תופיע כאן, מחולקת לפי השבועות.</p>
            ) : (
              <div className="col gap-6">
                {data.byWeek.map((w) => (
                  <button key={w.weekId ?? 'none'} type="button" className="row small track-week-bar" onClick={() => showWeek(w.name)} title={`משימות הציר ב${w.name}`}>
                    <span style={{ width: 130 }} className="strong clip-text">
                      {w.name}
                    </span>
                    <div className="grow">
                      <Bar value={w.readiness} label={`מוכנות ${w.name}`} />
                    </div>
                    <span className="mono" style={{ width: 90, textAlign: 'left' }}>
                      {w.readiness}% · {w.done}/{w.total}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="split mt-16">
          <div>
            <div className="row wrap list-head">
              <div className="section-title grow" style={{ margin: '6px 0' }}>
                <h2>משימות הציר</h2>
                <span className="count-pill">{data.tasks.length}</span>
              </div>
              <Seg
                value={groupBy}
                onChange={setGroupBy}
                options={[
                  { value: 'week', label: 'לפי שבוע' },
                  { value: 'status', label: 'לפי מצב' },
                  { value: 'owner', label: 'לפי אחראי' },
                ]}
              />
            </div>
            <TaskRowsAround trackId={t.id}>
              <Grouped tasks={data.tasks} by={groupBy} pointed={pointed} />
            </TaskRowsAround>
          </div>
          <div className="col gap-16 sticky-side">
            <div className="card card-pad">
              <div className="label-caps">מהלו"ז לפי</div>
              <div className="row wrap gap-6 mt-8">
                {[t.name, ...t.keywords].map((w) => (
                  <span key={w} className="badge">
                    {w}
                  </span>
                ))}
              </div>
              <p className="tiny muted mt-8">פעילויות בלו"ז ששמן כולל אחת מהמילים - הן הפעילויות של הציר באישור התוכנית{data.canManage ? '. להוספת מילים: "עריכה".' : '.'}</p>
            </div>
            <div className="card card-pad">
              <div className="label-caps">מטרות הציר</div>
              {t.goals ? (
                <p className="small mt-8" style={{ whiteSpace: 'pre-wrap' }}>
                  {t.goals}
                </p>
              ) : (
                <p className="small muted mt-8">{data.canManage ? 'עוד לא נכתבו מטרות - "עריכה" כדי להוסיף.' : 'עוד לא נכתבו מטרות.'}</p>
              )}
            </div>
            <Remarks subject="track" id={t.id} />
            <TrackActivityFiles trackId={t.id} trackName={t.name} />
            {data.byDomain.length > 0 && (
              <div className="card card-pad">
                <div className="label-caps mb-12">לפי תחום</div>
                <div className="col gap-6">
                  {data.byDomain.map((d) => (
                    <div key={d.domain} className="row small">
                      <span className="grow">{d.domain}</span>
                      <span className="mono">
                        {d.done}/{d.total}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
        <TrackLessons data={data} />
        {editing && <TrackForm track={t} onClose={() => setEditing(false)} />}
      </div>
    </TaskBulkScope>
  );
}

/** the lessons debriefs gave the track: this course's, and the previous cycle's in the track of the same name */
function TrackLessons({ data }: { data: TrackDetail }) {
  const prev = data.previous;
  return (
    <div className="track-lessons mt-16" id="lessons">
      <section className="card card-pad" aria-labelledby="track-lessons-h">
        <div className="section-title" style={{ margin: 0 }}>
          <h2 id="track-lessons-h">לקחים בציר</h2>
          <span className="count-pill">{data.lessons.length}</span>
        </div>
        {data.lessons.length ? (
          <LessonList lessons={data.lessons} />
        ) : (
          <p className="small muted mt-8">עוד אין. בכל לקח בתחקיר אפשר לבחור "ציר הכשרה" - והוא יופיע כאן, ובציר הזה במחזור הבא.</p>
        )}
      </section>
      {prev && (
        <section className="card card-pad" aria-labelledby="track-prev-h">
          <div className="section-title" style={{ margin: 0 }}>
            <h2 id="track-prev-h">לקחים מהמחזור הקודם</h2>
            <span className="count-pill">{prev.lessons.length}</span>
          </div>
          <p className="tiny muted">{prev.courseName} - הציר באותו שם</p>
          {prev.lessons.length ? <LessonList lessons={prev.lessons} /> : <p className="small muted mt-8">במחזור הקודם לא נרשמו לקחים בציר הזה.</p>}
        </section>
      )}
    </div>
  );
}

function LessonList({ lessons }: { lessons: TrackLesson[] }) {
  return (
    <ul className="track-lesson-list">
      {lessons.map((l) => (
        <li key={l.id} className="track-lesson">
          <div className="prewrap">{l.body}</div>
          <div className="tiny muted row wrap gap-6">
            {l.horizon && <span className={`badge ${l.horizon === 'next' ? 't-blue' : 't-orange'}`}>{l.horizon === 'next' ? 'למחזור הבא' : 'להמשך המחזור'}</span>}
            <span>
              {l.debriefId ? <Link to={`/debriefs/${l.debriefId}`}>{l.debriefTitle}</Link> : l.debriefTitle} · {DEBRIEF_KIND_LABELS[l.debriefKind as DebriefKind] ?? 'תחקיר'} ·{' '}
              {shortDate(l.occurredOn)}
            </span>
            {l.owner && <span>באחריות: {l.owner}</span>}
            {l.taskId ? (
              <Link to={`/tasks/${l.taskId}`} className="badge">
                <Icon name="tasks" size={11} /> משימה{l.taskStatus ? ` · ${STATUS_LABELS[l.taskStatus]}` : ''}
              </Link>
            ) : (
              l.taskStatus && <span>משימה · {STATUS_LABELS[l.taskStatus]}</span>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

const TRACK_GROUPS: Record<GroupBy, (t: Task) => string> = {
  week: (t) => t.weekName || 'ללא שבוע',
  owner: (t) => t.ownerName,
  status: byOpenStatus,
};

/** the track's open tasks under headings - what is done, in one drawer under them */
function Grouped({ tasks, by, pointed }: { tasks: Task[]; by: GroupBy; pointed?: { key: string; at: number } | null }) {
  useEffect(() => {
    if (!pointed) return;
    const el = [...document.querySelectorAll<HTMLElement>('.track-tasks .task-group')].find((g) => g.dataset.group === pointed.key);
    if (!el) return;
    el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    el.classList.remove('is-pointed');
    void el.offsetWidth;
    el.classList.add('is-pointed');
  }, [pointed]);
  return (
    <div className="track-tasks">
      <GroupedTaskList tasks={tasks} by={TRACK_GROUPS[by]} drawerId="track-done" empty={<Empty icon="route" title="אין משימות בציר" text='"משימה לציר" פותחת משימה שכבר משויכת אליו.' />} />
    </div>
  );
}
