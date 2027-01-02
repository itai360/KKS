// The commander's home: the weekly (שבועי) coming up - which week, what is still open on it (what was
// settled meanwhile is counted apart, in one line) - and a point or a topic for it in one press.

import { Link } from 'react-router';
import type { WeeklyKind, WeeklyTarget } from '@shared/weekly';
import { useSession } from '../lib/session';
import { useApi } from '../lib/useApi';
import { Icon } from './Icon';
import { addToWeekly } from './WeeklyAdd';

export function WeeklyCard() {
  const { data } = useApi<WeeklyTarget & { name: string | null; heldAt: string | null; counts: Record<WeeklyKind, number> & { open: number; settled: number } }>('/api/weekly/target', [
    'weekly',
    'weeks',
  ]);
  const { isCommander } = useSession();
  if (!data)
    return (
      <section className="card panel-weekly" aria-hidden="true">
        <div className="panel-wait">
          <div className="skeleton" />
          <div className="skeleton" />
          <div className="skeleton" />
        </div>
      </section>
    );
  if (!data.weekId) return null;
  const c = data.counts;
  // the commander's points are his alone
  const parts: [number, string][] = [
    [c.topic, 'נקודות לשיח'],
    [c.closure, 'סגירות'],
    [c.schedule, 'הערות ללו"ז'],
    ...(isCommander ? ([[c.point, 'דגשי מ"פ']] as [number, string][]) : []),
  ];
  return (
    <section className="card panel-weekly" aria-label="השבועי הקרוב">
      <div className="card-head">
        <Icon name="weekly" />
        <h3 className="grow">השבועי הקרוב</h3>
        <Link className="btn btn-ghost btn-sm" to={`/weekly/${data.weekId}`}>
          {data.name}
        </Link>
      </div>
      <div className="card-body col gap-8">
        <div className="weekly-card-counts small">
          {parts.map(([n, label]) => (
            <span key={label} className={n ? undefined : 'is-zero'}>
              <b className="mono">{n}</b>{' '}
              {label}
            </span>
          ))}
        </div>
        {c.settled > 0 && (
          <span className="tiny muted weekly-card-settled">
            <Icon name="check" size={12} /> {c.settled === 1 ? 'אחד כבר טופל' : `${c.settled} כבר טופלו`}
          </span>
        )}
        <div className="row wrap gap-8">
          {isCommander && (
            <button className="btn btn-sm" onClick={() => addToWeekly({ weekId: data.weekId!, kind: 'point' })}>
              <Icon name="plus" /> דגש מ"פ
            </button>
          )}
          <button className="btn btn-sm" onClick={() => addToWeekly({ weekId: data.weekId!, kind: 'topic' })}>
            <Icon name="plus" /> נקודה לשיח
          </button>
        </div>
      </div>
    </section>
  );
}
