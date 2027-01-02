// The grade sheet read live, on the grades screen (server/src/gradeLive.ts): a line that says the grades come from
// the sheet by themselves and when they last did, and the commander's settings of it - the link, on and off,
// reading it now, and what did not come in: grades that differ here and there, cells that are no grade, rows of no
// cadet of the course.

import { useEffect, useRef, useState } from 'react';
import type { GradeLiveStatus } from '@shared/types';
import { api } from '../lib/api';
import { GAP, fmtAgo } from '../lib/format';
import { emitLocalChange } from '../lib/realtime';
import { Icon } from './Icon';
import { useToast } from './Toasts';
import { ErrorBox, Field, Modal } from './ui';

const EVERY_MS = 15_000;

/** while the screen is open and in sight the sheet is looked at again; a change brings the grades up to date.
 *  When it was last read, for the line */
export function useGradeLive(live: GradeLiveStatus | undefined, reload: () => Promise<void>): string | null {
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const on = !!live?.on;
  // what the screen shows now, for the timer
  const shown = useRef(live);
  shown.current = live;
  const again = useRef(reload);
  again.current = reload;
  useEffect(() => {
    if (!on) return;
    let stop = false;
    const look = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const s = await api.get<GradeLiveStatus>('/api/grades/live');
        if (stop) return;
        if (s.checkedAt) setCheckedAt(s.checkedAt);
        if (s.updatedAt !== shown.current?.updatedAt || s.error !== shown.current?.error || s.on !== shown.current?.on) await again.current();
      } catch {
        /* the next one */
      }
    };
    const timer = window.setInterval(() => void look(), EVERY_MS);
    const back = () => void look();
    document.addEventListener('visibilitychange', back);
    return () => {
      stop = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', back);
    };
  }, [on]);
  const first = live?.checkedAt ?? null;
  return checkedAt && first ? (checkedAt > first ? checkedAt : first) : (checkedAt ?? first);
}

const many = (n: number, one: string, more: string) => (n === 1 ? one : `${n} ${more}`);

export function GradeLiveBar({ live, checkedAt, reload }: { live: GradeLiveStatus; checkedAt: string | null; reload: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  if (!live.on && !live.canManage) return null;
  const notes = [
    live.differs.length > 0 && many(live.differs.length, 'ציון אחד שונה מהגליון', 'ציונים שונים מהגליון'),
    live.unread.length > 0 && many(live.unread.length, 'תא אחד לא נקרא', 'תאים לא נקראו'),
    live.missing.length > 0 && many(live.missing.length, 'שורה אחת בלי צוער מתאים', 'שורות בלי צוער מתאים'),
  ].filter(Boolean);
  return (
    <>
      <div className={`tk-source grade-live${live.error ? ' has-error' : ''}`} role="status">
        <Icon name={live.error ? 'alert' : 'cloud'} size={16} />
        <span className="grow">
          {live.on ? (
            <>
              <b>מתעדכן מגליון הציונים</b>
              {live.updatedAt && <span className="muted">{GAP}ציונים נכנסו {fmtAgo(live.updatedAt)}</span>}
              {checkedAt && !live.error && <span className="muted">{GAP}נבדק {fmtAgo(checkedAt)}</span>}
              {live.error && <span className="tk-source-error">{GAP}{live.canManage ? live.error : 'הגליון לא נקרא כרגע - הציונים כאן כפי שנקראו לאחרונה'}</span>}
              {notes.length > 0 && (
                <>
                  {GAP}
                  <button type="button" className="link-btn" onClick={() => setOpen(true)}>
                    {notes.join(', ')}
                  </button>
                </>
              )}
            </>
          ) : (
            <span className="muted">{live.url ? 'העדכון מגליון הציונים כבוי' : 'אפשר לחבר את גליון הציונים מ-Google - וכל ציון שמוזן בו יופיע כאן לבד'}</span>
          )}
        </span>
        {live.on && live.url && (
          <a className="btn btn-ghost btn-sm" href={live.url} target="_blank" rel="noreferrer">
            <Icon name="external" size={14} /> לגליון
          </a>
        )}
        {live.canManage && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(true)}>
            <Icon name="settings" size={14} /> {live.on ? 'הגדרות' : live.url ? 'הפעלה' : 'חיבור הגליון'}
          </button>
        )}
      </div>
      {open && <GradeLiveDialog live={live} reload={reload} onClose={() => setOpen(false)} />}
    </>
  );
}

