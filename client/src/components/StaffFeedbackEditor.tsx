// The company commander's feedback on a staff member at the middle or the end of the cycle (משוב מ"פ על
// מפק"צ, shared/staffFeedback.ts): the course's form, filled in on the screen - each sub-measure
// scored 0-5 with a word, at most five 5s and ten 4s - kept, and to Word or print.

import { useState } from 'react';
import { fmtDateIL } from '@shared/dates';
import { scoreAverage, SCORES, scoreTone, type StaffObservation } from '@shared/observation';
import {
  AXES_HEAD,
  AXES_HEADING,
  COURSE_LABEL,
  DATE_LABEL,
  DETAILS_HEADING,
  FEEDBACK_AXES,
  FEEDBACK_INSTRUCTIONS,
  FEEDBACK_INSTRUCTIONS_HEADING,
  FEEDBACK_ITEM_KEYS,
  FEEDBACK_PERIODS,
  FEEDBACK_RULES,
  FEEDBACK_SCALE,
  FEEDBACK_STAFF_FIELDS,
  FEEDBACK_TITLE,
  MONTHS_LABEL,
  PERIOD_LABELS,
  SCORE_LIMITS,
  TALK_FIELDS,
  TALK_HEADING,
  axisKeys,
  feedbackMeaning,
  overLimit,
  periodHeading,
  type FeedbackStaff,
  type StaffFeedbackForm,
} from '@shared/staffFeedback';
import { ask } from './Confirm';
import { WordButton } from './DocNav';
import { Icon } from './Icon';
import { useToast } from './Toasts';
import { DateInput, ErrorBox, FloatingActions, Seg } from './ui';
import { api } from '../lib/api';
import { emitLocalChange } from '../lib/realtime';
import { useSession } from '../lib/session';
import { GAP } from '../lib/format';

const avgText = (n: number | null) => (n === null ? '-' : n.toFixed(1));

