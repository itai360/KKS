// The same week's debrief in the previous course, read from this course's week (server: courses.ts,
// previousCycleDebrief): the whole form as it was, for anyone on the staff - and nothing in it to change.

import { useParams } from 'react-router';
import type { PreviousCycleDebrief } from '@shared/types';
import { DebriefFormView } from '../components/DebriefFormView';
import { Loading, PageError } from '../components/ui';
import { useApi } from '../lib/useApi';

export function PreviousDebriefPage() {
  const { id, debriefId } = useParams();
  const { data, error, loading, status } = useApi<PreviousCycleDebrief>(`/api/weeks/${id}/previous-cycle/debriefs/${debriefId}`, ['weeks', 'debriefs']);
  if (loading && !data)
    return (
      <div className="page">
        <Loading rows={4} />
      </div>
    );
  if (!data)
    return (
      <div className="page">
        <PageError error={error} status={status} what="התחקיר מהמחזור הקודם" back={`/weeks/${id}`} backLabel="חזרה לשבוע" />
      </div>
    );
  return <DebriefFormView key={`${id}-${debriefId}`} data={data} setData={() => undefined} onEdit={() => undefined} archived={{ courseName: data.courseName, weekId: Number(id) }} />;
}
