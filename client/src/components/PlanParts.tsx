// What the plan documents share (pages/PlansPage.tsx - a week's plan; pages/ThreeWeekPage.tsx - four
// weeks at once): where a document is on its way, the kinds of activity, how ready an activity is,
// rewriting a part, and recording the approval of the commander above.

import { useId, useState } from 'react';
import { shortDate, weekdayName } from '@shared/dates';
import type { PlanEvent, PlanEventKind, PlanLessonMark, PlanRisk, PlanSignoff, PlanStatus } from '@shared/types';
import { api } from '../lib/api';
import { todayKey } from '../lib/format';
import { Icon } from './Icon';
import { DateInput, ErrorBox, Field, Modal } from './ui';
import { Select } from './pickers';

export const PLAN_STATUS: Record<PlanStatus, { label: string; tone: string }> = {
  draft: { label: 'טיוטה', tone: 't-gray' },
  ready: { label: 'מוכן להצגה', tone: 't-blue' },
  approved: { label: 'אושר', tone: 't-green' },
};

export const KIND_LABELS: Record<PlanEventKind, string> = {
  exam: 'מבחן',
  ceremony: 'טקס',
  field: 'שטח',
  range: 'מטווח',
  navigation: 'ניווט',
  visit: 'חשיפה',
  evaluation: 'הערכה',
  learning: 'לימוד',
  values: 'ערכים',
  physical: 'כושר',
  staff: 'סגל',
  leave: 'חופשה',
  other: 'פעילות',
};

const APPROVER_KEY = 'kks.planApprover';

export const dateRange = (a: string, b: string) => (a === b ? shortDate(a) : `${shortDate(a)}-${shortDate(b)}`);
export const whenOf = (e: PlanEvent) => (e.endDate !== e.date ? dateRange(e.date, e.endDate) : `${weekdayName(e.date)} ${shortDate(e.date)}`);

export function EditButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="btn btn-ghost btn-sm no-print" onClick={onClick} aria-label={`עריכת ${label}`}>
      <Icon name="edit" size={14} /> עריכה
    </button>
  );
}

export function Wording({ edited }: { edited: boolean }) {
  return <span className={`badge no-print ${edited ? 't-blue' : ''}`}>{edited ? 'הנוסח שלך' : 'נוסח אוטומטי'}</span>;
}

/** one part of a document, rewritten as lines (or the bottom line, as one text) */
export function EditDialog({
  title,
  initial,
  edited,
  single,
  hint,
  onSave,
  onClose,
}: {
  title: string;
  initial: string;
  edited: boolean;
  single?: boolean;
  hint?: string;
  onSave: (value: string | null) => Promise<void>;
  onClose: () => void;
}) {
  const [text, setText] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (value: string | null) => {
    setBusy(true);
    setError(null);
    try {
      await onSave(value);
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`עריכה - ${title}`}
      onClose={onClose}
      footer={
        <>
          {edited && (
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void save(null)}>
              חזרה לנוסח האוטומטי
            </button>
          )}
          <span className="grow" />
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            ביטול
          </button>
          <button type="button" className="btn btn-primary" disabled={busy || !text.trim()} onClick={() => void save(text)}>
            שמירה
          </button>
        </>
      }
    >
      <Field label={title} hint={hint ?? (single ? 'כמה משפטים שמסכמים את השבוע למי שיש לו שתי דקות.' : 'שורה לכל סעיף. הנוסח האוטומטי מתעדכן עם הלו"ז; נוסח שלך נשאר כפי שכתבת.')}>
        <textarea className="textarea" rows={single ? 5 : 10} value={text} onChange={(e) => setText(e.target.value)} data-autofocus />
      </Field>
      <ErrorBox error={error} />
    </Modal>
  );
}

