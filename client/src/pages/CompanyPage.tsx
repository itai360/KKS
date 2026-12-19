// The company commander's page (מ"פ): the instruction observation of every staff member (תצפית הדרכה) -
// the course's form, filled in on the screen and kept, to Word or print - and the company roles the company
// commander follows directly: the cadets chosen as ס' מ"פ and קב"ט, their experiences and their tracking.

import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { fmtDateIL, shortDate } from '@shared/dates';
import {
  APPENDIX,
  APPENDIX_HEADING,
  EXAMPLES_LABEL,
  FREE_LABEL,
  IMPROVE_LABEL,
  INSTRUCTIONS,
  INSTRUCTIONS_HEADING,
  ITEMS_HEAD,
  LESSON_FIELDS,
  LESSON_HEADING,
  OBSERVATION_PARTS,
  OBSERVATION_TITLE,
  OBSERVER_HEADING,
  OBSERVER_VIEW_LABEL,
  PERSON_FIELDS,
  PHENOMENON_LABEL,
  REFLECTION_LABEL,
  SCALE,
  SCORES,
  STAFF_HEADING,
  STRENGTHS_LABEL,
  SUMMARY_HEADING,
  TODO_LABEL,
  emptyObservation,
  partKeys,
  scoreAverage,
  scoreMeaning,
  scoreTone,
  type ObservationForm,
  type PersonDetails,
  type Phenomenon,
  type Score,
  type StaffObservation,
} from '@shared/observation';
import { CATEGORY_INFO, TRACK_STAGES, weekRange, type StageKey, type TakpatzCompanyRow, type TakpatzTrackRow } from '@shared/takpatz';
import { emptyStaffFeedback, PERIOD_LABELS, periodHeading, type StaffFeedbackForm } from '@shared/staffFeedback';
import type { Experience, User } from '@shared/types';
import { StaffFeedbackEditor } from '../components/StaffFeedbackEditor';
import { ask } from '../components/Confirm';
import { WordButton } from '../components/DocNav';
import { Icon } from '../components/Icon';
import { StageCell, StageEditor } from '../components/takpatz/Tracking';
import { useToast } from '../components/Toasts';
import { DateInput, Empty, ErrorBox, Loading, PageHead, Seg } from '../components/ui';
import { api } from '../lib/api';
import { todayKey } from '../lib/format';
import { emitLocalChange } from '../lib/realtime';
import { useSession } from '../lib/session';
import { useApi } from '../lib/useApi';
import { ExperienceCard } from './ExperiencesPage';
import { BulkScope } from '../components/Bulk';

type Tab = 'observations' | 'roles';

export function CompanyPage() {
  const { isCommander } = useSession();
  const [tab, setTab] = useState<Tab>('observations');
  if (!isCommander) return <Empty icon="shield" title="הדף שמור למ״פ" />;
  return (
    <div className="page company-page">
      <PageHead title="מ״פ" sub="תצפית הדרכה ומשוב אמצע / סוף מחזור על אנשי הסגל, וההתנסויות של הצוערים שנבחרו לס׳ מ״פ ולקב״ט." />
      <div className="no-print">
        <Seg<Tab>
          value={tab}
          onChange={setTab}
          options={[
            { value: 'observations', label: 'משובי סגל', icon: 'eye' },
            { value: 'roles', label: 'ס׳ מ״פ וקב״ט', icon: 'target' },
          ]}
        />
      </div>
      {tab === 'observations' ? <Observations /> : <CompanyRoles />}
    </div>
  );
}

// ---------------- the staff: observations and feedback ----------------

type Editing = { id: number | null; staffId: number } & ({ kind: 'observation'; form: ObservationForm } | { kind: 'feedback'; form: StaffFeedbackForm });

const avgText = (n: number | null) => (n === null ? '-' : n.toFixed(1));
const reviewDate = (o: StaffObservation) => o.form.date;
const reviewWhat = (o: StaffObservation) => (o.kind === 'feedback' ? PERIOD_LABELS[o.form.period].split(' ')[0] : o.form.lessonType || 'ללא סוג שיעור');

