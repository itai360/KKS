// The discipline card on the home screens, and the notes badge used across the
// cadet screens - kept apart from Discipline.tsx so the first download stays small.

import { lazy, Suspense, useState } from 'react';
import { Link } from 'react-router';
import { DISCIPLINE_NOTE_LIMIT } from '@shared/constants';
import { shortDate } from '@shared/dates';
import type { DisciplineOverview } from '@shared/types';
import { useApi } from '../lib/useApi';
import { Icon } from './Icon';
import { GAP } from '../lib/format';

export const noteTone = (n: number) => (n >= DISCIPLINE_NOTE_LIMIT - 1 ? 't-red' : 't-orange');

/** A badge with a cadet's discipline notes, when there are any. */
export function NotesBadge({ count }: { count: number }) {
  if (!count) return null;
  return (
    <span className={`badge ${noteTone(count)}`}>
      הערות משמעת {count}/{DISCIPLINE_NOTE_LIMIT}
    </span>
  );
}

// the dialogs load when first opened
const CadetStatusDialog = lazy(() => import('./CadetStatus').then((m) => ({ default: m.CadetStatusDialog })));
const QuickDiscipline = lazy(() => import('../pages/CadetsPage').then((m) => ({ default: m.QuickDiscipline })));

/** "רישום": a discipline record without opening the cadet's file - the dialog comes once asked for. */
export function RecordDiscipline() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn btn-sm" aria-label="רישום משמעת" onClick={() => setOpen(true)}>
        <Icon name="plus" size={14} /> משמעת
      </button>
      {open && (
        <Suspense fallback={null}>
          <QuickDiscipline onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  );
}

/** how many of each subject: a tap opens who */
export function DisciplineSubjects({ list, onOpen }: { list: { category: string; count: number }[]; onOpen: (category: string) => void }) {
  if (!list.length) return null;
  return (
    <div className="row wrap gap-4">
      {list.map((c) => (
        <button key={c.category} type="button" className="badge discipline-subject" aria-haspopup="dialog" onClick={() => onOpen(c.category)}>
          {c.category} {c.count}
        </button>
      ))}
    </div>
  );
}

/** who is behind the week's discipline: by subject, or one subject alone ('' for all). Without days - this week so far */
export function DisciplineOf({ subject, from, to, onClose }: { subject: string; from?: string; to?: string; onClose: () => void }) {
  const title = `משמעת ${from && to ? `${shortDate(from)}-${shortDate(to)}` : 'השבוע'}`;
  return (
    <Suspense fallback={null}>
      <CadetStatusDialog ask={{ keys: ['discipline'], from, to }} only={subject || undefined} title={subject ? `${title} - ${subject}` : title} onClose={onClose} />
    </Suspense>
  );
}

/** The home screens: this week's discipline, who has notes, and recording without opening the cadet file. */
export function DisciplineCard() {
  const overview = useApi<DisciplineOverview>('/api/discipline/overview', ['cadets']);
  const [open, setOpen] = useState(false);
  // the week's discipline opened: all of it (''), or one subject
  const [week, setWeek] = useState<string | null>(null);
  const d = overview.data;
  if (!d?.managed) return null;
  return (
    <div className="card">
      <div className="card-head">
        <Icon name="shield" />
        <h3 className="grow">משמעת</h3>
        <button className="btn btn-sm" onClick={() => setOpen(true)}>
          <Icon name="plus" size={14} /> רישום
        </button>
      </div>
      <div className="card-body col gap-6">
        <button type="button" className="small discipline-week" aria-haspopup="dialog" onClick={() => setWeek('')}>
          השבוע: <b>{d.week.events}</b> {d.week.events === 1 ? 'אירוע' : 'אירועים'}{GAP}<b>{d.week.notes}</b> {d.week.notes === 1 ? 'הערת משמעת' : 'הערות משמעת'}
        </button>
        <DisciplineSubjects list={d.week.byCategory} onOpen={setWeek} />
        {d.cadets.length === 0 ? (
          <p className="small muted" style={{ margin: 0 }}>
            אין צוערים עם הערות משמעת.
          </p>
        ) : (
          <div className="col gap-4">
            {d.cadets.slice(0, 6).map((c) => (
              <Link key={c.id} to={`/cadets/${c.id}`} className="row gap-6 small discipline-row">
                <span className="grow">
                  {c.fullName} <span className="tiny muted">{c.teamName}</span>
                </span>
                {c.committee && !c.committee.decision && <span className="badge t-purple">בוועדה</span>}
                <NotesBadge count={c.notes} />
              </Link>
            ))}
            {d.cadets.length > 6 && (
              <Link to="/cadets?notes=1" className="small">
                כל {d.cadets.length} הצוערים עם הערות
              </Link>
            )}
          </div>
        )}
      </div>
      {open && (
        <Suspense fallback={null}>
          <QuickDiscipline onClose={() => setOpen(false)} />
        </Suspense>
      )}
      {week !== null && <DisciplineOf subject={week} onClose={() => setWeek(null)} />}
    </div>
  );
}
