import { useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { shortDate } from '@shared/dates';
import type { ActivityFilesWeek, PlanDocument, Week } from '@shared/types';
import type { WeeklyView } from '@shared/weekly';
import { useSession } from '../lib/session';
import { useApi } from '../lib/useApi';
import { ActivityFileItem, NewActivityFile } from './ActivityFiles';
import { Icon } from './Icon';
import { PLAN_STATUS } from './PlanParts';
import { goOnWithoutCr, PlansCrBadge, PlansCrRow } from './PlansCr';
import { PlansReviewedRow } from './PlansReviewed';
import { ErrorBox, Loading } from './ui';
import './week-documents.css';
import { GAP } from '../lib/format';

function DocumentRow({ title, icon, status, to, open = false, children }: {
  title: string;
  icon: string;
  status?: ReactNode;
  to?: string;
  /** unfolded from the start: something here waits for the one looking */
  open?: boolean;
  children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(open);
  const detailsId = useId();
  return (
    <section className="week-doc-row" aria-label={title}>
      <div className="week-doc-head">
        <button type="button" className="week-doc-toggle" aria-expanded={expanded} aria-controls={detailsId} onClick={() => setExpanded(!expanded)}>
          <span className="week-doc-icon"><Icon name={icon} size={18} /></span>
          <span className="week-doc-label"><strong>{title}</strong>{status}</span>
          <Icon name="chevronDown" size={15} className="week-doc-chevron" />
        </button>
        {to && <Link className="week-doc-open" to={to} aria-label={`פתיחת ${title}`}>פתיחה</Link>}
      </div>
      <div className="week-doc-body" id={detailsId} hidden={!expanded}>{children}</div>
    </section>
  );
}

export function WeekPlanningSections({ week, inCourse = true }: { week: Week; inCourse?: boolean }) {
  return (
    <section className="week-documents card" aria-label="מסמכי השבוע">
      <div className="card-head"><h2>מסמכי השבוע</h2></div>
      <WeekPlanSummary week={week} inCourse={inCourse} />
      <WeekFilesSummary weekId={week.id} />
      <WeekMeetingSummary weekId={week.id} />
      <Link to={`/weeks/${week.id}/order`} className="week-doc-order">
        <span className="week-doc-icon"><Icon name="file" size={18} /></span>
        <strong>פקודת שבוע</strong><Icon name="chevronLeft" size={15} />
      </Link>
    </section>
  );
}

function WeekPlanSummary({ week, inCourse }: { week: Week; inCourse: boolean }) {
  const { can, user } = useSession();
  const available = inCourse && can('plans');
  const { data, error, loading } = useApi<PlanDocument>(available ? `/api/plans/${week.id}` : null, ['plans', 'weeks', 'events', 'tasks', 'users', 'cadets', 'debriefs', 'settings']);
  const state = data && available ? PLAN_STATUS[data.status] : null;
  return (
    <DocumentRow title="אישור תוכניות" icon="plan" to={available ? `/plans/${week.id}` : undefined}
      open={!!week.plansCr && !week.plansCr.at && !week.plansReviewed && week.plansCr.reviewerId === user.id}
      status={<>
        {state ? <span className={`badge ${state.tone}`}>{state.label}</span> : !available ? <small className="muted">{inCourse ? 'גישה מוגבלת' : 'מחוץ לתקופת הקורס'}</small> : null}
        <PlansCrBadge week={week} />
      </>}>
      {available ? (
        <>
          {loading && !data && <Loading rows={1} />}
          <ErrorBox error={error} />
          {data?.bluf.text && <p className="week-document-summary small">{data.bluf.text}</p>}
          {data?.approval && <p className="tiny muted">אושר ע״י {data.approval.by}{GAP}{shortDate(data.approval.on)}</p>}
          {!!data?.changes.length && <p className="small text-orange">התוכנית השתנתה מאז האישור</p>}
        </>
      ) : <p className="small muted">{inCourse ? 'אישור התוכניות זמין לבעלי הרשאה.' : 'השבוע מחוץ לתקופת הקורס ולכן אינו נכלל באישור התוכניות.'}</p>}
      <PlansCrRow week={week} />
      <PlansReviewedRow of="weeks" id={week.id} leadId={week.leadId} value={week.plansReviewed} before={() => goOnWithoutCr(week)} />
    </DocumentRow>
  );
}

function WeekFilesSummary({ weekId }: { weekId: number }) {
  const { data, error, loading } = useApi<ActivityFilesWeek[]>(`/api/activity-files?week=${weekId}`, ['weeks', 'settings', 'users']);
  const week = data?.find((item) => item.id === weekId);
  const count = week?.files.length;
  return (
    <DocumentRow title="תיקי פעילות" icon="folder" status={count !== undefined && <small className="muted">{count === 1 ? 'תיק אחד' : count ? `${count} תיקים` : 'טרם נפתח תיק'}</small>}>
      {loading && !data && <Loading rows={1} />}
      <ErrorBox error={error} />
      {week?.files.map((file) => <ActivityFileItem key={file.id} file={file} />)}
      <div className="row wrap gap-8">
        {week?.canAdd && <NewActivityFile weekId={weekId} more={!!count} />}
        <Link to="/activity-files" className="btn btn-ghost btn-sm">כל התיקים</Link>
      </div>
    </DocumentRow>
  );
}

function WeekMeetingSummary({ weekId }: { weekId: number }) {
  const { data, error, loading } = useApi<WeeklyView>(`/api/weekly/${weekId}`, ['weekly', 'weeks', 'tasks', 'events', 'settings', 'users']);
  // Personal points belong in the meeting, not in its shared preview.
  const items = data?.items.filter((item) => item.kind !== 'point') ?? [];
  const pending = items.filter((item) => !item.done);
  return (
    <DocumentRow title="שבועי" icon="weekly" to={`/weekly/${weekId}`}
      status={data && <span className={`badge ${data.heldAt ? 't-green' : 't-gray'}`}>{data.heldAt ? 'התקיים' : 'לקראת השבועי'}</span>}>
      {loading && !data && <Loading rows={1} />}
      <ErrorBox error={error} />
      {data && <>
        {data.heldAt && <p className="tiny muted">התקיים ב־{shortDate(data.heldAt)}{data.heldByName ? `${GAP}${data.heldByName}` : ''}</p>}
        <p className="small muted">{items.length ? `${pending.length} מתוך ${items.length} נושאים עדיין פתוחים` : 'עדיין לא נוספו נושאים לשבועי הזה.'}</p>
        {!!pending.length && <ul className="week-meeting-preview small">{pending.slice(0, 3).map((item) => <li key={item.id}>{item.title}</li>)}</ul>}
      </>}
    </DocumentRow>
  );
}
