// A team's takpatz kept in a spreadsheet in Google (server/src/takpatzSync.ts): linking the file, a line that says
// it is read from there - when, what went wrong, names of no cadet of the team - and reading it again while the
// takpatz is open: on opening, and every minute while it is in sight.

import { useEffect, useState } from 'react';
import { formatAgo } from '@shared/dates';
import type { TakpatzTeamView } from '@shared/takpatz';
import { api } from '../../lib/api';
import { emitLocalChange } from '../../lib/realtime';
import { Icon } from '../Icon';
import { useToast } from '../Toasts';
import { ErrorBox, Field, Modal } from '../ui';
import { GAP } from '../../lib/format';

const EVERY_MS = 60_000;

/** the file read again while the takpatz is open and in sight; a change brings the screen up to date */
export function useTakpatzBreathing(teamId: number, linked: boolean, reload: () => Promise<void>): void {
  useEffect(() => {
    if (!linked) return;
    let stop = false;
    const read = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const r = await api.post<{ changed: boolean }>(`/api/takpatz/teams/${teamId}/sync`, {});
        if (r.changed && !stop) {
          await reload();
          emitLocalChange('takpatz');
        }
      } catch {
        /* said on the line, at the next read */
      }
    };
    void read();
    const timer = window.setInterval(() => void read(), EVERY_MS);
    const back = () => void read();
    document.addEventListener('visibilitychange', back);
    return () => {
      stop = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', back);
    };
  }, [teamId, linked, reload]);
}

/** the line under the head: read from the file - when, what went wrong, whom it has that the team does not */
export function SourceBar({ view, onManage }: { view: TakpatzTeamView; onManage: () => void }) {
  const s = view.source;
  if (!s) return null;
  return (
    <div className={`tk-source${s.error ? ' has-error' : ''}`} role="status">
      <Icon name={s.error ? 'alert' : 'cloud'} size={16} />
      <span className="grow">
        <b>מתעדכן מהגיליון</b>
        {s.syncedAt && <span className="muted">{GAP}עודכן {formatAgo(s.syncedAt)}</span>}
        <span className="muted">{GAP}שינויים עושים בגיליון, והם מופיעים כאן תוך דקה</span>
        {s.error && <span className="tk-source-error">{GAP}לא הצלחנו לקרוא את הגיליון: {s.error}</span>}
        {s.missing.length > 0 && (
          <span className="tk-source-error">
            {' '}
            {GAP}{s.missing.length === 1 ? 'שם שאינו צוער בצוות' : `${s.missing.length} שמות שאינם צוערים בצוות`}: {s.missing.slice(0, 6).join(', ')}
            {s.missing.length > 6 ? '...' : ''}
          </span>
        )}
      </span>
      <a className="btn btn-ghost btn-sm" href={s.link} target="_blank" rel="noreferrer">
        <Icon name="external" size={14} /> לגיליון
      </a>
      <button type="button" className="btn btn-ghost btn-sm" onClick={onManage}>
        <Icon name="settings" size={14} /> הגדרות
      </button>
    </div>
  );
}

/** linking the file, reading it now, or keeping the takpatz here again */
export function SourceDialog({ view, onDone, onClose }: { view: TakpatzTeamView; onDone: (v: TakpatzTeamView | null) => void; onClose: () => void }) {
  const toast = useToast();
  const [link, setLink] = useState(view.source?.link ?? '');
  const [busy, setBusy] = useState<null | 'link' | 'sync' | 'off'>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (what: 'link' | 'sync' | 'off') => {
    setBusy(what);
    setError(null);
    try {
      if (what === 'sync') {
        await api.post(`/api/takpatz/teams/${view.team.id}/sync`, { force: true });
        toast({ title: 'הגיליון נקרא עכשיו', tone: 'green' });
        onDone(null);
      } else {
        const v = await api.put<TakpatzTeamView>(`/api/takpatz/teams/${view.team.id}/source`, { link: what === 'off' ? null : link.trim() });
        toast({ title: what === 'off' ? 'הקישור לגיליון הוסר - התקפ"צ נשמר כאן כפי שהיה בגיליון' : 'התקפ"צ מקושר לגיליון ונקרא ממנו', tone: 'green' });
        onDone(v);
      }
      emitLocalChange('takpatz');
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };
  const linked = !!view.source;
  return (
    <Modal
      title="תקפ״צ מגיליון ב-Google"
      onClose={onClose}
      footer={
        <>
          {linked && (
            <button type="button" className="btn btn-ghost" disabled={!!busy} onClick={() => void run('off')}>
              {busy === 'off' ? 'מסיר...' : 'הסרת הקישור'}
            </button>
          )}
          <span className="grow" />
          {linked && (
            <button type="button" className="btn" disabled={!!busy} onClick={() => void run('sync')}>
              <Icon name="repeat" size={14} /> {busy === 'sync' ? 'קורא...' : 'קריאה עכשיו'}
            </button>
          )}
          <button type="button" className="btn btn-primary" disabled={!!busy || link.trim().length < 10 || link.trim() === view.source?.link} onClick={() => void run('link')}>
            {busy === 'link' ? 'קורא את הגיליון...' : linked ? 'החלפת הקישור' : 'קישור וקריאה'}
          </button>
        </>
      }
    >
      <div className="col gap-12">
        <p className="small">
          התקפ״צ של הצוות יתעדכן מהגיליון: כל מה שנכתב בו - יעדים, התנסויות בשבועות ובצבעים שלהן, מעקב ושלישים - מופיע כאן, ונקרא שוב כל דקה כשהתקפ״צ פתוח. כל עוד הוא מקושר, משנים אותו בגיליון ולא באפליקציה.
        </p>
        <Field label="קישור לגיליון (Google Sheets או קובץ אקסל ב-Drive)">
          <input className="input" dir="ltr" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/..." data-autofocus />
        </Field>
        <div className="info-box small">
          הגיליון צריך להיות במבנה של קובץ התקפ״צ של הקורס (כמו הקובץ שיוצא ב"ייצוא לאקסל"). כדי שהאפליקציה תוכל לקרוא אותו: לשתף אותו "כל מי שיש לו את הקישור" לצפייה - או לשתף אותו עם חשבון Google שמחובר לגליון הציונים של הקורס. צוער מזוהה לפי השם שלו בצוות.
        </div>
        <ErrorBox error={error} />
      </div>
    </Modal>
  );
}
