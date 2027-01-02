// The branch's שבצ״ק table in Google, in the "שבצ״ק" window (server/src/rosterSheet.ts): a line that says it follows the
// absences by itself and when it last did, and - in the same place - its link, the Google account that writes it, and
// what does not match: a status a person wrote there with no absence here (the app wrote over it), a cadet with no row.

import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { shortDate } from '@shared/dates';
import type { RosterSheetStatus } from '@shared/rosterSheet';
import { api } from '../lib/api';
import { fmtAgo } from '../lib/format';
import { useApi } from '../lib/useApi';
import { addAbsence } from './AbsenceReport';
import { Icon } from './Icon';
import { useToast } from './Toasts';
import { ErrorBox, Facts, Field } from './ui';

const BACK: Record<string, { title: string; tone: 'green' | 'red' }> = {
  ok: { title: 'חשבון Google חובר', tone: 'green' },
  scope: { title: 'לא ניתנה הרשאה ל-Drive. מחברים שוב ומסמנים אותה בחלון של Google', tone: 'red' },
  failed: { title: 'החיבור ל-Google לא הצליח. אפשר לנסות שוב', tone: 'red' },
  denied: { title: 'החיבור התחיל ממשתמש אחר. מתחילים שוב מכאן', tone: 'red' },
  cancelled: { title: 'החיבור ל-Google בוטל', tone: 'red' },
};

/** back from Google's sign-in (/overview?roster=ok): how it went is told once, the window opens again, and the table is
 *  brought up to date - here and not on the way back, where Google's code would be lost with a request that is repeated */
export function useRosterReturn(open: () => void): void {
  const [params, setParams] = useSearchParams();
  const toast = useToast();
  const how = params.get('roster');
  useEffect(() => {
    if (!how) return;
    if (BACK[how]) toast(BACK[how]);
    // what goes wrong is in the window's own line
    if (how === 'ok') void api.post('/api/roster-sheet/now').catch(() => undefined).then(open);
    else open();
    setParams(
      (p) => {
        p.delete('roster');
        return p;
      },
      { replace: true },
    );
    // once, for the address it came back with
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [how]);
}

type Busy = 'link' | 'now' | 'stop' | 'google' | null;

/** `onLeave`: another window opens in place of this one */
export function RosterSheetBar({ onLeave }: { onLeave: () => void }) {
  const { data, reload } = useApi<RosterSheetStatus>('/api/roster-sheet', ['cadets']);
  const [open, setOpen] = useState(false);
  if (!data) return null;
  const left = data.differs.length + data.noRow.length + data.unknown.length;
  return (
    <section className={`roster-sheet${data.error ? ' has-error' : ''}`} aria-label="טבלת השבצ״ק ב-Google">
      <div className="roster-sheet-line">
        <span className="grow">
          <State s={data} />
        </span>
        <span className="row gap-8">
          <button type="button" className="btn btn-sm" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'סגירה' : !data.url ? 'חיבור הטבלה' : !data.connected ? 'המשך החיבור' : data.over ? 'קישור חדש' : left ? `הגדרות (${left} לבדיקה)` : 'הגדרות'}
          </button>
          {data.url && (
            <a className="btn btn-ghost btn-sm" href={data.url} target="_blank" rel="noreferrer">
              <Icon name="external" size={14} /> לטבלה
            </a>
          )}
        </span>
      </div>
      {open && <Settings s={data} reload={reload} onLeave={onLeave} />}
    </section>
  );
}

function State({ s }: { s: RosterSheetStatus }) {
  if (!s.url) return <span className="muted">אפשר לחבר את טבלת השבצ״ק מ-Google, והסטטוס של כל צוער יתעדכן בה לבד.</span>;
  if (!s.connected) return <>הטבלה עוד לא מתעדכנת: צריך לחבר חשבון Google.</>;
  if (s.error) return <span className="roster-sheet-error">{s.error}</span>;
  if (s.over) return <>הטבלה של {shortDate(s.day)} נשארה כמו שהייתה. לטבלה הבאה מדביקים קישור חדש.</>;
  return (
    <>
      <b>הטבלה ב-Google מתעדכנת לבד</b>
      <span className="muted roster-sheet-facts">
        <Facts items={[s.fileName, s.updatedAt ? `עודכנה ${fmtAgo(s.updatedAt)}` : s.checkedAt && `נבדקה ${fmtAgo(s.checkedAt)}`]} />
      </span>
    </>
  );
}