/** the commander above approved: who, when, what they said. `scope` is what the key activities kept are of */
export function ApproveDialog<T>({
  name,
  approval,
  signoff,
  url,
  scope,
  onDone,
  onClose,
}: {
  name: string;
  approval: { by: string; on: string; notes: string } | null;
  /** written on the document's lines before: what the approval starts from */
  signoff?: PlanSignoff | null;
  url: string;
  scope: string;
  onDone: (d: T) => void;
  onClose: () => void;
}) {
  const remembered = (() => {
    try {
      return localStorage.getItem(APPROVER_KEY) ?? '';
    } catch {
      return '';
    }
  })();
  const [by, setBy] = useState(approval?.by ?? (signoff?.by || remembered));
  const [on, setOn] = useState(approval?.on ?? (signoff?.on && signoff.on <= todayKey() ? signoff.on : todayKey()));
  const [notes, setNotes] = useState(approval?.notes ?? signoff?.notes ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const formId = useId();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const d = await api.post<T>(url, { by, on, notes });
      try {
        localStorage.setItem(APPROVER_KEY, by.trim());
      } catch {
        /* this time only */
      }
      onDone(d);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`רישום אישור - ${name}`}
      onClose={onClose}
      // the button in the dialog's pinned footer, in sight above the notes however long they get
      footer={
        <button type="submit" form={formId} className="btn btn-primary" disabled={busy || by.trim().length < 2 || !on}>
          {busy ? 'שומר...' : 'רישום האישור'}
        </button>
      }
    >
      <form id={formId} className="col gap-12" onSubmit={(e) => void submit(e)}>
        <Field label="מי אישר" required>
          <input className="input" value={by} onChange={(e) => setBy(e.target.value)} placeholder='דרגה, שם ותפקיד - לדוגמה: אל"ם ישראל ישראלי, מפקד הבה"ד' required data-autofocus />
        </Field>
        <Field label="תאריך האישור" required>
          <DateInput value={on} max={todayKey()} onChange={(v) => setOn(v)} required style={{ maxWidth: 200 }} />
        </Field>
        <Field label="הערות והנחיות המאשר" hint='מה ביקש לשנות, להדגיש או לעדכן אותו. יופיע במסמך המודפס.'>
          <textarea className="textarea" rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <div className="small muted">אירועי המפתח {scope} נשמרים כפי שהם עכשיו. אם ישתנו אחרי האישור, המסמך יראה מה השתנה.</div>
        <ErrorBox error={error} />
      </form>
    </Modal>
  );
}

/**
 * The end of a plan document: the approval as recorded - or, before it, the lines for the approver (rank, name and
 * role), the date and signature, and their notes. What is written on them (before presenting or printing) shows on
 * the lines; the signature itself stays for the pen.
 */
