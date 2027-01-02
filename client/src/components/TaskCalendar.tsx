// One's open tasks in one's own Google Calendar (server/src/taskGoogle.ts): connected once, by Google's own
// sign-in, every open task of one's is written there at its deadline and follows it - changed, done or passed on.
// On "המשימות שלי", a word to connect while one has not (put off for two weeks at a tap); in the Google Calendar
// window and the calendar's settings, where they go - the main calendar, another one, or none.

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import type { GoogleCalendarStatus, TaskGoogleStatus } from '@shared/types';
import { api } from '../lib/api';
import { IS_DEMO } from '../lib/demo';
import { connectGoogleCalendar, GCAL_RESULTS, useGoogleCalendar } from '../lib/googleWrite';
import { emitLocalChange } from '../lib/realtime';
import { Icon } from './Icon';
import { useToast } from './Toasts';
import { Select } from './ui';
import { GAP } from '../lib/format';

const LATER_KEY = 'kks.taskCalendarLater';
const LATER_DAYS = 14;
const OFF = 'off';
const MAIN = '';

function putOff(): void {
  try {
    localStorage.setItem(LATER_KEY, String(Date.now() + LATER_DAYS * 86_400_000));
  } catch {
    /* this visit only */
  }
}
function putOffNow(): boolean {
  try {
    return Number(localStorage.getItem(LATER_KEY) ?? 0) > Date.now();
  } catch {
    return false;
  }
}

/** what is in, waiting or refused - in a few words */
export function taskCalendarCounts(t: TaskGoogleStatus): string {
  const parts = [t.written ? `${t.written} משימות ביומן` : 'אין עדיין משימות ביומן'];
  if (t.waiting) parts.push(`${t.waiting} ממתינות להיכנס`);
  if (t.failed) parts.push(`${t.failed} לא נכנסו - ננסה שוב`);
  return parts.join(GAP);
}

/** where one's tasks go, and changing it: the main calendar, another of one's own, or none */
export function useTaskCalendar() {
  const g = useGoogleCalendar();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (what: () => Promise<GoogleCalendarStatus>, done?: string) => {
    setBusy(true);
    try {
      g.setData(await what());
      emitLocalChange('google');
      if (done) toast({ title: done, tone: 'green' });
    } catch (e) {
      toast({ title: (e as Error).message, tone: 'red' });
    } finally {
      setBusy(false);
    }
  };
  const choose = (value: string) =>
    run(
      () => api.put<GoogleCalendarStatus>('/api/google/calendar/task-events', value === OFF ? { on: false } : { calendarId: value || null }),
      value === OFF ? 'המשימות ירדו מיומן Google ולא ייכנסו אליו' : 'המשימות הפתוחות שלך נכנסות ליומן Google',
    );
  const syncNow = () => run(async () => (await api.post<{ status: GoogleCalendarStatus }>('/api/google/calendar/sync')).status);
  return { g, s: g.data, busy, choose, syncNow };
}

/** the choice itself: the account's main calendar, another one, or none */
export function TaskCalendarPick({ t, s, busy, onChoose, className = 'select' }: { t: TaskGoogleStatus; s: GoogleCalendarStatus; busy: boolean; onChoose: (v: string) => void; className?: string }) {
  const main = s.calendars.find((c) => c.primary);
  const value = !t.on ? OFF : t.main ? MAIN : (t.calendarId ?? MAIN);
  return (
    <Select className={className} aria-label="היומן שאליו נכנסות המשימות" value={value} disabled={busy || !s.connected} onChange={(e) => onChoose(e.target.value)}>
      <option value={MAIN}>{!s.connected ? 'קודם מתחברים' : main ? `היומן הראשי (${main.summary})` : 'היומן הראשי'}</option>
      {s.calendars
        .filter((c) => !c.primary)
        .map((c) => (
          <option key={c.id} value={c.id}>
            {c.summary}
          </option>
        ))}
      <option value={OFF}>לא להכניס משימות ליומן</option>
    </Select>
  );
}

/**
 * In the Google Calendar window: one's tasks pushed into one's own calendar - connecting, where they go, and how
 * many are in. (The address to subscribe to, under it, stays for a calendar that is not Google's.)
 */