function GradeLiveDialog({ live, reload, onClose }: { live: GradeLiveStatus; reload: () => Promise<void>; onClose: () => void }) {
  const toast = useToast();
  const [link, setLink] = useState(live.url);
  const [busy, setBusy] = useState<null | 'link' | 'read' | 'on' | 'take'>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (what: NonNullable<typeof busy>, fn: () => Promise<GradeLiveStatus>, ok: string) => {
    setBusy(what);
    setError(null);
    try {
      const s = await fn();
      await reload();
      emitLocalChange('cadets');
      if (s.on && s.error) setError(s.error);
      else {
        toast({ title: ok, tone: 'green' });
        // the link is kept: nothing here waits to be saved (what differs is told on the line)
        if (what === 'link') return onClose();
      }
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(null);
  };
  const changedLink = link.trim() !== live.url;
  return (
    <Modal
      title="גליון הציונים - עדכון חי"
      wide
      onClose={onClose}
      footer={
        <>
          {live.url && (
            <button type="button" className="btn btn-ghost" disabled={!!busy} onClick={() => void run('on', () => api.put<GradeLiveStatus>('/api/grades/live', { on: !live.on }), live.on ? 'העדכון מהגליון כובה - הציונים שנכנסו נשארו' : 'העדכון מהגליון פועל')}>
              {live.on ? 'כיבוי העדכון' : 'הפעלת העדכון'}
            </button>
          )}
          <span className="grow" />
          {live.on && !changedLink && (
            <button type="button" className="btn" disabled={!!busy} onClick={() => void run('read', () => api.post<GradeLiveStatus>('/api/grades/live/read'), 'הגליון נקרא עכשיו')}>
              <Icon name="repeat" size={14} /> {busy === 'read' ? 'קורא...' : 'קריאה עכשיו'}
            </button>
          )}
          {(changedLink || !live.url) && (
            <button type="button" className="btn btn-primary" disabled={!!busy || link.trim().length < 20} onClick={() => void run('link', () => api.put<GradeLiveStatus>('/api/grades/live', { url: link.trim(), on: true }), 'הגליון מחובר ונקרא')}>
              {busy === 'link' ? 'קורא את הגליון...' : live.url ? 'החלפת הגליון' : 'חיבור וקריאה'}
            </button>
          )}
        </>
      }
    >
      <div className="col gap-12">
        <p className="small">
          ציון שמוזן או משתנה בגליון נכנס לבד לתיק ההערכה ולמסך הציונים, ו-V בעמודה פ"א מפ מסמן את השיחה במעקב על צוערים. כשהמסך הזה פתוח הגליון נבדק כל כמה שניות, ובשאר האפליקציה פעם בדקה.
        </p>
        <Field label="קישור לגליון (Google Sheets או קובץ אקסל ב-Drive)">
          <input className="input" dir="ltr" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/..." />
        </Field>
        <ErrorBox error={error ?? (live.on && live.error ? live.error : null)} />

        {live.differs.length > 0 && (
          <section className="col gap-6" aria-label="ציונים ששונים מהגליון">
            <div className="row wrap gap-6">
              <b className="grow">{many(live.differs.length, 'ציון אחד שונה באפליקציה ובגליון', 'ציונים שונים באפליקציה ובגליון')}</b>
              <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => void run('take', async () => (await api.post<{ taken: number; live: GradeLiveStatus }>('/api/grades/live/take')).live, 'הציונים עודכנו לפי הגליון')}>
                {busy === 'take' ? 'מעדכן...' : 'עדכון כולם לפי הגליון'}
              </button>
            </div>
            <p className="tiny muted">הם נשארים כמו באפליקציה, עד שמעדכנים אותם כאן או מזינים אותם מחדש בגליון.</p>
            <div className="table-wrap grade-live-list">
              <table className="table">
                <thead>
                  <tr>
                    <th>צוער</th>
                    <th>ציון</th>
                    <th>באפליקציה</th>
                    <th>בגליון</th>
                  </tr>
                </thead>
                <tbody>
                  {live.differs.map((d) => (
                    <tr key={`${d.cadetId}-${d.column}`}>
                      <td>{d.name}</td>
                      <td>{d.column}</td>
                      <td>{d.here ?? 'אין'}</td>
                      <td>{d.sheet}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
        {live.unread.length > 0 && (
          <section className="col gap-6">
            <b>תאים שלא נקראו - לא ציון בין 0 ל-100</b>
            <ul className="small grade-live-notes">
              {live.unread.map((u, i) => (
                <li key={i}>
                  {u.name}{GAP}{u.column}: "{u.text}"
                </li>
              ))}
            </ul>
          </section>
        )}
        {live.missing.length > 0 && (
          <section className="col gap-6">
            <b>שורות בגליון שאין להן צוער בקורס</b>
            <p className="small">{live.missing.join(', ')}. צוער מזוהה לפי מספר אישי, ואם אין - לפי השם.</p>
          </section>
        )}
        <div className="info-box small">
          בקריאה הראשונה נכנסים רק ציונים שחסרים באפליקציה, ושום ציון קיים לא מוחלף. אחריה, ציון ששינית באפליקציה נשאר עד שמשנים אותו גם בגליון. ציון שנמחק בגליון נמחק גם כאן, אם לא שינית אותו באפליקציה. הכול נשמר בהיסטוריה של התיק.
        </div>
      </div>
    </Modal>
  );
}