function Settings({ s, reload, onLeave }: { s: RosterSheetStatus; reload: () => Promise<void>; onLeave: () => void }) {
  const toast = useToast();
  const [link, setLink] = useState(s.over ? '' : s.url);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (what: Busy, fn: () => Promise<void>) => {
    setBusy(what);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(null);
  };
  // on to Google's own window; it comes back here (useRosterReturn)
  const google = async () => location.assign((await api.post<{ url: string }>('/api/roster-sheet/connect')).url);
  const save = (url: string) =>
    run(url ? 'link' : 'stop', async () => {
      const now = await api.put<RosterSheetStatus>('/api/roster-sheet', { url });
      if (url && !now.connected && now.available) return google();
      await reload();
      if (!url) toast({ title: 'העדכון הופסק. הטבלה נשארה כמו שהיא', tone: 'green' });
      else if (now.connected && !now.error) toast({ title: 'הטבלה חוברה ועודכנה', tone: 'green' });
    });
  const typed = link.trim();
  const fresh = !!typed && typed !== s.url;
  return (
    <div className="roster-sheet-settings">
      <Field label="קישור לטבלה" hint="הסטטוס של כל צוער בטבלה נקבע לפי החיסורים באפליקציה, גם אם רשום בה משהו אחר. הסגל והקורסים האחרים לא משתנים.">
        <input className="input" dir="ltr" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/..." autoComplete="off" />
      </Field>
      <ErrorBox error={error} />
      {!s.available && <p className="small muted">החיבור ל-Google עוד לא הוגדר בשרת.</p>}
      <div className="row wrap gap-8">
        {fresh || !s.url ? (
          <button type="button" className="btn btn-primary" disabled={!!busy || !fresh} onClick={() => void save(typed)}>
            {busy === 'link' ? 'מחבר...' : s.connected ? 'חיבור הטבלה' : 'חיבור הטבלה וחשבון Google'}
          </button>
        ) : !s.connected ? (
          <button type="button" className="btn btn-primary" disabled={!!busy || !s.available} onClick={() => void run('google', google)}>
            חיבור חשבון Google
          </button>
        ) : (
          <button
            type="button"
            className="btn"
            disabled={!!busy}
            onClick={() =>
              void run('now', async () => {
                const now = await api.post<RosterSheetStatus>('/api/roster-sheet/now');
                await reload();
                if (!now.error) toast({ title: 'הטבלה מעודכנת', tone: 'green' });
              })
            }
          >
            <Icon name="repeat" size={14} /> {busy === 'now' ? 'מעדכן...' : 'עדכון עכשיו'}
          </button>
        )}
        {s.url && (
          <button type="button" className="btn btn-ghost" disabled={!!busy} onClick={() => void save('')}>
            הפסקת העדכון
          </button>
        )}
      </div>
      {s.connected && (
        <p className="small muted">
          החשבון שכותב בטבלה: <bdi>{s.email || 'חשבון Google'}</bdi>{' '}
          <button type="button" className="link-btn" disabled={!!busy} onClick={() => void run('google', google)}>
            החלפה
          </button>
        </p>
      )}
      {s.differs.length > 0 && (
        <div className="col gap-6">
          <div className="small">
            <b>היה רשום בטבלה, ובאפליקציה אין חיסור</b>
            <br />
            <span className="muted">הסטטוס הוחלף. חיסור שמוסיפים כאן נכתב בטבלה.</span>
          </div>
          {s.differs.map((d) => (
            <div key={d.cadetId} className="roster-sheet-line small">
              <span className="grow">
                {d.name} <span className="muted">{d.text}</span>
              </span>
              <button
                type="button"
                className="btn btn-sm"
                aria-label={`הוספת חיסור ל${d.name}`}
                onClick={() => {
                  onLeave();
                  addAbsence(d.cadetId);
                }}
              >
                <Icon name="plus" size={14} /> חיסור
              </button>
            </div>
          ))}
        </div>
      )}
      {s.noRow.length > 0 && <Names title="צוערים שאין להם שורה בטבלה" list={s.noRow} />}
      {s.unknown.length > 0 && <Names title="שורות בטבלה שלא נמצא להן צוער" list={s.unknown} />}
    </div>
  );
}

const Names = ({ title, list }: { title: string; list: string[] }) => (
  <p className="small">
    <b>{title}</b>
    <br />
    {list.join(', ')}
  </p>
);