export function StaffFeedbackEditor({ id: firstId, staffId, initial, onClose }: { id: number | null; staffId: number; initial: StaffFeedbackForm; onClose: () => void }) {
  const { settings } = useSession();
  const toast = useToast();
  const [form, setForm] = useState<StaffFeedbackForm>(initial);
  const [id, setId] = useState(firstId);
  const [saved, setSaved] = useState(JSON.stringify(initial));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = JSON.stringify(form) !== saved;
  const total = scoreAverage(form.scores, FEEDBACK_ITEM_KEYS);
  const used = (s: number) => Object.values(form.scores).filter((v) => v === s).length;

  const set = <K extends keyof StaffFeedbackForm>(k: K, v: StaffFeedbackForm[K]) => setForm((f) => ({ ...f, [k]: v }));
  const setStaff = (k: keyof FeedbackStaff, v: string) => setForm((f) => ({ ...f, staff: { ...f.staff, [k]: v } }));
  const setScore = (key: string, s: number) =>
    setForm((f) => {
      const scores = { ...f.scores };
      if (scores[key] === s) delete scores[key];
      else scores[key] = s;
      return { ...f, scores };
    });

  const save = async () => {
    const over = overLimit(form.scores);
    if (over) return setError(`ציון ${over.score} ניתן ל־${over.limit} קריטריונים לכל היותר (סומן ב־${over.count})`);
    setBusy(true);
    setError(null);
    try {
      const body = { kind: 'feedback', staffId, form };
      const o = id === null ? await api.post<StaffObservation>('/api/observations', body) : await api.put<StaffObservation>(`/api/observations/${id}`, body);
      setId(o.id);
      setSaved(JSON.stringify(form));
      emitLocalChange('users');
      toast({ title: 'המשוב נשמר', tone: 'green' });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'השמירה לא הצליחה');
    } finally {
      setBusy(false);
    }
  };
  const close = async () => {
    if (dirty && !(await ask({ title: 'לצאת בלי לשמור?', body: 'השינויים במשוב לא נשמרו.', confirm: 'יציאה בלי שמירה', danger: true }))) return;
    onClose();
  };
  const title = `${FEEDBACK_TITLE} - ${periodHeading(form.period)} - ${form.staff.name || 'איש צוות'}${form.date ? ` - ${fmtDateIL(form.date)}` : ''}`;

  return (
    <div className="col gap-12">
      <div className="doc-toolbar no-print row wrap gap-8">
        <button className="btn" onClick={() => void close()}>
          <Icon name="chevronRight" /> חזרה לרשימה
        </button>
        <Seg value={form.period} onChange={(p) => set('period', p)} options={FEEDBACK_PERIODS.map((p) => ({ value: p, label: PERIOD_LABELS[p] }))} />
        <span className="grow" />
        <span className="small muted">
          ממוצע: <b className={`obs-avg ${scoreTone(total)}`}>{avgText(total)}</b>{GAP}5: {used(5)}/{SCORE_LIMITS[5]}{GAP}4: {used(4)}/{SCORE_LIMITS[4]}
        </span>
        <WordButton title={title} target=".fb-doc" />
        <button className="btn" onClick={() => window.print()}>
          <Icon name="print" /> הדפסה / PDF
        </button>
      </div>

      <article className="doc obs-doc fb-doc" aria-label={title}>
        <header className="doc-head">
          <div className="doc-kicker">{settings.courseName}</div>
          <h1>{FEEDBACK_TITLE}</h1>
        </header>

        <section>
          <h2>{FEEDBACK_INSTRUCTIONS_HEADING}</h2>
          <p>{FEEDBACK_INSTRUCTIONS}</p>
          <table className="doc-table obs-scale">
            <thead>
              <tr>
                <th>ציון</th>
                <th>תיאור</th>
              </tr>
            </thead>
            <tbody>
              {FEEDBACK_SCALE.map((s) => (
                <tr key={s.score}>
                  <td className="obs-num">{s.score}</td>
                  <td>{s.meaning}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {FEEDBACK_RULES.map((r) => (
            <p key={r} className="fb-rule">
              {r}
            </p>
          ))}
        </section>

        <section>
          <h2 className="fb-form-heading">{periodHeading(form.period)}</h2>
          <h2>{DETAILS_HEADING}</h2>
          <table className="doc-table obs-table">
            <thead>
              <tr>
                {FEEDBACK_STAFF_FIELDS.map((f) => (
                  <th key={f.key}>{f.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                {FEEDBACK_STAFF_FIELDS.map((f) => (
                  <td key={f.key}>
                    <input className="input obs-input" aria-label={f.label} value={form.staff[f.key]} maxLength={f.key === 'number' ? 20 : 120} onChange={(e) => setStaff(f.key, e.target.value)} />
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
          <div className="fb-line">
            <label>
              <span>{COURSE_LABEL}</span>
              <input className="input obs-input" value={form.course} maxLength={120} onChange={(e) => set('course', e.target.value)} />
            </label>
            <label>
              <span>{MONTHS_LABEL}</span>
              <input className="input obs-input fb-months" inputMode="numeric" value={form.months} maxLength={20} onChange={(e) => set('months', e.target.value)} />
            </label>
          </div>
        </section>

        <section>
          <h2>{AXES_HEADING}</h2>
          <table className="doc-table obs-items fb-axes">
            <thead>
              <tr>
                <th className="fb-axis-col">{AXES_HEAD[0]}</th>
                <th>{AXES_HEAD[1]}</th>
                <th className="obs-score-col">{AXES_HEAD[2]}</th>
                <th>{AXES_HEAD[3]}</th>
              </tr>
            </thead>
            {FEEDBACK_AXES.map((a) => {
              const keys = axisKeys(a);
              const avg = scoreAverage(form.scores, keys);
              return (
                <tbody key={a.key} className="fb-axis">
                  {a.items.map((item, i) => {
                    const key = keys[i];
                    const cur = form.scores[key];
                    return (
                      <tr key={key}>
                        {i === 0 && (
                          <th rowSpan={a.items.length} className="fb-axis-col" scope="rowgroup">
                            {a.title}
                            {avg !== null && a.items.length > 1 && <span className={`obs-part-avg no-print obs-avg ${scoreTone(avg)}`}> ממוצע {avgText(avg)}</span>}
                          </th>
                        )}
                        <td>{item}</td>
                        <td className="obs-score-col">
                          <div className="obs-scores no-print" role="radiogroup" aria-label={`הערכה מספרית - ${item}`}>
                            {SCORES.map((s) => {
                              const full = cur !== s && SCORE_LIMITS[s] !== undefined && used(s) >= SCORE_LIMITS[s];
                              return (
                                <button
                                  key={s}
                                  type="button"
                                  role="radio"
                                  aria-checked={cur === s}
                                  disabled={full}
                                  title={full ? `ציון ${s} ניתן ל־${SCORE_LIMITS[s]} קריטריונים לכל היותר` : feedbackMeaning(s)}
                                  className={`obs-score s${s}${cur === s ? ' on' : ''}`}
                                  onClick={() => setScore(key, s)}
                                >
                                  {s}
                                </button>
                              );
                            })}
                          </div>
                          <span className={`obs-chosen ${scoreTone(cur)}${cur === undefined ? ' is-empty' : ''}`}>{cur === undefined ? '' : `${cur}${GAP}${feedbackMeaning(cur)}`}</span>
                        </td>
                        <td>
                          <textarea
                            className="input obs-text"
                            rows={2}
                            aria-label={`התייחסות מילולית - ${item}`}
                            value={form.notes[key] ?? ''}
                            maxLength={1500}
                            onChange={(e) => set('notes', { ...form.notes, [key]: e.target.value })}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              );
            })}
          </table>
        </section>

        <section>
          <h2>{TALK_HEADING}</h2>
          {TALK_FIELDS.map((f) => (
            <div key={f.key}>
              <h3>{f.label}</h3>
              <textarea className="input obs-text" rows={4} aria-label={f.label} value={form[f.key]} maxLength={5000} onChange={(e) => set(f.key, e.target.value)} />
            </div>
          ))}
          <div className="fb-line">
            <label>
              <span>{DATE_LABEL}</span>
              <DateInput value={form.date} onChange={(v) => set('date', v)} aria-label={DATE_LABEL} />
            </label>
          </div>
        </section>
      </article>
      {/* the save floats at the foot of the screen all the way down the feedback - not only at its top */}
      <FloatingActions className="doc-float">
        <ErrorBox error={error} />
        <button className="btn btn-primary" disabled={busy || (!dirty && id !== null)} onClick={() => void save()}>
          <Icon name="check" /> {busy ? 'שומר...' : dirty || id === null ? 'שמירה' : 'נשמר'}
        </button>
      </FloatingActions>
    </div>
  );
}