export function TaskCalendarSection() {
  const { s, busy, choose, syncNow } = useTaskCalendar();
  const asked = useRef(false);
  const t = s?.taskEvents;
  // some still waiting as the window opens: in now
  useEffect(() => {
    if (!t?.waiting || !s?.connected || asked.current) return;
    asked.current = true;
    void syncNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t?.waiting, s?.connected]);
  if (!s || !s.available || !t) return null;
  return (
    <section className="col gap-6 task-cal">
      <h3>המשימות שלך ישירות ביומן Google</h3>
      {s.connected ? (
        <>
          <div className="small muted">כל משימה פתוחה שלך - או שאתה שותף בה - נכנסת ליומן בשעת הדד-ליין שלה (חצי שעה שמסתיימת בדד-ליין, בלי לחסום את היומן), ומתעדכנת או יורדת משם מעצמה ברגע שמשנים, מסיימים או מעבירים אותה.</div>
          <div className="row wrap gap-6 task-cal-row">
            <TaskCalendarPick t={t} s={s} busy={busy} onChoose={(v) => void choose(v)} />
          </div>
          {t.on && (
            <div className="row wrap gap-6 tiny muted">
              <span className="grow">
                <Icon name="cloud" size={13} /> {s.email ? `${s.email}${GAP}` : ''}
                {taskCalendarCounts(t)}
              </span>
              {(t.waiting > 0 || t.failed > 0) && (
                <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void syncNow()}>
                  {busy ? 'שולח...' : 'עכשיו'}
                </button>
              )}
            </div>
          )}
          {t.people && <TaskCalendarPeople people={t.people} />}
        </>
      ) : (
        <>
          <div className="small muted">
            {s.reconnect
              ? 'ההרשאה ל-Google בוטלה. מתחברים שוב - והמשימות יחזרו להתעדכן ביומן.'
              : 'מתחברים פעם אחת עם חשבון Google - וכל משימה פתוחה שלך תופיע ביומן Google עצמו (גם באפליקציה בטלפון), בשעת הדד-ליין, ותתעדכן או תרד משם מעצמה.'}
          </div>
          <div className="row wrap gap-6">
            <button className="btn btn-primary" onClick={() => void connectGoogleCalendar('/my')} data-autofocus>
              <Icon name="calendar" /> {s.reconnect ? 'התחברות מחדש ל-Google' : 'חיבור ל-Google Calendar'}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

/** the commander: whose tasks reach their calendars, and who still has to connect */
export function TaskCalendarPeople({ people }: { people: NonNullable<TaskGoogleStatus['people']> }) {
  return (
    <div className="small task-cal-people">
      <b>
        בסגל: {people.connected} מתוך {people.total} - המשימות שלהם נכנסות ליומן
      </b>
      {people.missing.length > 0 && <div className="muted">עוד לא התחברו: {people.missing.join(', ')}. כל אחד מתחבר פעם אחת מ"המשימות שלי" - Google לא מאפשר לחבר יומן של מישהו אחר בשבילו.</div>}
    </div>
  );
}

/**
 * On "המשימות שלי": not connected yet - a word to connect, once; back from Google's sign-in, what happened. Put off
 * for two weeks at a tap.
 */
export function TaskCalendarNudge() {
  const g = useGoogleCalendar();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [later, setLater] = useState(putOffNow);
  // back from Google's sign-in: said once, the address left clean
  useEffect(() => {
    const result = params.get('gcal');
    if (!result) return;
    const said = GCAL_RESULTS[result] ?? GCAL_RESULTS.failed;
    toast({ title: said[0], body: result === 'connected' ? 'המשימות הפתוחות שלך נכנסות עכשיו ליומן Google, ויתעדכנו שם מעצמן.' : said[1], tone: result === 'connected' ? 'green' : result === 'cancelled' ? 'gray' : 'red' });
    emitLocalChange('google');
    const next = new URLSearchParams(params);
    next.delete('gcal');
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as the page opens with it
  }, []);
  const s = g.data;
  if (IS_DEMO || later || !s || !s.available || s.connected || !s.taskEvents?.on) return null;
  return (
    <div className="card card-pad row wrap setup-nudge task-cal-nudge">
      <Icon name="calendar" />
      <div className="grow">
        <div className="strong">{s.reconnect ? 'המשימות שלך הפסיקו להתעדכן ביומן Google' : 'המשימות שלך - ישירות ביומן Google'}</div>
        <div className="small muted">{s.reconnect ? 'ההרשאה ל-Google בוטלה. מתחברים שוב, והן חוזרות להתעדכן שם מעצמן.' : 'חיבור חד-פעמי, וכל משימה פתוחה שלך תופיע ביומן בשעת הדד-ליין - ותתעדכן או תרד משם מעצמה.'}</div>
      </div>
      <div className="setup-nudge-actions">
        <button className="btn btn-primary" onClick={() => void connectGoogleCalendar('/my')}>
          {s.reconnect ? 'התחברות מחדש' : 'חיבור ל-Google'}
        </button>
        <button
          className="btn btn-ghost"
          onClick={() => {
            putOff();
            setLater(true);
          }}
        >
          לא עכשיו
        </button>
      </div>
    </div>
  );
}
