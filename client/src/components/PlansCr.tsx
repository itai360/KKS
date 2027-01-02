// The CR of a week's plans, the step before "בוצע אישור תוכניות עם המ"פ" (server/src/plansReviewed.ts): a מפק"צ with
// experience, chosen for the week, goes over the plans of the one running it - writes what to fix, sends it to them,
// and marks the CR done. On the week's page and above its plan document; whoever is not part of it sees where it stands.

import { useEffect, useId, useState } from 'react';
import type { Week } from '@shared/types';
import { ask } from './Confirm';
import { Icon } from './Icon';
import { useToast } from './Toasts';
import { Select } from './ui';
import { api } from '../lib/api';
import { GAP, fmtDate } from '../lib/format';
import { emitLocalChange } from '../lib/realtime';
import { useSession } from '../lib/session';

export const PLANS_CR_LABEL = 'CR של מפק"צ עם ניסיון';

/** in a list of weeks, until the plans are approved: who the CR waits for, or that it was done */
export function PlansCrBadge({ week: w }: { week: Week }) {
  const cr = w.plansCr;
  if (!cr || w.plansReviewed || w.status === 'closed') return null;
  if (cr.at)
    return (
      <span className="badge t-green" title={`${PLANS_CR_LABEL} - ${fmtDate(cr.at)}${cr.reviewerName ? ` · ${cr.reviewerName}` : ''}`}>
        <Icon name="check" size={12} /> בוצע CR
      </span>
    );
  return cr.reviewerName ? <span className="badge t-orange">ממתין ל-CR של {cr.reviewerName}</span> : null;
}

/** approving before the CR was done: asked first. Whether to go on */
export function goOnWithoutCr(w: Week): Promise<boolean> {
  if (w.plansCr?.at || w.plansReviewed || w.status === 'closed') return Promise.resolve(true);
  return ask({
    title: 'לאשר לפני שבוצע CR?',
    body: w.plansCr?.reviewerName ? `ה-CR של ${w.plansCr.reviewerName} על תוכניות השבוע עוד לא סומן כבוצע.` : 'עוד לא נבחר מפק"צ עם ניסיון שיעשה CR לתוכניות השבוע.',
    confirm: 'אישור בלי CR',
  });
}

export function PlansCrRow({ week: w }: { week: Week }) {
  const { isCommander, can, user, staff, readOnly } = useSession();
  const toast = useToast();
  const notesId = useId();
  const cr = w.plansCr;
  const saved = cr?.notes ?? '';
  const [notes, setNotes] = useState(saved);
  const [busy, setBusy] = useState(false);
  // what was saved elsewhere comes in, unless something is being typed here
  const [was, setWas] = useState(saved);
  useEffect(() => {
    if (saved === was) return;
    setNotes((n) => (n.trim() === was ? saved : n));
    setWas(saved);
  }, [saved, was]);

  const done = !!cr?.at;
  const reviewerId = cr?.reviewerId ?? null;
  const mayChoose = !readOnly && !done && (isCommander || can('plans') || w.leadId === user.id);
  const mayReview = !readOnly && !!reviewerId && (isCommander || reviewerId === user.id);
  const people = staff.filter((u) => u.id !== w.leadId && (u.active || u.id === reviewerId));

  const put = async (body: { reviewerId?: number | null; notes?: string; send?: true; done?: boolean }, ok?: string) => {
    try {
      await api.put(`/api/weeks/${w.id}/plans-cr`, body);
      emitLocalChange('weeks', 'plans');
      if (ok) toast({ title: ok, tone: 'green' });
    } catch (e) {
      toast({ title: (e as Error).message, tone: 'red' });
    }
  };
  const press = async (body: Parameters<typeof put>[0], ok: string) => {
    setBusy(true);
    await put(body, ok);
    setBusy(false);
  };

  const of = w.leadName ? `התוכניות של ${w.leadName}` : 'תוכניות השבוע';
  const state = done
    ? `בוצע ${fmtDate(cr!.at!)}${cr!.reviewerName ? `${GAP}${cr!.reviewerName}` : ''}`
    : cr?.reviewerName
      ? `${cr.reviewerName}${GAP}CR על ${of}${GAP}טרם בוצע`
      : `עוד לא נבחר מי עובר על ${of}`;
  return (
    <section className={`card plans-reviewed plans-cr no-print${done ? ' is-done' : ''}`} aria-label={PLANS_CR_LABEL} data-autosave>
      <div className="plans-cr-head">
        <span className="plans-reviewed-text">
          <b>{PLANS_CR_LABEL}</b>
          <small>{state}</small>
        </span>
        {mayChoose ? (
          <Select
            className="select plans-cr-who"
            aria-label={'מי עושה CR'}
            value={reviewerId ?? ''}
            disabled={busy}
            onChange={(e) => {
              const next = Number(e.target.value) || null;
              const name = staff.find((u) => u.id === next)?.displayName;
              void press({ reviewerId: next }, name ? `ה-CR אצל ${name}` : 'הבחירה הוסרה');
            }}
          >
            <option value="">בחירת מפק"צ...</option>
            {people.map((u) => (
              <option key={u.id} value={u.id}>
                {u.displayName}
              </option>
            ))}
          </Select>
        ) : (
          <span className={`badge${done ? ' t-green' : ''}`}>{done ? 'בוצע' : 'טרם'}</span>
        )}
      </div>
      {mayReview && !done && (
        <>
          <textarea
            id={notesId}
            className="textarea"
            rows={3}
            aria-label="הערות CR"
            placeholder="הערות CR - מה לתקן או להשלים לפני אישור התוכניות עם המ&quot;פ"
            maxLength={4000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            onBlur={() => notes.trim() !== saved && void put({ notes: notes.trim() })}
          />
          <div className="row wrap gap-8">
            <span className="tiny muted plans-cr-hint">ההערות נשמרות לבד וגלויות לכל הסגל.</span>
            {w.leadId !== null && w.leadId !== user.id && (
              <button type="button" className="btn btn-sm" disabled={busy || !notes.trim()} onClick={() => void press({ notes: notes.trim(), send: true }, `ההערות נשלחו ל${w.leadName}`)}>
                <Icon name="message" size={14} /> שליחת ההערות לתיקון
              </button>
            )}
            <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => void press({ notes: notes.trim(), done: true }, 'בוצע CR - אפשר לעבור לאישור עם המ"פ')}>
              <Icon name="check" size={14} /> בוצע CR
            </button>
          </div>
        </>
      )}
      {!(mayReview && !done) && saved && <p className="small prewrap plans-cr-notes">{saved}</p>}
      {mayReview && done && !w.plansReviewed && (
        <div className="row">
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void press({ done: false }, 'הסימון הוסר')}>
            ביטול הסימון
          </button>
        </div>
      )}
    </section>
  );
}