export function SignOff({
  approval,
  signoff,
  justApproved,
  canEdit,
  onSave,
}: {
  approval: { by: string; on: string; notes: string } | null;
  signoff: PlanSignoff | null;
  justApproved?: boolean;
  canEdit: boolean;
  onSave: (v: PlanSignoff | null) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  if (approval)
    return (
      <div className={`plan-approval${justApproved ? ' just-approved' : ''}`}>
        <div>
          <Icon name="check" size={16} /> <b>אושר</b> ע"י {approval.by}, ב-<span className="mono">{shortDate(approval.on)}</span>
        </div>
        {approval.notes && (
          <div className="mt-8">
            <b>הערות והנחיות המאשר:</b> <span style={{ whiteSpace: 'pre-wrap' }}>{approval.notes}</span>
          </div>
        )}
      </div>
    );
  const s = signoff;
  return (
    <div className="doc-sign-wrap">
      {canEdit && (
        <div className="doc-sign-edit no-print">
          <EditButton label="אזור האישור" onClick={() => setEditing(true)} />
        </div>
      )}
      <div className="doc-sign">
        <div>
          <span>מאשר (דרגה, שם ותפקיד)</span>
          <span className="line">{s?.by}</span>
        </div>
        <div>
          <span>תאריך וחתימה</span>
          <span className="line mono">{s?.on ? shortDate(s.on) : ''}</span>
        </div>
        <div className="span-2">
          <span>הערות והנחיות המאשר</span>
          {/* a line for each of the notes' lines - and two, as on paper, for none */}
          {(s?.notes ? s.notes.split('\n') : ['', '']).map((l, i) => (
            <span key={i} className="line">
              {l}
            </span>
          ))}
        </div>
      </div>
      {editing && <SignOffDialog signoff={signoff} onSave={onSave} onClose={() => setEditing(false)} />}
    </div>
  );
}

function SignOffDialog({ signoff, onSave, onClose }: { signoff: PlanSignoff | null; onSave: (v: PlanSignoff | null) => Promise<void>; onClose: () => void }) {
  const [by, setBy] = useState(signoff?.by ?? '');
  const [on, setOn] = useState(signoff?.on ?? '');
  const [notes, setNotes] = useState(signoff?.notes ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const formId = useId();
  const save = async (v: PlanSignoff | null) => {
    setBusy(true);
    setError(null);
    try {
      await onSave(v);
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title="אזור האישור"
      onClose={onClose}
      footer={
        <>
          {signoff && (
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void save(null)}>
              ניקוי
            </button>
          )}
          <span className="grow" />
          <button type="submit" form={formId} className="btn btn-primary" disabled={busy}>
            {busy ? 'שומר...' : 'שמירה'}
          </button>
        </>
      }
    >
      <form
        id={formId}
        className="col gap-12"
        onSubmit={(e) => {
          e.preventDefault();
          void save({ by: by.trim(), on, notes: notes.trim() });
        }}
      >
        <Field label="מאשר (דרגה, שם ותפקיד)">
          <input className="input" value={by} onChange={(e) => setBy(e.target.value)} maxLength={120} placeholder='לדוגמה: אל"ם ישראל ישראלי, מפקד הבה"ד' data-autofocus />
        </Field>
        <Field label="תאריך" hint="החתימה עצמה נשארת לחתימה בעט, על המסמך המודפס.">
          <DateInput value={on} onChange={(v) => setOn(v)} style={{ maxWidth: 200 }} />
        </Field>
        <Field label="הערות והנחיות המאשר">
          <textarea className="textarea" rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={3000} />
        </Field>
        <div className="small muted">יופיע על השורות במסמך ובהדפסה. רישום האישור עצמו (סימון המסמך כמאושר) נשאר אצל מפקד הקורס, ויתחיל מהפרטים האלה.</div>
        <ErrorBox error={error} />
      </form>
    </Modal>
  );
}

// ---------------- the risks and their answers (section 7) ----------------

const LEVEL_LABELS: Record<PlanRisk['level'], string> = { high: 'גבוה', medium: 'בינוני' };

/** the risks' table: each point, how high, and its answer - the automatic draft's, or the writer's */
export function RisksTable({ risks, weekOf, empty }: { risks: (PlanRisk & { weekNumber?: number | null })[]; weekOf?: boolean; empty: string }) {
  if (!risks.length) return <p className="muted">{empty}</p>;
  return (
    <table className="doc-table plan-risks">
      <thead>
        <tr>
          <th>נקודה</th>
          <th style={{ width: '42%' }}>מענה</th>
        </tr>
      </thead>
      <tbody>
        {risks.map((r, i) => (
          <tr key={i} className={r.level}>
            <td>
              <span className={`plan-level ${r.level}`}>{LEVEL_LABELS[r.level]}</span>
              {weekOf && r.weekNumber !== null && r.weekNumber !== undefined && <span className="tw-risk-week">שבוע {r.weekNumber}</span>} {r.text}
            </td>
            <td style={{ whiteSpace: 'pre-wrap' }}>{r.answer || <span className="muted">-</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** the risks written in: a row for each - the point, how high, the answer; back to the automatic draft too */
export function RisksDialog({ risks, edited, onSave, onClose }: { risks: PlanRisk[]; edited: boolean; onSave: (v: PlanRisk[] | null) => Promise<void>; onClose: () => void }) {
  const [rows, setRows] = useState<PlanRisk[]>(() => (risks.length ? risks.map((r) => ({ level: r.level, text: r.text, answer: r.answer })) : [{ level: 'medium', text: '', answer: '' }]));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (i: number, patch: Partial<PlanRisk>) => setRows((list) => list.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const save = async (v: PlanRisk[] | null) => {
    setBusy(true);
    setError(null);
    try {
      await onSave(v);
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const filled = rows.filter((r) => r.text.trim()).map((r) => ({ level: r.level, text: r.text.trim(), answer: r.answer.trim() }));
  return (
    <Modal
      title="סיכונים ומענה"
      wide
      onClose={onClose}
      footer={
        <>
          {edited && (
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void save(null)}>
              חזרה לנוסח האוטומטי
            </button>
          )}
          <span className="grow" />
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save(filled)}>
            {busy ? 'שומר...' : 'שמירה'}
          </button>
        </>
      }
    >
      <div className="col gap-12">
        <p className="small muted">לכל נקודה: מה הסיכון, עד כמה, ומה המענה. הנקודות שהמערכת זיהתה כבר כאן - עורכים, מוחקים ומוסיפים.</p>
        {rows.map((r, i) => (
          <div key={i} className="risk-edit">
            <div className="row gap-8 wrap">
              <select className="select" value={r.level} onChange={(e) => set(i, { level: e.target.value as PlanRisk['level'] })} aria-label={`רמת הסיכון ${i + 1}`} style={{ width: 110 }}>
                <option value="high">גבוה</option>
                <option value="medium">בינוני</option>
              </select>
              <input className="input grow" value={r.text} onChange={(e) => set(i, { text: e.target.value })} placeholder="הנקודה - מה הסיכון" maxLength={300} aria-label={`הנקודה ${i + 1}`} data-autofocus={i === 0 || undefined} />
              <button type="button" className="icon-btn" aria-label={`מחיקת נקודה ${i + 1}`} onClick={() => setRows((list) => list.filter((_, k) => k !== i))}>
                <Icon name="trash" size={15} />
              </button>
            </div>
            <textarea className="textarea" rows={2} value={r.answer} onChange={(e) => set(i, { answer: e.target.value })} placeholder="המענה" maxLength={500} aria-label={`המענה לנקודה ${i + 1}`} />
          </div>
        ))}
        <div>
          <button type="button" className="btn btn-sm" disabled={rows.length >= 20} onClick={() => setRows((list) => [...list, { level: 'medium', text: '', answer: '' }])}>
            <Icon name="plus" size={14} /> נקודה
          </button>
        </div>
        <ErrorBox error={error} />
      </div>
    </Modal>
  );
}

// ---------------- what was done with a lesson (section 9) ----------------

export const MARK_LABELS: Record<PlanLessonMark['status'], string> = { done: 'בוצע', not_done: 'לא בוצע', other: 'אחר' };
const MARK_TONES: Record<PlanLessonMark['status'], string> = { done: 't-green', not_done: 't-red', other: 't-yellow' };

/** a lesson: done, not done, or otherwise, with the words - tapped where it stands; on paper, said */
export function LessonMarkControl({ mark, canEdit, label, onSave }: { mark: PlanLessonMark | null; canEdit: boolean; label: string; onSave: (v: PlanLessonMark | null) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const run = async (v: PlanLessonMark | null) => {
    setBusy(true);
    try {
      await onSave(v);
    } finally {
      setBusy(false);
    }
  };
  const said = mark ? (
    <span className="lesson-mark-said">
      <span className={`badge ${MARK_TONES[mark.status]}`}>{MARK_LABELS[mark.status]}</span>
      {mark.note && <span className="small"> {mark.note}</span>}
    </span>
  ) : null;
  if (!canEdit) return said;
  return (
    <>
      <span className="lesson-mark no-print" role="radiogroup" aria-label={`מה נעשה עם הלקח: ${label}`}>
        {(Object.keys(MARK_LABELS) as PlanLessonMark['status'][]).map((st) => (
          <button
            key={st}
            type="button"
            role="radio"
            aria-checked={mark?.status === st}
            className={`chip chip-sm${mark?.status === st ? ` on ${MARK_TONES[st]}` : ''}`}
            disabled={busy}
            onClick={() => void run(mark?.status === st ? null : { status: st, note: mark?.note ?? '' })}
          >
            {MARK_LABELS[st]}
          </button>
        ))}
        {mark && (
          <input
            key={`${mark.status}:${mark.note}`}
            className="input input-sm lesson-mark-note"
            defaultValue={mark.note}
            placeholder={mark.status === 'other' ? 'אחר: מה?' : 'פירוט'}
            aria-label={`פירוט: ${label}`}
            maxLength={500}
            onBlur={(e) => e.target.value.trim() !== mark.note && void run({ status: mark.status, note: e.target.value.trim() })}
          />
        )}
      </span>
      <span className="print-only">{said}</span>
    </>
  );
}

const STEPS: PlanStatus[] = ['draft', 'ready', 'approved'];

/** where the document is on its way: draft, ready to present, approved - the steps behind it ticked */
export function StatusSteps({ status }: { status: PlanStatus }) {
  const at = STEPS.indexOf(status);
  return (
    <ol className="plan-steps" aria-label={`מצב המסמך: ${PLAN_STATUS[status].label}`}>
      {STEPS.map((st, i) => (
        <li key={st} className={i < at ? 'is-past' : i === at ? 'is-now' : ''} aria-current={i === at ? 'step' : undefined}>
          <span className="plan-step-dot" aria-hidden="true">
            {i < at || (i === at && st === 'approved') ? <Icon name="check" size={12} /> : i + 1}
          </span>
          <span className="plan-step-label">{PLAN_STATUS[st].label}</span>
        </li>
      ))}
    </ol>
  );
}

/** how far an activity's preparation tasks are */
export function Prep({ e }: { e: PlanEvent }) {
  if (!e.prep) return <span className="muted small">מהיומן</span>;
  if (!e.prep.total) return <span className="muted small">אין משימות הכנה</span>;
  const pct = Math.round((e.prep.done / e.prep.total) * 100);
  return (
    <span className="plan-prep" title={`${e.prep.done} מתוך ${e.prep.total} משימות הכנה`}>
      <span className="bar" aria-hidden="true">
        <span style={{ width: `${pct}%` }} className={pct === 100 ? 'ok' : pct < 50 ? 'low' : ''} />
      </span>
      <span className="mono small">
        {e.prep.done}/{e.prep.total}
      </span>
    </span>
  );
}

// ---------------- emphases, area by area ----------------
// An emphasis is written "תחום: דגש" - the area from the course's list of areas (as a task's "תחום"), or none.

/** the areas an emphasis is written in: the course's own, and those the automatic wording uses (server: plans.ts) */
export const planAreas = (domains: string[]) => [...domains, ...['בטיחות', 'לוגיסטיקה', 'הדרכה', 'לו"ז', 'צוערים', 'משמעת'].filter((a) => !domains.includes(a))];

/** "לוגיסטיקה: ביגוד חם" -> its area and its words; one whose first words are not an area is general */
export function splitArea(item: string, areas: string[]): { area: string; text: string } {
  const at = item.indexOf(':');
  if (at > 0 && at <= 30) {
    const area = item.slice(0, at).trim();
    if (areas.includes(area)) return { area, text: item.slice(at + 1).trim() };
  }
  return { area: '', text: item };
}

const joinArea = (area: string, text: string) => (area ? `${area}: ${text.trim()}` : text.trim());

/** the emphases in a table, area by area - in the order of the course's areas, the general ones last */
export function EmphasesTable({ items, areas }: { items: string[]; areas: string[] }) {
  const order = (a: string) => (a ? (areas.indexOf(a) + 1 || areas.length + 1) : areas.length + 2);
  const rows = items.map((i) => splitArea(i, areas)).map((r, i) => ({ ...r, i })).sort((a, b) => order(a.area) - order(b.area) || a.i - b.i);
  return (
    <table className="doc-table plan-emphases">
      <thead>
        <tr>
          <th style={{ width: '24%' }}>תחום</th>
          <th>דגש</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, n) => {
          const first = n === 0 || rows[n - 1].area !== r.area;
          const span = first ? rows.slice(n).findIndex((x) => x.area !== r.area) : 0;
          return (
            <tr key={r.i}>
              {first && (
                <th scope="row" rowSpan={span < 0 ? rows.length - n : span} className="plan-area">
                  {r.area || 'כללי'}
                </th>
              )}
              <td>{r.text}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** the emphases rewritten line by line, each with its area from the course's list */
export function EmphasesDialog({
  items,
  edited,
  areas,
  onSave,
  onClose,
}: {
  items: string[];
  edited: boolean;
  areas: string[];
  onSave: (items: string[] | null) => Promise<void>;
  onClose: () => void;
}) {
  const [rows, setRows] = useState(() => (items.length ? items : ['']).map((i) => splitArea(i, areas)));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (n: number, patch: Partial<{ area: string; text: string }>) => setRows((all) => all.map((r, i) => (i === n ? { ...r, ...patch } : r)));
  const filled = rows.filter((r) => r.text.trim());
  const save = async (value: string[] | null) => {
    setBusy(true);
    setError(null);
    try {
      await onSave(value);
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title="עריכה - דגשים"
      onClose={onClose}
      footer={
        <>
          {edited && (
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void save(null)}>
              חזרה לנוסח האוטומטי
            </button>
          )}
          <span className="grow" />
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            ביטול
          </button>
          <button type="button" className="btn btn-primary" disabled={busy || !filled.length} onClick={() => void save(filled.map((r) => joinArea(r.area, r.text)))}>
            שמירה
          </button>
        </>
      }
    >
      <p className="small muted">דגש לכל תחום - לוגיסטי, הדרכתי, בטיחות... מהרשימה של התחומים בקורס, כמו בפתיחת משימה. הנוסח שלך נשאר כפי שכתבת.</p>
      <div className="col gap-8 mt-12 emphasis-rows">
        {rows.map((r, n) => (
          <div key={n} className="emphasis-row">
            <Select className="select" value={r.area} onChange={(e) => set(n, { area: e.target.value })} aria-label={`התחום של דגש ${n + 1}`}>
              <option value="">כללי</option>
              {(r.area && !areas.includes(r.area) ? [r.area, ...areas] : areas).map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </Select>
            <input className="input" value={r.text} onChange={(e) => set(n, { text: e.target.value })} placeholder="הדגש" aria-label={`דגש ${n + 1}`} maxLength={400} data-autofocus={n === 0 || undefined} />
            <button type="button" className="icon-btn" onClick={() => setRows((all) => (all.length > 1 ? all.filter((_, i) => i !== n) : [{ area: '', text: '' }]))} aria-label={`מחיקת דגש ${n + 1}`} title="מחיקה">
              <Icon name="trash" size={15} />
            </button>
          </div>
        ))}
        <div>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRows((all) => [...all, { area: '', text: '' }])}>
            <Icon name="plus" /> דגש
          </button>
        </div>
      </div>
      <ErrorBox error={error} />
    </Modal>
  );
}

/**
 * The requests from the commander above, edited in the document itself: each one changed or taken away in
 * place, and a new one added under them. Saved as the list in the writer's words (a list emptied - back to the
 * automatic draft).
 */
export function RequestList({ items, edited, canEdit, empty, onSave }: { items: string[]; edited: boolean; canEdit: boolean; empty: string; onSave: (items: string[] | null) => Promise<void> }) {
  // which one is being written: its place, or 'new' for one added at the end
  const [at, setAt] = useState<number | 'new' | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const put = async (next: string[] | null) => {
    setBusy(true);
    setError(null);
    try {
      await onSave(next && next.length ? next : null);
      setAt(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const open = (i: number | 'new') => {
    setAt(i);
    setText(i === 'new' ? '' : items[i]);
    setError(null);
  };
  const commit = () => {
    const t = text.trim();
    if (at === null) return;
    if (at === 'new') return t ? void put([...items, t]) : setAt(null);
    if (t === items[at]) return setAt(null);
    void put(t ? items.map((x, i) => (i === at ? t : x)) : items.filter((_, i) => i !== at));
  };
  const remove = (i: number) => void put(items.filter((_, j) => j !== i));
  const editor = (
    <span className="plan-req-edit no-print">
      <input
        className="input"
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={300}
        placeholder="הבקשה מהמפקד הממונה"
        aria-label="הבקשה"
        autoFocus
        disabled={busy}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          } else if (e.key === 'Escape') {
            e.stopPropagation();
            setAt(null);
          }
        }}
      />
      <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={commit}>
        שמירה
      </button>
      <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setAt(null)}>
        ביטול
      </button>
    </span>
  );
  return (
    <>
      {items.length || at === 'new' ? (
        <ol className="doc-list plan-reqs">
          {items.map((r, i) => (
            <li key={`${i}-${r}`} className={canEdit ? 'is-editable' : undefined}>
              {at === i ? (
                editor
              ) : (
                <span className="plan-req">
                  <span className="grow">{r}</span>
                  {canEdit && (
                    <span className="plan-req-actions no-print">
                      <button type="button" className="icon-btn" onClick={() => open(i)} aria-label={`עריכת הבקשה: ${r}`} title="עריכה" disabled={busy}>
                        <Icon name="edit" size={14} />
                      </button>
                      <button type="button" className="icon-btn" onClick={() => remove(i)} aria-label={`מחיקת הבקשה: ${r}`} title="מחיקה" disabled={busy}>
                        <Icon name="trash" size={14} />
                      </button>
                    </span>
                  )}
                </span>
              )}
            </li>
          ))}
          {at === 'new' && <li>{editor}</li>}
        </ol>
      ) : (
        <p className="muted">{empty}</p>
      )}
      {canEdit && at !== 'new' && (
        <div className="plan-req-foot no-print">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => open('new')} disabled={busy} aria-label="הוספת בקשה">
            <Icon name="plus" size={14} /> בקשה
          </button>
          {edited && (
            <button type="button" className="link-btn tiny" onClick={() => void put(null)} disabled={busy}>
              חזרה לנוסח האוטומטי
            </button>
          )}
        </div>
      )}
      <ErrorBox error={error} />
    </>
  );
}

/** the good time to visit, worked out from the schedule, in words */
export function visitText(v: PlanEvent): string {
  const same = v.endDate === v.date;
  return [
    `${v.title}, ${same ? 'יום ' : ''}${whenOf(v)}`,
    v.startTime && same ? `${v.startTime}${v.endTime ? `-${v.endTime}` : ''}` : '',
    v.location ?? '',
  ]
    .filter(Boolean)
    .join(', ');
}

/**
 * "הזמן הטוב לבקר בקורס": worked out from the schedule (the moment that shows the course best), or in the
 * writer's words - written in place, and back to the worked-out one at will.
 */
export function VisitLine({ visit, note, canEdit, onSave }: { visit: PlanEvent | null; note: string | null; canEdit: boolean; onSave: (v: string | null) => Promise<void> }) {
  const shown = note ?? (visit ? visitText(visit) : '');
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const put = async (v: string | null) => {
    setBusy(true);
    setError(null);
    try {
      await onSave(v);
      setEditing(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const commit = () => {
    const t = text.trim();
    if (t === shown) return setEditing(false);
    void put(t || null);
  };
  if (!shown && !editing) {
    return canEdit ? (
      <div className="plan-visit-add no-print">
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => {
            setText('');
            setEditing(true);
          }}
        >
          <Icon name="flag" size={14} /> הזמן הטוב לבקר בקורס
        </button>
      </div>
    ) : null;
  }
  return (
    <div className="plan-visit">
      <Icon name="flag" size={16} />
      {editing ? (
        <span className="plan-req-edit grow no-print">
          <b>הזמן הטוב לבקר בקורס:</b>
          <input
            className="input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={400}
            placeholder="לדוגמה: תרגיל ההתקפה, יום ה׳ 24.12, 08:00-12:00, שטח אש 30"
            aria-label="הזמן הטוב לבקר בקורס"
            autoFocus
            disabled={busy}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commit();
              } else if (e.key === 'Escape') {
                e.stopPropagation();
                setEditing(false);
              }
            }}
          />
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={commit}>
            שמירה
          </button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setEditing(false)}>
            ביטול
          </button>
        </span>
      ) : (
        <span className="grow">
          <b>הזמן הטוב לבקר בקורס:</b> {shown}
        </span>
      )}
      {canEdit && !editing && (
        <span className="plan-visit-actions no-print">
          {note !== null && (
            <button type="button" className="link-btn tiny" disabled={busy} onClick={() => void put(null)} title={visit ? `לפי הלו"ז: ${visitText(visit)}` : undefined}>
              חזרה לחישוב מהלו״ז
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            aria-label="עריכת הזמן הטוב לבקר בקורס"
            title="עריכה"
            onClick={() => {
              setText(shown);
              setEditing(true);
            }}
          >
            <Icon name="edit" size={14} />
          </button>
        </span>
      )}
      {error && <ErrorBox error={error} />}
    </div>
  );
}
