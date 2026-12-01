// A week's activity file (תיק פעילות, server/src/activityFiles.ts): where it stands - built, waiting for the company
// commander's approval, sent on to headquarters, approved - where it is (a path, or a link), and what is still missing. Its people (the
// activity files' and the week's lead) and the commander move it on; everyone else sees where it is.

import { useState } from 'react';
import { Link } from 'react-router';
import { ACTIVITY_FILE_STATUS_LABELS, ACTIVITY_FILE_STATUS_TONES, ACTIVITY_FILE_STATUSES, commanderOnlyStatus, type ActivityFileStatus } from '@shared/activityFiles';
import type { ActivityFile, ActivityFilesWeek } from '@shared/types';
import { api } from '../lib/api';
import { fmtDateTime } from '../lib/format';
import { emitLocalChange } from '../lib/realtime';
import { useSession } from '../lib/session';
import { useApi } from '../lib/useApi';
import { ask } from './Confirm';
import { Icon } from './Icon';
import { useToast } from './Toasts';
import { ErrorBox, Loading } from './ui';
import { safeUrl } from '../lib/safeUrl';

/** a path is written and copied; a link (https://...) also opens */
const isLink = (s: string) => /^https?:\/\//i.test(s.trim());

const save = async (id: number, patch: Partial<Pick<ActivityFile, 'status' | 'link' | 'note' | 'title'>>) => {
  await api.patch(`/api/activity-files/${id}`, patch);
  emitLocalChange('weeks');
};

export function ActivityStatusBadge({ status }: { status: ActivityFileStatus }) {
  return <span className={`badge ${ACTIVITY_FILE_STATUS_TONES[status]}`}>{ACTIVITY_FILE_STATUS_LABELS[status]}</span>;
}

/** one activity file: its steps to tap (or where it stands), where it is, what is missing, who fills it in */
export function ActivityFileItem({ file }: { file: ActivityFile }) {
  const toast = useToast();
  const { isCommander, viewing } = useSession();
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>, done?: string) => {
    setBusy(true);
    try {
      await fn();
      if (done) toast({ title: done, tone: 'green' });
    } catch (e) {
      toast({ title: (e as Error).message, tone: 'red' });
    }
    setBusy(false);
  };
  const remove = async () => {
    if (await ask({ title: `למחוק את ${file.title}?`, body: 'הניתוב והסטטוס שלו יימחקו.', confirm: 'מחיקה', danger: true })) {
      await run(async () => {
        await api.del(`/api/activity-files/${file.id}`);
        emitLocalChange('weeks');
      });
    }
  };
  const copyPath = async () => {
    try {
      await navigator.clipboard.writeText(file.link);
      toast({ title: 'הניתוב הועתק', tone: 'green' });
    } catch {
      toast({ title: 'לא הצלחתי להעתיק - אפשר לסמן ולהעתיק ידנית', tone: 'red' });
    }
  };
  // its name, path and note are saved as they are left - the floating "שמירה" is in sight meanwhile (FloatingSave)
  return (
    <div className="af-item" data-autosave>
      <div className="af-top">
        <Icon name="folder" size={16} />
        {file.canEdit ? (
          <input
            key={file.title}
            className="af-title"
            defaultValue={file.title}
            aria-label="שם התיק"
            onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== file.title && void run(() => save(file.id, { title: e.target.value.trim() }))}
          />
        ) : (
          <b className="grow small">{file.title}</b>
        )}
        {(!file.canSetStatus || viewing) && <ActivityStatusBadge status={file.status} />}
        {file.link && isLink(file.link) && (
          <a className="btn btn-ghost btn-sm" href={safeUrl(file.link)} target="_blank" rel="noreferrer">
            <Icon name="external" size={14} /> לתיק
          </a>
        )}
        {file.link && (
          <button type="button" className="icon-btn" aria-label={`העתקת הניתוב של ${file.title}`} title="העתקת הניתוב" onClick={() => void copyPath()}>
            <Icon name="copy" size={15} />
          </button>
        )}
        {file.canEdit && (
          <button type="button" className="icon-btn" aria-label={`מחיקת ${file.title}`} title="מחיקה" onClick={() => void remove()}>
            <Icon name="trash" size={15} />
          </button>
        )}
      </div>
      {/* anyone on the staff moves it; the company commander's approval is the commander's */}
      {file.canSetStatus && !viewing && (
        <div className="af-steps" role="radiogroup" aria-label={`הסטטוס של ${file.title}`}>
          {ACTIVITY_FILE_STATUSES.map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={file.status === s}
              className={`chip af-step${file.status === s ? ` on ${ACTIVITY_FILE_STATUS_TONES[s]}` : ''}`}
              disabled={busy || (file.status !== s && !isCommander && commanderOnlyStatus(file.status, s))}
              title={file.status !== s && !isCommander && commanderOnlyStatus(file.status, s) ? (s === 'company_approved' ? 'אישור המ"פ - של מפקד הקורס' : 'תיק שאושר ע"י המ"פ מוחזר לאחור על ידי מפקד הקורס') : undefined}
              onClick={() => file.status !== s && void run(() => save(file.id, { status: s }), s === 'awaiting' ? 'נשלח לאישור המ"פ' : `סומן: ${ACTIVITY_FILE_STATUS_LABELS[s]}`)}
            >
              {(s === 'approved' || s === 'company_approved') && file.status === s && <Icon name="check" size={14} />}
              {ACTIVITY_FILE_STATUS_LABELS[s]}
            </button>
          ))}
        </div>
      )}
      {file.canEdit ? (
        <div className="af-fields">
          <input
            key={`l${file.link}`}
            className="input"
            dir="auto"
            defaultValue={file.link}
            placeholder="ניתוב לתיק - למשל: תיקיית הקורס > שבוע 3 > תיק פעילות"
            aria-label="ניתוב לתיק"
            maxLength={1000}
            onBlur={(e) => e.target.value.trim() !== file.link && void run(() => save(file.id, { link: e.target.value.trim() }))}
          />
          <input
            key={`n${file.note}`}
            className="input"
            defaultValue={file.note}
            placeholder="מה עוד חסר, הערה"
            aria-label="הערה"
            maxLength={500}
            onBlur={(e) => e.target.value.trim() !== file.note && void run(() => save(file.id, { note: e.target.value.trim() }))}
          />
        </div>
      ) : (
        <>
          {file.link && !isLink(file.link) && (
            <p className="small af-path">
              <Icon name="folder" size={14} />
              <span dir="auto">{file.link}</span>
            </p>
          )}
          {file.note && <p className="small af-note">{file.note}</p>}
        </>
      )}
      <div className="tiny muted af-meta">
        {file.owners.length ? `באחריות: ${file.owners.map((o) => o.name).join(', ')}` : 'עוד לא נבחר מי אחראי על תיקי הפעילות'}
        {file.statusAt && ` · ${ACTIVITY_FILE_STATUS_LABELS[file.status]}${file.statusByName ? ` (${file.statusByName})` : ''} ${fmtDateTime(file.statusAt)}`}
      </div>
    </div>
  );
}

