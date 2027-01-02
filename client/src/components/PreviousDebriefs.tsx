// The previous cycle's debriefs from what this course plans (server: courses.ts): a week's debriefs (the weekly, the
// company's, and every other one held in its days) and a track's (its track debrief, an activity of it) in the
// previous course, each a link to read it as it was. The same on every planning screen - the weeks, the tracks, plan
// approval, activity files, the weekly - a few on a card, and the way to the rest.

import { useEffect } from 'react';
import { Link, useLocation } from 'react-router';
import type { PreviousDebriefLink, PreviousTrackDebriefs, PreviousWeekDebriefs } from '@shared/types';
import { Icon } from './Icon';
import { useSession } from '../lib/session';
import { useApi } from '../lib/useApi';
import { GAP } from '../lib/format';

const TOPICS = ['weeks', 'debriefs'];

/** every week's debriefs in the previous course (none: no previous course, or a previous course open for reading) */
export function usePreviousWeekDebriefs(skip = false): PreviousWeekDebriefs | null {
  const { viewing } = useSession();
  return useApi<PreviousWeekDebriefs | null>(viewing || skip ? null : '/api/weeks-previous-debriefs', TOPICS).data ?? null;
}

/** every track's debriefs in the previous course */
export function usePreviousTrackDebriefs(skip = false): PreviousTrackDebriefs | null {
  const { viewing } = useSession();
  return useApi<PreviousTrackDebriefs | null>(viewing || skip ? null : '/api/tracks-previous-debriefs', TOPICS).data ?? null;
}

/** opened from "the rest" on a card (".../weeks/8#prev-debriefs"): straight to the list, once it is there */
export function useScrollToPrevious(ready: boolean): void {
  const { hash } = useLocation();
  useEffect(() => {
    if (ready && hash === '#prev-debriefs') document.getElementById('prev-debriefs')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [ready, hash]);
}

const KIND_NAMES: Record<string, string> = { weekly: 'התחקיר השבועי', company: 'התחק״ש', track: 'תחקיר הציר', event: 'תחקיר המופע', general: 'תחקיר' };

const count = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);

/** one debrief of the previous cycle: what it is (a week's own by its kind, any other by its name), and the lessons it kept for this one */
function label(d: Pick<PreviousDebriefLink, 'kind' | 'title' | 'lessons'> & { plans?: number }): string {
  const what = d.kind === 'weekly' || d.kind === 'company' || !d.title.trim() ? `${KIND_NAMES[d.kind] ?? 'תחקיר'} במחזור הקודם` : `${d.title.trim()} - מחזור קודם`;
  return [what, d.lessons ? count(d.lessons, 'לקח אחד', 'לקחים') : '', d.plans ? count(d.plans, 'מערך לשיפור', 'מערכים לשיפור') : '']
    .filter(Boolean)
    .join(GAP);
}

type Item = Pick<PreviousDebriefLink, 'id' | 'kind' | 'title' | 'lessons'> & { plans?: number };

/** the links: small, to sit in a card or a header - inside something that opens, a tap on them opens only them */
export function PreviousDebriefLinks({ items, to, archiveName, max, more }: { items: Item[] | undefined; to: (id: number) => string; archiveName: string; max?: number; more?: string }) {
  if (!items?.length) return null;
  const shown = max && more && items.length > max + 1 ? items.slice(0, max) : items;
  const rest = items.length - shown.length;
  return (
    <span className="prev-debrief-links no-print">
      {shown.map((p) => (
        <Link
          key={p.id}
          to={to(p.id)}
          className="week-prev-debrief tiny"
          title={`${p.title} · ${archiveName}`}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <Icon name="history" size={13} />
          <span>{label(p)}</span>
        </Link>
      ))}
      {rest > 0 && more && (
        <Link to={more} className="week-prev-debrief tiny" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          <Icon name="history" size={13} />
          <span>{`עוד ${rest} תחקירים במחזור הקודם`}</span>
        </Link>
      )}
    </span>
  );
}

/** a week's debriefs in the previous cycle */
export function WeekPreviousDebriefs({ weekId, all }: { weekId: number; all?: PreviousWeekDebriefs | null }) {
  // given by the screen that lists many weeks (fetched once), or fetched here for one
  const own = usePreviousWeekDebriefs(all !== undefined);
  const data = all === undefined ? own : all;
  return data ? (
    <PreviousDebriefLinks items={data.weeks[weekId]} to={(id) => `/weeks/${weekId}/previous-debrief/${id}`} archiveName={data.archiveName} max={3} more={`/weeks/${weekId}#prev-debriefs`} />
  ) : null;
}

/** a track's debriefs in the previous cycle */
export function TrackPreviousDebriefs({ trackId, all }: { trackId: number; all?: PreviousTrackDebriefs | null }) {
  const own = usePreviousTrackDebriefs(all !== undefined);
  const data = all === undefined ? own : all;
  return data ? (
    <PreviousDebriefLinks items={data.tracks[trackId]} to={(id) => `/tracks/${trackId}/previous-debrief/${id}`} archiveName={data.archiveName} max={3} more={`/tracks/${trackId}#prev-debriefs`} />
  ) : null;
}
