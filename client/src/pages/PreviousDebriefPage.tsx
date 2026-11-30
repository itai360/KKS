// A debrief of the previous course, read from this course's week or track that repeats it (server: courses.ts,
// previousCycleDebrief, previousCycleTrackDebrief): the whole form as it was, for anyone on the staff - and nothing in it to change.

import { useParams } from 'react-router';
import type { PreviousCycleDebrief } from '@shared/types';
import { DebriefFormView } from '../components/DebriefFormView';
import { Loading, PageError } from '../components/ui';
import { useApi } from '../lib/useApi';

const OF = {
  week: { api: 'weeks', page: 'weeks', back: 'חזרה לשבוע', where: 'בשבוע' },
  track: { api: 'tracks', page: 'tracks', back: 'חזרה לציר', where: 'בציר' },
} as const;

export function PreviousDebriefPage({ of = 'week' }: { of?: keyof typeof OF }) {
  const { id, debriefId } = useParams();
  const o = OF[of];
  const { data, error, loading, status } = useApi<PreviousCycleDebrief>(`/api/${o.api}/${id}/previous-cycle/debriefs/${debriefId}`, ['weeks', 'debriefs']);
  const back = { to: `/${o.page}/${id}`, label: o.back };
  if (loading && !data)
    return (
      <div className="page">
        <Loading rows={4} />
      </div>
    );
  if (!data)
    return (
      <div className="page">
        <PageError error={error} status={status} what="התחקיר מהמחזור הקודם" back={back.to} backLabel={back.label} />
      </div>
    );
  return <DebriefFormView key={`${of}-${id}-${debriefId}`} data={data} setData={() => undefined} onEdit={() => undefined} archived={{ courseName: data.courseName, back, where: o.where }} />;
}

/** a track's debrief in the previous course, read from this course's track of the same name */
export function PreviousTrackDebriefPage() {
  return <PreviousDebriefPage of="track" />;
}