function Observations() {
  const { user, users, settings } = useSession();
  const toast = useToast();
  const { data, error, loading } = useApi<StaffObservation[]>('/api/observations', ['users']);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [openStaff, setOpenStaff] = useState<number | null>(null);
  const staff = useMemo(() => users.filter((u) => u.active && u.id !== user.id), [users, user.id]);
  const byStaff = useMemo(() => {
    const m = new Map<number, StaffObservation[]>();
    for (const o of data ?? []) m.set(o.staffId, [...(m.get(o.staffId) ?? []), o]);
    return m;
  }, [data]);

  /** the staff member's rank and personal number as written last, in either form - not typed again */
  const knownOf = (id: number) => {
    const out = { rank: '', number: '', role: '', branch: '' };
    for (const o of byStaff.get(id) ?? []) {
      out.rank ||= o.form.staff.rank;
      out.number ||= o.form.staff.number;
      out.role ||= o.form.staff.role;
      if (o.kind === 'feedback') out.branch ||= o.form.staff.branch;
    }
    return out;
  };

  /** a new observation: the observer is the one filling it in, the staff member as known */
  const startObservation = (s: User) => {
    const form = emptyObservation();
    const mine = (data ?? []).find((o): o is Extract<StaffObservation, { kind: 'observation' }> => o.kind === 'observation' && !!o.form.observer.name.trim());
    const known = knownOf(s.id);
    form.observer = { name: user.displayName, rank: mine?.form.observer.rank ?? '', number: mine?.form.observer.number ?? '', role: mine?.form.observer.role || user.title };
    form.staff = { name: s.displayName, rank: known.rank, number: known.number, role: known.role || s.title };
    form.date = todayKey();
    setEditing({ id: null, staffId: s.id, kind: 'observation', form });
  };
  /** a new feedback: the middle of the cycle first, then its end */
  const startFeedback = (s: User) => {
    const form = emptyStaffFeedback();
    const known = knownOf(s.id);
    const had = (byStaff.get(s.id) ?? []).filter((o) => o.kind === 'feedback');
    form.period = had.some((o) => o.kind === 'feedback' && o.form.period === 'mid') ? 'end' : 'mid';
    form.staff = { name: s.displayName, number: known.number, rank: known.rank, role: known.role || s.title, branch: known.branch };
    form.course = settings.courseName;
    form.date = todayKey();
    setEditing({ id: null, staffId: s.id, kind: 'feedback', form });
  };

  const remove = async (o: StaffObservation) => {
    const what = o.kind === 'feedback' ? `את ה${periodHeading(o.form.period)}` : 'את התצפית';
    if (!(await ask({ title: `למחוק ${what} על ${o.staffName}${o.form.date ? ` מ-${fmtDateIL(o.form.date)}` : ''}?`, confirm: 'מחיקה', danger: true }))) return;
    try {
      await api.del(`/api/observations/${o.id}`);
      emitLocalChange('users');
      toast({ title: 'נמחק' });
    } catch (e) {
      toast({ title: e instanceof Error ? e.message : 'המחיקה לא הצליחה', tone: 'red' });
    }
  };

  if (editing?.kind === 'observation') return <ObservationEditor editing={{ id: editing.id, staffId: editing.staffId, form: editing.form }} onClose={() => setEditing(null)} />;
  if (editing?.kind === 'feedback') return <StaffFeedbackEditor id={editing.id} staffId={editing.staffId} initial={editing.form} onClose={() => setEditing(null)} />;
  return (
    <div className="col gap-12">
      <ErrorBox error={error} />
      {loading && !data ? (
        <Loading rows={4} />
      ) : !staff.length ? (
        <Empty icon="users" title="אין אנשי סגל" />
      ) : (
        <div className="obs-staff">
          {staff.map((s) => {
            const list = byStaff.get(s.id) ?? [];
            const observations = list.filter((o) => o.kind === 'observation');
            const feedbacks = list.filter((o) => o.kind === 'feedback');
            const open = openStaff === s.id;
            const lastObs = observations[0];
            const lastFb = feedbacks[0];
            return (
              <div key={s.id} className={`card card-pad obs-staff-card${list.length ? '' : ' is-empty'}`}>
                <div className="row gap-8 wrap">
                  <div className="grow">
                    <div className="strong">{s.displayName}</div>
                    <div className="tiny muted">{s.title || 'סגל'}</div>
                  </div>
                  {lastObs && (
                    <span className={`badge obs-avg-badge ${scoreTone(lastObs.average)}`} title="ממוצע התצפית האחרונה (ציון 0 - לא רלוונטי - לא נספר)">
                      תצפית {avgText(lastObs.average)}
                    </span>
                  )}
                  {lastFb && lastFb.kind === 'feedback' && (
                    <span className={`badge obs-avg-badge ${scoreTone(lastFb.average)}`} title={`ממוצע ה${periodHeading(lastFb.form.period)} האחרון`}>
                      משוב {avgText(lastFb.average)}
                    </span>
                  )}
                </div>
                <div className="row gap-6 wrap mt-8">
                  <button className="btn btn-sm btn-primary" onClick={() => startObservation(s)}>
                    <Icon name="plus" /> תצפית
                  </button>
                  <button className="btn btn-sm" onClick={() => startFeedback(s)}>
                    <Icon name="plus" /> משוב אמצע / סוף
                  </button>
                </div>
                <div className="tiny muted mt-8">
                  {list.length ? (
                    <button type="button" className="obs-staff-link" onClick={() => setOpenStaff(open ? null : s.id)} aria-expanded={open}>
                      {[observations.length === 1 ? 'תצפית אחת' : observations.length ? `${observations.length} תצפיות` : '', feedbacks.length === 1 ? 'משוב אחד' : feedbacks.length ? `${feedbacks.length} משובים` : '']
                        .filter(Boolean)
                        .join(' · ')}
                    </button>
                  ) : (
                    'טרם נערכו תצפית או משוב'
                  )}
                </div>
                {open && (
                  <ul className="obs-list">
                    {list.map((o) => (
                      <li key={o.id}>
                        <span className={`badge ${o.kind === 'feedback' ? 't-green' : 't-blue'}`}>{o.kind === 'feedback' ? 'משוב' : 'תצפית'}</span>
                        <span className="mono tiny">{reviewDate(o) ? shortDate(reviewDate(o)) : '-'}</span>
                        <span className="grow small" title={reviewWhat(o)}>{reviewWhat(o)}</span>
                        <span className={`badge obs-avg-badge ${scoreTone(o.average)}`} title="ממוצע">
                          {avgText(o.average)}
                        </span>
                        <button className="btn btn-sm" aria-label="פתיחה" title="פתיחה" onClick={() => setEditing(o.kind === 'feedback' ? { id: o.id, staffId: o.staffId, kind: 'feedback', form: o.form } : { id: o.id, staffId: o.staffId, kind: 'observation', form: o.form })}>
                          <Icon name="edit" />
                        </button>
                        <button className="btn btn-sm btn-ghost" aria-label="מחיקה" onClick={() => void remove(o)}>
                          <Icon name="trash" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ObservationEditor({ editing, onClose }: { editing: { id: number | null; staffId: number; form: ObservationForm }; onClose: () => void }) {
  const { settings } = useSession();
  const toast = useToast();
  const [form, setForm] = useState<ObservationForm>(editing.form);
  const [id, setId] = useState(editing.id);
  const [saved, setSaved] = useState(JSON.stringify(editing.form));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = JSON.stringify(form) !== saved;
  const total = scoreAverage(form.scores);

  const set = <K extends keyof ObservationForm>(k: K, v: ObservationForm[K]) => setForm((f) => ({ ...f, [k]: v }));
  const setPerson = (who: 'observer' | 'staff', k: keyof PersonDetails, v: string) => setForm((f) => ({ ...f, [who]: { ...f[who], [k]: v } }));
  const setScore = (key: string, s: Score) =>
    setForm((f) => {
      const scores = { ...f.scores };
      if (scores[key] === s) delete scores[key];
      else scores[key] = s;
      return { ...f, scores };
    });
  const setPhen = (which: 'strengths' | 'improve', i: 0 | 1, k: keyof Phenomenon, v: string) =>
    setForm((f) => {
      const pair = [...f[which]] as [Phenomenon, Phenomenon];
      pair[i] = { ...pair[i], [k]: v };
      return { ...f, [which]: pair };
    });

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = { kind: 'observation', staffId: editing.staffId, form };
      const o = id === null ? await api.post<StaffObservation>('/api/observations', body) : await api.put<StaffObservation>(`/api/observations/${id}`, body);
      setId(o.id);
      setSaved(JSON.stringify(form));
      emitLocalChange('users');
      toast({ title: 'התצפית נשמרה', tone: 'green' });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'השמירה לא הצליחה');
    } finally {
      setBusy(false);
    }
  };
  const close = async () => {
    if (dirty && !(await ask({ title: 'לצאת בלי לשמור?', body: 'השינויים בתצפית לא נשמרו.', confirm: 'יציאה בלי שמירה', danger: true }))) return;
    onClose();
  };
  const title = `${OBSERVATION_TITLE} - ${form.staff.name || 'איש סגל'}${form.date ? ` - ${fmtDateIL(form.date)}` : ''}`;

  const personTable = (who: 'observer' | 'staff') => (
    <table className="doc-table obs-table">
      <thead>
        <tr>
          {PERSON_FIELDS.map((f) => (
            <th key={f.key}>{f.label}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        <tr>
          {PERSON_FIELDS.map((f) => (
            <td key={f.key}>
              <input className="input obs-input" aria-label={`${who === 'observer' ? 'המתצפת' : 'איש הסגל'} - ${f.label}`} value={form[who][f.key]} maxLength={f.key === 'number' ? 20 : 120} onChange={(e) => setPerson(who, f.key, e.target.value)} />
            </td>
          ))}
        </tr>
      </tbody>
    </table>
  );
  const phenomena = (which: 'strengths' | 'improve', label: string) => (
    <div className="obs-phen">
      <h3>{label}</h3>
      {([0, 1] as const).map((i) => (
        <div key={i} className="obs-phen-pair">
          <label className="obs-line">
            <span className="obs-line-label">
              {i + 1}. {PHENOMENON_LABEL}
            </span>
            <textarea className="input obs-text" rows={1} value={form[which][i].phenomenon} maxLength={1000} onChange={(e) => setPhen(which, i, 'phenomenon', e.target.value)} />
          </label>
          <label className="obs-line">
            <span className="obs-line-label">{EXAMPLES_LABEL}</span>
            <textarea className="input obs-text" rows={2} value={form[which][i].examples} maxLength={2000} onChange={(e) => setPhen(which, i, 'examples', e.target.value)} />
          </label>
        </div>
      ))}
      <label className="obs-line">
        <span className="obs-line-label strong">{TODO_LABEL}</span>
        <textarea
          className="input obs-text"
          rows={2}
          value={which === 'strengths' ? form.strengthsTodo : form.improveTodo}
          maxLength={2000}
          onChange={(e) => set(which === 'strengths' ? 'strengthsTodo' : 'improveTodo', e.target.value)}
        />
      </label>
    </div>
  );

  return (
    <div className="col gap-12">
      <div className="doc-toolbar no-print row wrap gap-8">
        <button className="btn" onClick={() => void close()}>
          <Icon name="chevronRight" /> חזרה לסגל
        </button>
        <span className="grow" />
        <span className="small muted">
          ממוצע: <b className={`obs-avg ${scoreTone(total)}`}>{avgText(total)}</b>
        </span>
        <WordButton title={title} target=".obs-doc" />
        <button className="btn" onClick={() => window.print()}>
          <Icon name="print" /> הדפסה / PDF
        </button>
        <button className="btn btn-primary" disabled={busy || (!dirty && id !== null)} onClick={() => void save()}>
          <Icon name="check" /> {busy ? 'שומר...' : dirty || id === null ? 'שמירה' : 'נשמר'}
        </button>
      </div>
      <ErrorBox error={error} />

      <article className="doc obs-doc" aria-label={title}>
        <header className="doc-head">
          <div className="doc-kicker">{settings.courseName}</div>
          <h1>{OBSERVATION_TITLE}</h1>
        </header>

        <section>
          <h2>{OBSERVER_HEADING}</h2>
          {personTable('observer')}
          <h2>{STAFF_HEADING}</h2>
          {personTable('staff')}
          <h2>{LESSON_HEADING}</h2>
          <table className="doc-table obs-table">
            <thead>
              <tr>
                {LESSON_FIELDS.map((f) => (
                  <th key={f.key}>{f.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <input className="input obs-input" aria-label="סוג השיעור" value={form.lessonType} maxLength={200} onChange={(e) => set('lessonType', e.target.value)} />
                </td>
                <td>
                  <DateInput value={form.date} onChange={(v) => set('date', v)} aria-label="תאריך" />
                </td>
                <td>
                  <input className="input obs-input" aria-label="מקום" value={form.place} maxLength={200} onChange={(e) => set('place', e.target.value)} />
                </td>
              </tr>
            </tbody>
          </table>
        </section>

        <section>
          <h2>{INSTRUCTIONS_HEADING}</h2>
          <p>{INSTRUCTIONS}</p>
          <table className="doc-table obs-scale">
            <thead>
              <tr>
                <th>ציון</th>
                <th>משמעות</th>
              </tr>
            </thead>
            <tbody>
              {SCALE.map((s) => (
                <tr key={s.score}>
                  <td className="obs-num">{s.score}</td>
                  <td>{s.meaning}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        {OBSERVATION_PARTS.map((p) => {
          const keys = partKeys(p);
          const avg = scoreAverage(form.scores, keys);
          return (
            <section key={p.key}>
              <h2>
                {p.title}
                {avg !== null && <span className={`obs-part-avg no-print obs-avg ${scoreTone(avg)}`}> · ממוצע {avgText(avg)}</span>}
              </h2>
              <p className="obs-keywords">{p.keywords}</p>
              <table className="doc-table obs-items">
                <thead>
                  <tr>
                    <th>{ITEMS_HEAD[0]}</th>
                    <th className="obs-score-col">{ITEMS_HEAD[1]}</th>
                    <th>{ITEMS_HEAD[2]}</th>
                  </tr>
                </thead>
                <tbody>
                  {p.items.map((item, i) => {
                    const key = keys[i];
                    const cur = form.scores[key];
                    return (
                      <tr key={key}>
                        <td>{item}</td>
                        <td className="obs-score-col">
                          <div className="obs-scores no-print" role="radiogroup" aria-label={`ציון - ${item}`}>
                            {SCORES.map((s) => (
                              <button key={s} type="button" role="radio" aria-checked={cur === s} title={scoreMeaning(s)} className={`obs-score s${s}${cur === s ? ' on' : ''}`} onClick={() => setScore(key, s)}>
                                {s}
                              </button>
                            ))}
                          </div>
                          <span className={`obs-chosen ${scoreTone(cur)}${cur === undefined ? ' is-empty' : ''}`}>{cur === undefined ? '' : `${cur} · ${scoreMeaning(cur)}`}</span>
                        </td>
                        <td>
                          <textarea
                            className="input obs-text"
                            rows={2}
                            aria-label={`הערות - ${item}`}
                            value={form.notes[key] ?? ''}
                            maxLength={1500}
                            onChange={(e) => set('notes', { ...form.notes, [key]: e.target.value })}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          );
        })}

        <section>
          <h2>{SUMMARY_HEADING}</h2>
          <h3>{REFLECTION_LABEL}</h3>
          {([0, 1] as const).map((i) => (
            <label key={i} className="obs-line">
              <span className="obs-line-label">{i + 1}.</span>
              <textarea
                className="input obs-text"
                rows={2}
                value={form.reflection[i]}
                maxLength={2000}
                onChange={(e) => {
                  const r = [...form.reflection] as [string, string];
                  r[i] = e.target.value;
                  set('reflection', r);
                }}
              />
            </label>
          ))}
          <h3>{OBSERVER_VIEW_LABEL}</h3>
          {phenomena('strengths', STRENGTHS_LABEL)}
          {phenomena('improve', IMPROVE_LABEL)}
          <h3>{FREE_LABEL}</h3>
          <textarea className="input obs-text" rows={4} aria-label={FREE_LABEL} value={form.free} maxLength={5000} onChange={(e) => set('free', e.target.value)} />
        </section>

        <section className="obs-appendix">
          <h2>{APPENDIX_HEADING}</h2>
          <ol>
            {APPENDIX.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ol>
        </section>
      </article>
    </div>
  );
}

// ---------------- ס' מ"פ and קב"ט ----------------

function CompanyRoles() {
  const { data, error, loading } = useApi<{ experiences: Experience[]; tracking: TakpatzCompanyRow[]; stages?: Record<number, TakpatzTrackRow> }>('/api/company-roles', ['cadets', 'tasks', 'takpatz', 'weeks', 'users']);
  const [stage, setStage] = useState<{ row: TakpatzTrackRow; key: StageKey } | null>(null);
  const toast = useToast();
  const mutate = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      emitLocalChange('takpatz');
      return true;
    } catch (e) {
      toast({ title: e instanceof Error ? e.message : 'השמירה לא הצליחה', tone: 'red' });
      return false;
    }
  };
  const experiences = data?.experiences ?? [];
  const marks = data?.stages ?? {};
  // a row of the takpatz already shown with its experience above is marked there - one place for each
  const tracking = useMemo(() => {
    const shown = Object.values(data?.stages ?? {});
    const placements = new Set(shown.map((r) => r.placementId).filter(Boolean));
    const rows = new Set(shown.map((r) => r.trackingId).filter(Boolean));
    return (data?.tracking ?? []).filter((r) => !(r.placementId && placements.has(r.placementId)) && !(r.trackingId && rows.has(r.trackingId)));
  }, [data]);
  const allTracking = data?.tracking.length ?? 0;
  if (loading && !data) return <Loading rows={3} />;
  return (
    <div className="col gap-16">
      <ErrorBox error={error} />
      <section className="col gap-8">
        <h2 className="h-sec">התנסויות</h2>
        {!experiences.length ? (
          <Empty icon="target" title="אין התנסויות ס׳ מ״פ או קב״ט" text="התנסות רוחב של ס׳ מ״פ או קב״ט - ממסך ההתנסויות או משיבוץ סופי בתקפ״צ - מופיעה כאן, עם המשוב שלה." />
        ) : (
          // deleted as in the experiences screen: the card's trash (or a swipe) - one tied to a final placement of the
          // takpatz is taken out there
          <BulkScope entity="experiences" noun="התנסויות" topics={['cadets', 'tasks']} ids={experiences.filter((x) => x.canEdit).map((x) => x.id)} actions={[{ key: 'delete', label: 'מחיקה', icon: 'trash', danger: true, confirm: 'למחוק {n} התנסויות?' }]}>
            <div className="grid-2">
              {experiences.map((x) => (
                <ExperienceCard key={x.id} x={x}>
                  {marks[x.id] && <ExperienceStages row={marks[x.id]} onOpen={(key) => setStage({ row: marks[x.id], key })} />}
                </ExperienceCard>
              ))}
            </div>
          </BulkScope>
        )}
      </section>
      <section className="col gap-8">
        <h2 className="h-sec">מעקב מהתקפ״צ</h2>
        {!tracking.length ? (
          allTracking ? (
            <p className="tiny muted">כל ההתנסויות של ס׳ מ״פ וקב״ט מהתקפ״צ מופיעות למעלה, ושם מסמנים את השלבים שלהן.</p>
          ) : (
            <Empty icon="board" title="אין צוערים שנבחרו לס׳ מ״פ או לקב״ט בתקפ״צ" />
          )
        ) : (
          <div className="table-wrap">
            <table className="table obs-roles">
              <thead>
                <tr>
                  <th>צוער</th>
                  <th>צוות</th>
                  <th>התנסות</th>
                  <th>שבועות</th>
                  {TRACK_STAGES.map((s) => (
                    <th key={s.key}>{s.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tracking.map((r) => (
                  <tr key={r.key}>
                    <td>
                      <Link to={`/cadets/${r.cadetId}`}>{r.cadetName}</Link>
                    </td>
                    <td>
                      <Link to={`/takpatz/${r.teamId}`}>{r.teamName}</Link>
                    </td>
                    <td>
                      {r.label}
                      {r.category && <span className="tiny muted"> · {CATEGORY_INFO[r.category].label}</span>}
                    </td>
                    <td className="mono tiny">{weekRange(r.weekFrom, r.weekTo)}</td>
                    {TRACK_STAGES.map((s) => {
                      return (
                        <td key={s.key}>
                          <StageCell row={r} stage={s.key} onOpen={() => setStage({ row: r, key: s.key })} />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {stage && <StageEditor row={stage.row} stage={stage.key} onClose={() => setStage(null)} mutate={mutate} />}
    </div>
  );
}

/** the five stages of an experience (הורדת התנסות, א.ת, ביצוע, כתיבת משוב, העברת משוב) on its card: the same marks as
 * its row in the takpatz's tracking - a tap opens the stage for its status, a date and a word */
function ExperienceStages({ row, onOpen }: { row: TakpatzTrackRow; onOpen: (key: StageKey) => void }) {
  return (
    <div className="tk-track-stages" role="group" aria-label="שלבי ההתנסות">
      {TRACK_STAGES.map((s) => (
        <div key={s.key} className="tk-track-stage">
          <span className="tiny muted">{s.label}</span>
          <StageCell row={row} stage={s.key} onOpen={() => onOpen(s.key)} />
        </div>
      ))}
    </div>
  );
}