/** opens an activity file for a week */
export function NewActivityFile({ weekId, more }: { weekId: number; more?: boolean }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={more ? 'btn btn-ghost btn-sm' : 'btn btn-sm'}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await api.post('/api/activity-files', { weekId, title: more ? 'תיק פעילות נוסף' : undefined });
          emitLocalChange('weeks');
        } catch (e) {
          toast({ title: (e as Error).message, tone: 'red' });
        }
        setBusy(false);
      }}
    >
      <Icon name="plus" size={14} /> {more ? 'תיק נוסף' : 'פתיחת תיק פעילות'}
    </button>
  );
}

/** the week's activity file, in the week's page */
export function WeekActivityFiles({ weekId }: { weekId: number }) {
  const { data, error, loading } = useApi<ActivityFilesWeek[]>(`/api/activity-files?week=${weekId}`, ['weeks', 'settings', 'users']);
  const week = data?.[0];
  return (
    <section className="card" aria-label="תיקי פעילות לשבוע">
      <div className="card-head">
        <Icon name="folder" />
        <h3 className="grow">תיקי פעילות</h3>
        <Link to="/activity-files" className="btn btn-ghost btn-sm">
          כל התיקים
        </Link>
      </div>
      {loading && !week && <div className="card-body"><Loading rows={2} /></div>}
      {error && <div className="card-body"><ErrorBox error={error} /></div>}
      {week?.files.map((f) => (
        <ActivityFileItem key={f.id} file={f} />
      ))}
      {week && !week.files.length && (
        <div className="card-body col gap-8">
          <span className="small muted">עוד לא נפתח תיק פעילות לשבוע הזה.</span>
          {week.canAdd && (
            <div>
              <NewActivityFile weekId={week.id} />
            </div>
          )}
        </div>
      )}
      {week && week.files.length > 0 && week.canAdd && (
        <div className="af-more">
          <NewActivityFile weekId={week.id} more />
        </div>
      )}
    </section>
  );
}

/**
 * A track's activity files, in the track's page: the files of the weeks whose title says the track's name or one of
 * its words ("כש\"ג סף" in א"ג, "שטח" in שטח) - the same files the weeks have, changed in either place.
 */
export function TrackActivityFiles({ trackId, trackName }: { trackId: number; trackName: string }) {
  const { data, error, loading } = useApi<ActivityFilesWeek[]>(`/api/activity-files?track=${trackId}`, ['weeks', 'settings', 'users', 'tracks']);
  const files = data?.reduce((n, w) => n + w.files.length, 0) ?? 0;
  return (
    <section className="card" aria-label="תיקי פעילות של הציר">
      <div className="card-head">
        <Icon name="folder" />
        <h3 className="grow">תיקי פעילות</h3>
        {files > 0 && <span className="mono tiny muted">{files}</span>}
        <Link to="/activity-files" className="btn btn-ghost btn-sm">
          כל התיקים
        </Link>
      </div>
      {loading && !data && (
        <div className="card-body">
          <Loading rows={2} />
        </div>
      )}
      {error && (
        <div className="card-body">
          <ErrorBox error={error} />
        </div>
      )}
      {data?.map((w) => (
        <div key={w.id}>
          <div className="af-track-week small">
            <Link to={`/weeks/${w.id}`}>{w.name}</Link>
          </div>
          {w.files.map((f) => (
            <ActivityFileItem key={f.id} file={f} />
          ))}
        </div>
      ))}
      {data && !files && (
        <div className="card-body small muted">
          אין עדיין תיקי פעילות של הציר. תיק פעילות של שבוע שבשם שלו מופיע &quot;{trackName}&quot; או אחת ממילות המפתח של הציר מופיע כאן - ובשבוע שלו.
        </div>
      )}
    </section>
  );
}

/** the activity files waiting for the company commander's approval, with their weeks (none while `off`) */
export function useAwaitingActivityFiles(off = false): { file: ActivityFile; week: ActivityFilesWeek }[] {
  const { data } = useApi<ActivityFilesWeek[]>(off ? null : '/api/activity-files', ['weeks', 'settings', 'users']);
  return (data ?? []).flatMap((week) => week.files.filter((f) => f.status === 'awaiting').map((file) => ({ file, week })));
}
