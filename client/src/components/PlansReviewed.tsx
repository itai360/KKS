// "בוצע אישור תוכניות עם המ"פ" on a week or a track (server/src/plansReviewed.ts): marked by the course's
// commander, whoever holds the plan approvals and the one in charge of it - and marked by itself when the
// commander approves its plan. Who did and when shows beside it; everyone else sees it as it is.

import { useEffect, useState } from 'react';
import type { PlansReviewed } from '@shared/types';
import { Icon } from './Icon';
import { useToast } from './Toasts';
import { api } from '../lib/api';
import { GAP, fmtDate } from '../lib/format';
import { emitLocalChange } from '../lib/realtime';
import { useSession } from '../lib/session';

export const PLANS_REVIEWED_LABEL = 'בוצע אישור תוכניות עם המ"פ';

const whenBy = (v: PlansReviewed) => `${fmtDate(v.at)}${v.byName ? `${GAP}${v.byName}` : ''}`;

/** in a list of weeks or tracks: a badge once it was done */
export function PlansReviewedBadge({ value }: { value: PlansReviewed | null }) {
  if (!value) return null;
  return (
    <span className="badge t-green" title={`${PLANS_REVIEWED_LABEL} - ${whenBy(value)}`}>
      <Icon name="check" size={12} /> תוכניות מול המ"פ
    </span>
  );
}

/** on a week's or a track's page: the row with its switch */
export function PlansReviewedRow({ of, id, leadId, value, before }: { of: 'weeks' | 'tracks'; id: number; leadId: number | null; value: PlansReviewed | null; /** asked before it is marked: whether to go on */ before?: () => Promise<boolean> }) {
  const { isCommander, can, user, readOnly } = useSession();
  const toast = useToast();
  // the switch moves at once; the page catches up when the save comes back
  const [pending, setPending] = useState<boolean | null>(null);
  const mayMark = !readOnly && (isCommander || can('plans') || (leadId !== null && leadId === user.id));
  const done = pending ?? !!value;
  const flip = async (next: boolean) => {
    if (next && before && !(await before())) return;
    setPending(next);
    try {
      await api.put(`/api/${of}/${id}/plans-reviewed`, { done: next });
      emitLocalChange('weeks', 'plans');
    } catch (e) {
      setPending(null);
      toast({ title: (e as Error).message, tone: 'red' });
    }
  };
  // saved and read back: the page's own value again
  useEffect(() => {
    if (pending !== null && !!value === pending) setPending(null);
  }, [pending, value]);
  const text = (
    <span className="plans-reviewed-text">
      <b>{PLANS_REVIEWED_LABEL}</b>
      <small>{pending !== null ? 'שומר...' : value ? `סומן ${whenBy(value)}` : 'טרם בוצע'}</small>
    </span>
  );
  if (!mayMark)
    return (
      <div className={`card plans-reviewed${done ? ' is-done' : ''}`}>
        {text}
        <span className={`badge${done ? ' t-green' : ''}`}>{done ? 'בוצע' : 'טרם'}</span>
      </div>
    );
  return (
    <label className={`card plans-reviewed${done ? ' is-done' : ''}`}>
      {text}
      <span className="switch">
        <input type="checkbox" role="switch" checked={done} disabled={pending !== null} onChange={(e) => void flip(e.target.checked)} aria-label={PLANS_REVIEWED_LABEL} />
        <span className="switch-track" aria-hidden="true" />
      </span>
    </label>
  );
}
