import { courseFileInUse } from './parallel';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import express, { Router, type Request } from 'express';
import { z } from 'zod';
import { isOpenStatus, ROLES } from '../../shared/constants';
import { addDays, dayRange, isDateKey, localDateKey } from '../../shared/dates';
import { GOOGLE_COLOR_IDS } from '../../shared/calendarLayers';
import type { GoogleRequest, Task } from '../../shared/types';
import {
  clearSessionCookie,
  createSession,
  createUser,
  destroySession,
  dummyHash,
  endOtherSessions,
  getUserRow,
  hashPassword,
  loginFailed,
  loginSucceeded,
  loginThrottle,
  requireAuth,
  requireCommander,
  sessionToken,
  setSessionCookie,
  toUser,
  verifyPassword,
  NAME_LIMIT,
  CODE_LIMIT,
  type UserRow,
  SIGNS_IN,
  PEOPLE_ORDER,
} from './auth';
import { badRequest, clock, config, forbidden, getSettings, HttpError, notFound, nowIso, patchSchema, tz, updateSettings } from './core';
import { currentSlot, db } from './db';
import { getFile, putFile, removeFile, sendStoredFile, uploadName } from './files';
import { changed, FINISHED, logActivity, taskChanges, NOTIFICATION_ROWS, notificationsChanged, notify, snoozeNotification, toNotification, unreadCount } from './journal';
import { deleteRule, listRules, saveRule } from './recurring';
import { setPlansCr, setPlansReviewed } from './plansReviewed';
import { panelAhead, panelData } from './panel';
import { briefing, dashboard, dayEnd, lookAhead, myTasks, search, staffPage, team, weeklyReport } from './reports';
import { streamHandler } from './realtime';
import { v3Router } from './api3';
import { gcalRouter } from './gcalApi';
import { driveCallback, takpatzRouter } from './takpatzRoutes';
import { placeTaskSlots, setSlotTarget, slotTarget } from './taskSlots';
import { calendarStatus, connectFailure, connectUrl, disconnect, eventGoogle, finishConnect, googleOfMany, setCourseTarget, signInWaiting, setEventTarget, syncAfterChange, syncGoogle, takeCalendarRequest } from './gcalSync';
import { newPassword } from './netguard';
import { completeSignIn, disable, enable, issueTicket, recoveryLeft, regenerateRecovery, startSetup, turnOff } from './twofactor';
import { shareTarget } from './alignment';
import { setCourseCookie, viewingName } from './courses';
import { coursesFor, inSlot, newcomerIds } from './parallel';
import {
  addCalendarSource,
  addPlanCalendar,
  addPlanCalendarFromSource,
  applyCalendarWeeks,
  calendarFeed,
  externalEvents,
  listCalendarSources,
  listPlanCalendars,
  previewCalendarWeeks,
  removeCalendarSource,
  setCalendarSourceColor,
  removePlanCalendar,
  scheduleIcs,
  userForFeedToken,
  weeksCalendarUrl,
} from './calendar';
import { googleClientId, googleSignInEnabled, verifyGoogleIdToken } from './google';
import {
  busyOn,
  calendarSettings,
  cancelEvent,
  canManageEvent,
  createEvent,
  deleteEvent,
  eventDetail,
  listEventsFor,
  listTrash,
  purgeEvent,
  respondEvent,
  restoreEvent,
  RESPONSES,
  saveCalendarSettings,
  searchEvents,
  shiftEventTasks,
  untrashEvent,
  updateEvent,
  SERIES_SCOPES,
  type SeriesScope,
} from './schedule';

/** one event of a series, it and the later ones, or all of it (anything else: the one) */
const seriesScope = (v: unknown): SeriesScope => ((SERIES_SCOPES as readonly unknown[]).includes(v) ? (v as SeriesScope) : 'one');
import { subscriptionCounts } from './push';
import { requireAbility } from './abilities';
import { staffGroups } from './staffGroups';
import { canEdit, canView, getTaskRow, isCommander, mustTaskRow, visibleTasks } from './taskRepo';
import {
  isoDateTime,
  addDependency,
  answerTask,
  addUpdate,
  attachToTask,
  createRequest,
  createTasks,
  decideRequest,
  deleteTask,
  groupProgress,
  listActivity,
  listRequests,
  removeDependency,
  respondOverdue,
  subtasksOf,
  taskDetail,
  transition,
  updateTask,
  updateTaskEverywhere,
} from './taskService';
import { applyTemplate, deleteTemplate, getTemplate, listTemplates, saveTemplate } from './templates';
import { matchesSearch } from '../../shared/search';
import { STAFF_ABILITIES } from '../../shared/permissions';
import {
  addLesson,
  approveWeek,
  closeCheck,
  closeWeek,
  createWeek,
  deleteLesson,
  deleteWeek,
  generateWeeks,
  getWeek,
  listWeeks,
  listCourseWeeks,
  openWeek,
  renumberPlan,
  renumberWeeks,
  updateWeek,
  weekDetail,
} from './weeks';
import { createTrack, deleteTrack, getTrack, listTracks, trackWithPrevious, updateTrack } from './tracks';
import { trackLeadHistory } from './trackLeads';
import { rosterSheetStatus, setRosterSheetLink, updateRosterSheetNow } from './rosterSheet';
import { disconnectGradeSheet, finishSheetConnect, gradeSheetConnectUrl, gradeSheetStatus, setGradeSheetLink, sheetRequestWaiting, takeSheetRequest } from './gradeSheet';

import { publicOrigin as origin } from './publicOrigin';
import { setTaskCalendar, syncTaskEvents, taskGoogleStatus, taskSyncWanted } from './taskGoogle';
/** an event as the screen reads it, with its copy in Google */
const detailOf = (actor: UserRow, eid: number) => ({ ...eventDetail(actor, eid), google: eventGoogle(eid) });
/** the Google calendar chosen with an event: undefined - none said; null or '' - none; else its id */
const googleChoice = (body: unknown): string | null | undefined => {
  const v = (body as { googleCalendarId?: unknown } | null)?.googleCalendarId;
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  if (typeof v !== 'string' || v.length > 300) throw badRequest('יומן Google לא תקין');
  return v;
};

const id = (v: unknown): number => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw badRequest('מזהה לא תקין');
  return n;
};
const me = (req: Request): UserRow => req.user!;
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length ? v : undefined);


/** two texts compared in a time that does not tell how much of them matched */
const sameText = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

/** the most Google sign-in requests kept: the newest; an old one nobody answered gives way */
const GOOGLE_REQUESTS_KEPT = 30;

/** A Google account not in the list tried to sign in: kept for the commander, once per account. */
function noteGoogleRequest(email: string, name: string): void {
  const now = nowIso();
  db().run(
    'INSERT INTO google_requests(email, name, first_at, last_at) VALUES (?, ?, ?, ?) ON CONFLICT(email) DO UPDATE SET name = excluded.name, last_at = excluded.last_at, tries = tries + 1',
    email,
    name.trim().slice(0, 80),
    now,
    now,
  );
  db().run('DELETE FROM google_requests WHERE email NOT IN (SELECT email FROM google_requests ORDER BY last_at DESC LIMIT ?)', GOOGLE_REQUESTS_KEPT);
  changed('users');
}

/** the Google Calendar state for this person - with their personal calendar for the tasks others give */
async function googleStatus(u: UserRow) {
  return { ...(await calendarStatus(u)), tasks: slotTarget(u.id), taskEvents: await taskGoogleStatus(u) };
}

export function apiRouter(): Router {
  const r = Router();

  // a request that changed tasks: each connected person's Google Calendar follows them before the answer goes
  // (taskGoogle.ts - a few seconds at most; what is left goes with the next one)
  r.use((req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    const mark = taskChanges();
    const json = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (taskChanges() === mark || !taskSyncWanted()) return json(body);
      void syncTaskEvents(origin(req))
        .catch((e) => console.error('[task calendar]', e))
        .finally(() => json(body));
      return res;
    }) as typeof res.json;
    next();
  });

  // ---------------- public & auth ----------------

  // the daily scheduled call (vercel-output.mjs): on the serverless deployment nothing runs between visits, so
  // this wakes the server each morning - the brief, the reminders and what is due run as on any visit (cloud.ts)
  r.get('/cron/daily', (req, res) => {
    // when the deployment has a secret for it, only the platform's own call is answered (no secret: a call does
    // nothing a visit to any page does not)
    const secret = process.env.CRON_SECRET ?? '';
    if (secret && !sameText(req.headers.authorization ?? '', `Bearer ${secret}`)) throw new HttpError(401, 'לא מורשה');
    res.json({ ok: true });
  });

  r.get('/public/info', (_req, res) => {
    const s = getSettings();
    const users = db().get<{ n: number }>('SELECT count(*) AS n FROM users')!.n;
    res.json({
      courseName: s.courseName,
      courseSymbol: s.courseSymbol,
      needsSetup: users === 0,
      googleClientId: googleSignInEnabled() ? googleClientId() : null,
      // the serverless deployment has no long-lived connections: the app asks for changes instead
      realtime: process.env.KKS_REALTIME === 'poll' ? 'poll' : 'stream',
    });
  });

  // a screen that failed to draw in someone's browser: written to the server log so it can be fixed
  let clientErrors = { minute: 0, count: 0 };
  r.post('/client-error', (req, res) => {
    const e = z.object({ path: z.string().max(300), message: z.string().max(500), stack: z.string().max(2000).optional() }).parse(req.body);
    const minute = Math.floor(Date.now() / 60_000);
    if (clientErrors.minute !== minute) clientErrors = { minute, count: 0 };
    // anyone can send this: control characters are taken out so a line in the log cannot be faked
    const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ');
    if (++clientErrors.count <= 20) console.error(`[client] ${clean(e.path)}: ${clean(e.message)}\n${clean(e.stack ?? '')}`);
    res.json({ ok: true });
  });

  // the schedule and one's own open tasks for calendar apps: Google Calendar subscribes to this link, and the token in it is the permission
  r.get('/ics/:file', (req, res) => {
    const user = userForFeedToken(String(req.params.file).replace(/\.ics$/, ''));
    if (!user) throw notFound('הקישור ליומן אינו בתוקף');
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'inline; filename="schedule.ics"');
    res.send(scheduleIcs(origin(req), user));
  });

  const setupSchema = z.object({
    courseName: z.string().trim().min(1).max(120),
    courseSymbol: z.string().trim().max(12).optional(),
    username: z.string().trim().min(2).max(40),
    password: newPassword,
    displayName: z.string().trim().min(1).max(80),
  });
  r.post('/setup', (req, res) => {
    const input = setupSchema.parse(req.body);
    const created = db().tx(() => {
      if (db().get<{ n: number }>('SELECT count(*) AS n FROM users')!.n > 0) throw forbidden('המערכת כבר הוקמה');
      updateSettings({ courseName: input.courseName, courseSymbol: input.courseSymbol || input.courseName.slice(0, 6) });
      return createUser({ username: input.username, password: input.password, displayName: input.displayName, title: 'מפקד הקורס', role: 'commander' });
    });
    setSessionCookie(res, createSession(created));
    setCourseCookie(res, null);
    res.json({ user: toUser(getUserRow(created)!) });
  });

  r.post('/auth/login', (req, res) => {
    const { username, password } = z.object({ username: z.string().trim().min(1).max(120), password: z.string().min(1).max(500) }).parse(req.body);
    const key = `${req.ip}|${username.toLowerCase()}`;
    const nameKey = `name|${username.toLowerCase()}`; // the same name tried from many addresses
    loginThrottle(key);
    loginThrottle(nameKey, NAME_LIMIT);
    const u = db().get<UserRow>(`SELECT * FROM users WHERE username = ? AND ${SIGNS_IN}`, username);
    let valid = false;
    if (u) valid = verifyPassword(password, u.password_hash);
    else verifyPassword(password, dummyHash()); // a name that does not exist takes as long as a wrong password
    if (!u || !valid) {
      loginFailed(key);
      loginFailed(nameKey, NAME_LIMIT);
      throw new HttpError(401, 'שם משתמש או סיסמה שגויים');
    }
    loginSucceeded(key);
    loginSucceeded(nameKey);
    // a password from before today's rules that does not meet them: a new one is asked for right away
    if (!newPassword.safeParse(password).success && !u.must_change_password) db().run('UPDATE users SET must_change_password = 1 WHERE id = ?', u.id);
    // two-step sign-in: the password only earns the code step
    if (u.totp_secret) return res.json({ twoFactor: true, ticket: issueTicket(u.id) });
    setSessionCookie(res, createSession(u.id));
    setCourseCookie(res, null);
    res.json({ user: toUser(u) });
  });

  r.post('/auth/google', async (req, res) => {
    const { credential } = z.object({ credential: z.string().min(20).max(5000) }).parse(req.body);
    const key = `${req.ip}|google`;
    loginThrottle(key);
    let identity;
    try {
      identity = await verifyGoogleIdToken(credential);
    } catch (e) {
      loginFailed(key);
      throw e;
    }
    const u = db().get<UserRow>(`SELECT * FROM users WHERE email = ? AND ${SIGNS_IN}`, identity.email);
    if (!u) {
      loginFailed(key);
      // not in the list yet: the commander sees the request in the settings and adds them in a tap
      // (a user turned off is not a request - the commander turned them off)
      const off = db().get('SELECT 1 FROM users WHERE email = ?', identity.email);
      if (!off) noteGoogleRequest(identity.email, identity.name);
      throw new HttpError(403, off ? `החשבון ${identity.email} הושבת. פנה למפקד הקורס.` : `החשבון ${identity.email} עוד לא מוגדר במערכת. הבקשה נשלחה למפקד הקורס - אחרי שיאשר, אפשר להיכנס.`);
    }
    loginSucceeded(key);
    db().run('UPDATE users SET google_at = ? WHERE id = ?', nowIso(), u.id);
    if (u.totp_secret) return res.json({ twoFactor: true, ticket: issueTicket(u.id) });
    setSessionCookie(res, createSession(u.id));
    setCourseCookie(res, null);
    res.json({ user: toUser(u) });
  });

  // the code from the authenticator app (or a backup code) after the password
  r.post('/auth/2fa/verify', (req, res) => {
    const key = `${req.ip}|2fa`;
    loginThrottle(key, CODE_LIMIT);
    try {
      const { user, token } = completeSignIn(req.body);
      loginSucceeded(key);
      setSessionCookie(res, token);
      setCourseCookie(res, null);
      res.json({ user: toUser(user) });
    } catch (e) {
      if (e instanceof HttpError && e.status === 401) loginFailed(key, CODE_LIMIT);
      throw e;
    }
  });

  r.post('/auth/logout', (req, res) => {
    const token = sessionToken(req);
    if (token) destroySession(token);
    clearSessionCookie(res);
    setCourseCookie(res, null);
    res.json({ ok: true });
  });

  // WhatsApp's "share" into the app (alignment.ts): signed in or not, it ends on the page
  // the body is read only for someone signed in: a stranger cannot make the server hold large uploads
  r.post('/share-target', (req, res, next) => (req.user ? next() : res.redirect(303, '/alignment?share=login')), express.raw({ type: () => true, limit: `${config.maxUploadMb}mb` }), shareTarget);

  // Google's sign-in comes back here - for saving a takpatz to Drive, or for connecting Google Calendar (the
  // same return address, so the Google client needs no other); each checks who is signed in itself
  r.get('/google/drive/callback', (req, res, next) => {
    const state = String((req.query as Record<string, unknown>).state ?? '');
    // started a moment ago on another copy of the server: this one reads the newest data first (cloud.ts runs
    // a "not found" again on it) before saying the sign-in expired
    if (req.headers['x-kks-fresh'] === '0' && !signInWaiting(state) && !sheetRequestWaiting(state)) return next(notFound('החיבור ל-Google לא נמצא'));
    // the course's grade sheet (gradeSheet.ts): back to the staff's checklist, with how it went
    const sheet = takeSheetRequest(state);
    if (sheet) {
      void (async () => {
        const q = req.query as Record<string, string | undefined>;
        // started from the שבצ״ק table (rosterSheet.ts): back to it
        const back = (result: string) => res.redirect(303, sheet.back === 'roster' ? `/overview?roster=${result}` : `/staff-checks?sheet=${result}`);
        if (!req.user || req.user.id !== sheet.userId) return back('denied');
        if (q.error || !q.code) return back('cancelled');
        try {
          back(await finishSheetConnect(sheet.userId, String(q.code), sheet.verifier, origin(req)));
        } catch (e) {
          console.error('grade sheet connect failed:', (e as Error).message);
          back('failed');
        }
      })().catch(next);
      return;
    }
    const cal = takeCalendarRequest(state);
    if (!cal) return void driveCallback(req, res).catch(next);
    void (async () => {
      const q = req.query as Record<string, string | undefined>;
      const back = (result: string) => res.redirect(303, `${cal.back}${cal.back.includes('?') ? '&' : '?'}gcal=${result}`);
      if (!req.user || req.user.id !== cal.userId) return back('denied');
      if (q.error || !q.code) return back('cancelled');
      try {
        await finishConnect(cal.userId, String(q.code), cal.verifier, origin(req));
        // their open tasks go into their calendar at once (taskGoogle.ts) - what is left, on the next passes
        await syncTaskEvents(origin(req), 6000, 25).catch((e) => console.error('[task calendar]', e));
        back('connected');
      } catch (e) {
        console.error('google calendar connect failed:', (e as Error).message);
        back(connectFailure((e as Error).message));
      }
    })().catch(next);
  });

  r.use(requireAuth);

  r.get('/auth/me', (req, res) => {
    const unread = unreadCount(me(req).id);
    // a course opened beside the current one: which, and the one chosen (its settings: its name, its dates)
    const parallel = coursesFor(req);
    let settings = getSettings();
    if (parallel.slot) {
      try {
        settings = inSlot(parallel.slot.id, getSettings);
      } catch (e) {
        console.error('[parallel] could not open the course', parallel.slot.id, e);
      }
    }
    res.json({
      user: { ...toUser(me(req)), twoFactor: !!me(req).totp_secret },
      settings,
      ...(parallel.slots.length ? { parallel } : {}),
      unread,
      serverTime: nowIso(),
      mustChangePassword: !!me(req).must_change_password,
      course: viewingName(req),
      recoveryLeft: me(req).totp_secret ? recoveryLeft(me(req).id) : null,
    });
  });

  // ---------------- two-step sign-in (twofactor.ts) ----------------

  r.post('/auth/2fa/setup', (req, res) => res.json(startSetup(me(req), req.body)));
  r.post('/auth/2fa/enable', (req, res) => {
    const out = enable(me(req), req.body, sessionToken(req));
    changed('users');
    res.json(out);
  });
  r.post('/auth/2fa/disable', (req, res) => {
    disable(me(req), req.body);
    changed('users');
    res.json({ ok: true });
  });
  r.post('/auth/2fa/recovery', (req, res) => res.json(regenerateRecovery(me(req), req.body)));

  r.post('/auth/password', (req, res) => {
    const { current, next } = z
      .object({ current: z.string().min(1), next: newPassword })
      .parse(req.body);
    // the current password is guessed no faster here than at sign-in
    const key = `password|${me(req).id}`;
    loginThrottle(key);
    if (!verifyPassword(current, me(req).password_hash)) {
      loginFailed(key);
      throw badRequest('הסיסמה הנוכחית שגויה');
    }
    loginSucceeded(key);
    db().run('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?', hashPassword(next), me(req).id);
    // whoever knew the old password is signed out on their devices; this one stays in
    const others = endOtherSessions(me(req).id, sessionToken(req));
    res.json({ ok: true, others });
  });

  // first sign-in with a password someone else chose: pick a personal one. Signing in with
  // that password just now is the proof, so the current one is not asked again.
  r.post('/auth/password/first', (req, res) => {
    const u = me(req);
    if (!u.must_change_password) throw badRequest('הסיסמה כבר אישית');
    const { next } = z.object({ next: newPassword }).parse(req.body);
    if (verifyPassword(next, u.password_hash)) throw badRequest('בחרו סיסמה שונה מהסיסמה שקיבלתם');
    db().run('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?', hashPassword(next), u.id);
    endOtherSessions(u.id, sessionToken(req));
    res.json({ ok: true });
  });

  r.get('/auth/sessions', (req, res) => {
    const n = db().get<{ n: number }>('SELECT count(*) AS n FROM sessions WHERE user_id = ? AND expires_at > ?', me(req).id, nowIso())!.n;
    res.json({ others: Math.max(0, n - 1) });
  });

  r.post('/auth/sessions/end-others', (req, res) => {
    res.json({ others: endOtherSessions(me(req).id, sessionToken(req)) });
  });

  r.get('/stream', streamHandler);

  // ---------------- users & settings ----------------

  r.get('/users', (req, res) => {
    const all = req.query.all === '1' && isCommander(me(req));
    const rows = db().all<UserRow>(`SELECT * FROM users ${all ? '' : 'WHERE active = 1'} ORDER BY ${PEOPLE_ORDER}`);
    // who has two-step sign-in, and on how many devices phone notifications: the commander's business only
    if (!isCommander(me(req))) return void res.json(rows.map(toUser));
    const devices = subscriptionCounts();
    const waiting = new Set(newcomerIds());
    res.json(rows.map((r) => ({ ...toUser(r), ...(waiting.has(r.id) ? { nextCourse: true } : {}), twoFactor: !!r.totp_secret, pushDevices: devices.get(r.id) ?? 0, googleAt: r.google_at ?? null })));
  });

  // Google accounts that tried to sign in and are not in the list yet
  r.get('/users/google-requests', requireCommander, (_req, res) => {
    const rows = db().all<{ email: string; name: string; first_at: string; last_at: string; tries: number }>('SELECT * FROM google_requests ORDER BY last_at DESC');
    res.json(rows.map((g): GoogleRequest => ({ email: g.email, name: g.name, firstAt: g.first_at, lastAt: g.last_at, tries: g.tries })));
  });
  r.delete('/users/google-requests/:email', requireCommander, (req, res) => {
    db().run('DELETE FROM google_requests WHERE email = ?', String(req.params.email).toLowerCase());
    changed('users');
    res.json({ ok: true });
  });

  const userSchema = z.object({
    username: z.string().trim().min(2, 'שם משתמש קצר מדי').max(40).regex(/^[\w.\-@]+$/, 'שם משתמש באותיות לועזיות, ספרות ו-._-'),
    password: newPassword,
    displayName: z.string().trim().min(1, 'חובה למלא שם').max(80),
    title: z.string().trim().max(80).optional().default(''),
    role: z.enum(ROLES),
    phone: z.string().trim().max(30).optional().default(''),
    email: z.string().trim().email('כתובת מייל לא תקינה').max(120).optional().or(z.literal('')),
  });

  r.post('/users', requireCommander, (req, res) => {
    // someone who signs in with Google needs no password: without one, a random one no one knows (the
    // commander can set one later)
    const body = { ...(req.body as Record<string, unknown>) };
    const googleOnly = !body.password && typeof body.email === 'string' && !!body.email.trim();
    if (googleOnly) body.password = `${randomBytes(18).toString('base64url')}A1`;
    const input = userSchema.parse(body);
    if (db().get('SELECT 1 FROM users WHERE username = ?', input.username)) throw badRequest('שם המשתמש תפוס');
    if (input.email && db().get('SELECT 1 FROM users WHERE email = ?', input.email.toLowerCase())) throw badRequest('כתובת המייל כבר משויכת למשתמש אחר');
    const newId = createUser({ ...input, mustChangePassword: !googleOnly });
    if (input.email) db().run('DELETE FROM google_requests WHERE email = ?', input.email.toLowerCase());
    changed('users');
    res.json(toUser(getUserRow(newId)!));
  });

  // my own calendar settings, as Google's: the reminder an event left as it is gives me (null: none)
  r.get('/me/calendar', (req, res) => res.json(calendarSettings(me(req).id)));
  r.patch('/me/calendar', (req, res) => res.json(saveCalendarSettings(me(req).id, req.body)));

  // my own phone and email, for the directory (the rest of a user is the commander's)
  r.patch('/me/contact', (req, res) => {
    const p = z
      .object({
        phone: z.string().trim().max(30).optional(),
        email: z.string().trim().email('כתובת מייל לא תקינה').max(120).optional().or(z.literal('')),
      })
      .parse(req.body);
    if (p.phone !== undefined) db().run('UPDATE users SET phone = ? WHERE id = ?', p.phone, me(req).id);
    if (p.email !== undefined) {
      const email = p.email.toLowerCase() || null; // cleared: none
      if (email && db().get('SELECT 1 FROM users WHERE email = ? AND id <> ?', email, me(req).id)) throw badRequest('כתובת המייל כבר משויכת למשתמש אחר');
      db().run('UPDATE users SET email = ? WHERE id = ?', email, me(req).id);
    }
    changed('users');
    res.json(toUser(getUserRow(me(req).id)!));
  });

  r.patch('/users/:id', requireCommander, (req, res) => {
    const uid = id(req.params.id);
    const cur = getUserRow(uid);
    if (!cur) throw notFound('המשתמש לא נמצא');
    const p = patchSchema(userSchema).extend({ active: z.boolean().optional(), resetTwoFactor: z.literal(true).optional(), assignsFreely: z.boolean().optional() }).parse(req.body);
    if (p.resetTwoFactor && uid === me(req).id) throw badRequest('את האימות הדו-שלבי שלך מבטלים בהגדרות, עם קוד מהאפליקציה');
    const willBeCommander = (p.role ?? cur.role) === 'commander' && (p.active ?? !!cur.active);
    if (cur.role === 'commander' && cur.active && !willBeCommander) {
      const others = db().get<{ n: number }>("SELECT count(*) AS n FROM users WHERE role = 'commander' AND active = 1 AND id <> ?", uid)!.n;
      if (others === 0) throw badRequest('חייב להישאר לפחות מפקד קורס פעיל אחד');
    }
    if (p.username && p.username.toLowerCase() !== cur.username.toLowerCase() && db().get('SELECT 1 FROM users WHERE username = ?', p.username)) {
      throw badRequest('שם המשתמש תפוס');
    }
    const email = p.email === undefined ? cur.email : p.email ? p.email.toLowerCase() : null;
    if (email && email !== cur.email && db().get('SELECT 1 FROM users WHERE email = ? AND id <> ?', email, uid)) {
      throw badRequest('כתובת המייל כבר משויכת למשתמש אחר');
    }
    db().run(
      'UPDATE users SET username = ?, display_name = ?, title = ?, role = ?, phone = ?, email = ?, active = ? WHERE id = ?',
      p.username ?? cur.username,
      p.displayName ?? cur.display_name,
      p.title ?? cur.title,
      p.role ?? cur.role,
      p.phone ?? cur.phone,
      email,
      p.active === undefined ? cur.active : p.active ? 1 : 0,
      uid,
    );
    if (p.assignsFreely !== undefined) db().run('UPDATE users SET assigns_freely = ? WHERE id = ?', p.assignsFreely ? 1 : 0, uid);
    if (email) db().run('DELETE FROM google_requests WHERE email = ?', email);
    if (p.password) {
      db().run('UPDATE users SET password_hash = ?, must_change_password = ? WHERE id = ?', hashPassword(p.password), uid === me(req).id ? 0 : 1, uid);
      db().run('DELETE FROM sessions WHERE user_id = ? ', uid);
    }
    if (p.active === false) db().run('DELETE FROM sessions WHERE user_id = ?', uid);
    if (p.active !== undefined) db().run('DELETE FROM course_staff_out WHERE user_id = ?', uid);
    // a lost phone: two-step sign-in off, to be set up again (not for oneself - that needs the code).
    // The person is told, so a reset they did not ask for does not go unnoticed.
    if (p.resetTwoFactor && cur.totp_secret) {
      turnOff(uid);
      notify(
        [uid],
        {
          type: 'security',
          category: 'exception',
          title: 'האימות הדו-שלבי שלך בוטל',
          body: `${me(req).display_name} ביטל את האימות הדו-שלבי בחשבון שלך. עד שתפעילו אותו מחדש, הכניסה היא בסיסמה בלבד. אם לא ביקשתם את זה - פנו אליו והחליפו סיסמה.`,
          link: '/settings#security',
        },
        me(req).id,
      );
    }
    changed('users', 'tasks');
    res.json(toUser(getUserRow(uid)!));
  });

  r.get('/settings', (_req, res) => res.json(getSettings()));
  // the groups tasks go to together, with who is in each now (staffGroups.ts)
  r.get('/staff-groups', (_req, res) => res.json(staffGroups()));

  const settingsSchema = z
    .object({
      courseName: z.string().trim().min(1).max(120),
      courseSymbol: z.string().trim().max(12),
      startDate: z.string().refine(isDateKey).nullable(),
      endDate: z.string().refine(isDateKey).nullable(),
      timezone: z.string().refine((t) => {
        try {
          new Intl.DateTimeFormat('en', { timeZone: t });
          return true;
        } catch {
          return false;
        }
      }, 'אזור זמן לא תקין'),
      staleDays: z.number().int().min(0).max(30),
      defaultDeadlineTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      overloadThreshold: z.number().int().min(1).max(200),
      readinessWarnThreshold: z.number().int().min(0).max(100),
      docClassification: z.string().trim().max(40),
      docHeader: z.string().trim().max(400),
      domains: z.array(z.string().trim().min(1).max(60)).min(1).max(40),
      staffGroups: z
        .array(
          z.object({
            id: z.string().trim().min(1).max(40),
            name: z.string().trim().min(1, 'לקבוצה צריך שם').max(40),
            rule: z.enum(['staff', 'teamCommanders', 'custom']),
            memberIds: z.array(z.number().int().positive()).max(200),
          }),
        )
        .max(20)
        .refine((gs) => new Set(gs.map((g) => g.id)).size === gs.length && new Set(gs.map((g) => g.name)).size === gs.length, 'יש שתי קבוצות באותו שם'),
      staffPermissions: z.partialRecord(z.enum(STAFF_ABILITIES), z.boolean()),
      entryCamp: z.string().trim().max(80),
      entryUnit: z.string().trim().max(80),
      experienceTrackers: z.array(z.number().int().positive()).max(30),
      activityFileOwners: z.array(z.number().int().positive()).max(10),
      gradeEditors: z.array(z.number().int().positive()).max(10),
      takpatzManagers: z.array(z.number().int().positive()).max(10),
    })
    .partial();

  r.patch('/settings', requireCommander, (req, res) => {
    const patch = settingsSchema.parse(req.body);
    const s = updateSettings(patch);
    changed('settings');
    if (patch.startDate !== undefined || patch.endDate !== undefined) changed('weeks', 'plans', 'weekly');
    res.json(s);
  });

  // ---------------- tasks ----------------

  r.get('/tasks', (req, res) => {
    const u = me(req);
    const q = req.query;
    let list = visibleTasks(u);
    const today = localDateKey(clock.now(), tz());
    const [dayStart, dayEnd] = dayRange(today, tz()).map((d) => d.getTime());
    const ownerF = str(q.owner);
    if (ownerF) {
      const oid = ownerF === 'me' ? u.id : Number(ownerF);
      list = list.filter((t) => t.ownerId === oid || t.participantIds.includes(oid));
    }
    const weekF = str(q.week);
    if (weekF) list = list.filter((t) => (weekF === 'none' ? t.weekId === null : t.weekId === Number(weekF)));
    const trackF = str(q.track);
    if (trackF) list = list.filter((t) => (trackF === 'none' ? t.trackId === null : t.trackId === Number(trackF)));
    const domainF = str(q.domain);
    if (domainF) list = list.filter((t) => t.domain === domainF);
    const statusF = str(q.status);
    if (statusF) {
      const set = new Set(statusF.split(','));
      list = list.filter((t) => set.has(t.status) || (set.has('overdue') && t.overdue));
    }
    const prioF = str(q.priority);
    if (prioF) {
      const set = new Set(prioF.split(','));
      list = list.filter((t) => set.has(t.priority));
    }
    const createdByF = str(q.createdBy);
    if (createdByF) list = list.filter((t) => t.createdBy === Number(createdByF));
    const eventF = str(q.event);
    if (eventF) list = list.filter((t) => t.eventId === Number(eventF));
    const parentF = str(q.parent);
    if (parentF) list = list.filter((t) => (parentF === 'none' ? t.parentId === null : t.parentId === Number(parentF)));
    const recurringF = str(q.recurring);
    if (recurringF === '0') list = list.filter((t) => !t.recurringRuleId);
    const scope = str(q.scope);
    // entered ahead (a start date not yet come): their own list - not yet open, late or due for anyone
    if (scope && scope !== 'scheduled' && scope !== 'done') list = list.filter((t) => !t.scheduled);
    switch (scope) {
      case 'scheduled':
        list = list.filter((t) => t.scheduled).sort((a, b) => (a.startDate ?? '').localeCompare(b.startDate ?? '') || a.deadline.localeCompare(b.deadline));
        break;
      case 'open':
        list = list.filter((t) => isOpenStatus(t.status));
        break;
      case 'overdue':
        list = list.filter((t) => t.overdue);
        break;
      case 'today':
        list = list.filter((t) => isOpenStatus(t.status) && Date.parse(t.deadline) >= dayStart && Date.parse(t.deadline) < dayEnd);
        break;
      case 'week': {
        const end = dayRange(addDays(today, 7), tz())[1].getTime();
        list = list.filter((t) => isOpenStatus(t.status) && Date.parse(t.deadline) < end);
        break;
      }
      case 'attention':
        list = list.filter((t) => isOpenStatus(t.status) && (t.needsCommander || t.overdue || t.status === 'waiting' || t.status === 'pending_approval'));
        break;
      case 'done':
        list = list.filter((t) => t.status === 'done');
        break;
    }
    const text = str(q.q);
    if (text) list = list.filter((t) => matchesSearch(text, t.title, t.description, t.domain, t.weekName, t.ownerName));
    if (q.hideClosed === '1') list = list.filter((t) => isOpenStatus(t.status));
    // deadlines between two days, by the course's time zone (the calendar views of the schedule)
    if (isDateKey(q.from) && isDateKey(q.to)) {
      const [from, to, zone] = [q.from, q.to, tz()];
      list = list.filter((t) => {
        const d = localDateKey(t.deadline, zone);
        return d >= from && d <= to;
      });
    }
    res.json(list);
  });

  r.post('/tasks', async (req, res) => {
    const ids = createTasks(me(req), req.body);
    // given to someone else: its time to work on it, in their calendar (when they chose one)
    await placeTaskSlots();
    res.json({ ids });
  });

  r.get('/tasks/:id', (req, res) => res.json(taskDetail(me(req), id(req.params.id))));
  // all of a task's subtasks one may see (the tasks list, where they fold under it, is filtered)
  r.get('/tasks/:id/subtasks', (req, res) => res.json(subtasksOf(me(req), id(req.params.id))));

  // allCopies: a task given to several people is edited for all of them (its creator or the commander)
  r.patch('/tasks/:id', async (req, res) => {
    const { allCopies, ...patch } = (req.body ?? {}) as { allCopies?: unknown } & Record<string, unknown>;
    if (allCopies === true) updateTaskEverywhere(me(req), id(req.params.id), patch);
    else updateTask(me(req), id(req.params.id), patch);
    // passed to someone: its block in their calendar; passed on or cancelled: out of the one it was in
    await placeTaskSlots();
    res.json(taskDetail(me(req), id(req.params.id)));
  });

  r.delete('/tasks/:id', (req, res) => {
    deleteTask(me(req), id(req.params.id));
    res.json({ ok: true });
  });

  // attaching people beside the owner ("צרפו אותי", "+ צירוף") and taking them off
  // a task another staff member gave me: taken on, or handed back
  r.post('/tasks/:id/accept', (req, res) => {
    answerTask(me(req), id(req.params.id), true);
    res.json({ ok: true });
  });
  r.post('/tasks/:id/decline', (req, res) => {
    answerTask(me(req), id(req.params.id), false);
    res.json({ ok: true });
  });
  r.post('/tasks/:id/attach', (req, res) => {
    attachToTask(me(req), id(req.params.id), req.body ?? {});
    res.json(taskDetail(me(req), id(req.params.id)));
  });

  r.post('/tasks/:id/transition', (req, res) => {
    transition(me(req), id(req.params.id), req.body);
    res.json(taskDetail(me(req), id(req.params.id)));
  });

  r.post('/tasks/:id/updates', (req, res) => {
    const { body, kind } = z.object({ body: z.string().trim().min(1, 'העדכון ריק').max(5000), kind: z.enum(['comment', 'instruction']).optional() }).parse(req.body);
    addUpdate(me(req), id(req.params.id), body, kind);
    res.json(taskDetail(me(req), id(req.params.id)));
  });

  r.post('/tasks/:id/overdue-response', (req, res) => {
    respondOverdue(me(req), id(req.params.id), req.body);
    res.json(taskDetail(me(req), id(req.params.id)));
  });

  r.post('/tasks/:id/requests', (req, res) => {
    createRequest(me(req), id(req.params.id), req.body);
    res.json(taskDetail(me(req), id(req.params.id)));
  });

  r.post('/tasks/:id/dependencies', (req, res) => {
    const { dependsOnId } = z.object({ dependsOnId: z.number().int().positive() }).parse(req.body);
    addDependency(me(req), id(req.params.id), dependsOnId);
    res.json(taskDetail(me(req), id(req.params.id)));
  });

  r.delete('/tasks/:id/dependencies/:depId', (req, res) => {
    removeDependency(me(req), id(req.params.id), id(req.params.depId));
    res.json(taskDetail(me(req), id(req.params.id)));
  });

  r.get('/groups/:groupId', (req, res) => {
    const g = groupProgress(String(req.params.groupId));
    if (!g.members.length) throw notFound();
    const first = getTaskRow(g.members[0].taskId)!;
    if (!isCommander(me(req)) && first.created_by !== me(req).id) throw forbidden();
    res.json(g);
  });

  // ---------------- attachments ----------------

  const linkBody = z.object({
    url: z.string().trim().url('קישור לא תקין').refine((u) => /^https?:\/\//i.test(u), 'קישור חייב להתחיל ב-http'),
    title: z.string().trim().max(200).optional(),
  });

  const assertTaskAttachable = (u: UserRow, taskId: number) => {
    const t = mustTaskRow(taskId);
    if (!canView(u, t)) throw notFound('המשימה לא נמצאה');
    return t;
  };
  const assertEventAttachable = (u: UserRow, eventId: number) => {
    const e = db().get<{ id: number; date: string; owner_id: number | null; created_by: number | null; title: string; calendar: 'course' | 'personal'; guests_can_modify: number }>(
      'SELECT id, date, owner_id, created_by, title, calendar, guests_can_modify FROM events WHERE id = ? AND deleted_at IS NULL',
      eventId,
    );
    if (!e) throw notFound('הפעילות לא נמצאה');
    if (!canManageEvent(u, e)) throw forbidden();
    return e;
  };

  const addLink = (u: UserRow, target: { taskId?: number; eventId?: number }, body: unknown) => {
    const { url, title } = linkBody.parse(body);
    db().tx(() => {
      db().run(
        "INSERT INTO attachments(task_id, event_id, user_id, kind, title, url, created_at) VALUES (?, ?, ?, 'link', ?, ?, ?)",
        target.taskId ?? null,
        target.eventId ?? null,
        u.id,
        title || url,
        url,
        nowIso(),
      );
      logActivity({ taskId: target.taskId, eventId: target.eventId, userId: u.id, action: 'attachment', text: `${u.display_name} הוסיף קישור: ${title || url}` });
    });
    changed(target.taskId ? 'tasks' : 'events');
  };

  const rawBody = express.raw({ type: () => true, limit: `${config.maxUploadMb}mb` });
  const addFile = async (u: UserRow, target: { taskId?: number; eventId?: number }, req: Request) => {
    const buf = req.body as Buffer;
    if (!Buffer.isBuffer(buf) || buf.length === 0) throw badRequest('הקובץ ריק');
    const name = uploadName(req.headers['x-filename']);
    const stored = randomUUID();
    await putFile(stored, buf);
    const mime = String(req.headers['content-type'] ?? 'application/octet-stream').slice(0, 100);
    db().tx(() => {
      db().run(
        "INSERT INTO attachments(task_id, event_id, user_id, kind, title, url, file_name, mime, size, created_at) VALUES (?, ?, ?, 'file', ?, ?, ?, ?, ?, ?)",
        target.taskId ?? null,
        target.eventId ?? null,
        u.id,
        name,
        stored,
        name,
        mime,
        buf.length,
        nowIso(),
      );
      logActivity({ taskId: target.taskId, eventId: target.eventId, userId: u.id, action: 'attachment', text: `${u.display_name} צירף קובץ: ${name}` });
    });
    changed(target.taskId ? 'tasks' : 'events');
  };

  r.post('/tasks/:id/links', (req, res) => {
    const tid = id(req.params.id);
    assertTaskAttachable(me(req), tid);
    addLink(me(req), { taskId: tid }, req.body);
    res.json(taskDetail(me(req), tid));
  });
  r.post('/tasks/:id/files', rawBody, async (req, res) => {
    const tid = id(req.params.id);
    assertTaskAttachable(me(req), tid);
    await addFile(me(req), { taskId: tid }, req);
    res.json(taskDetail(me(req), tid));
  });
  r.post('/events/:id/links', (req, res) => {
    const eid = id(req.params.id);
    assertEventAttachable(me(req), eid);
    addLink(me(req), { eventId: eid }, req.body);
    res.json(eventDetail(me(req), eid));
  });
  r.post('/events/:id/files', rawBody, async (req, res) => {
    const eid = id(req.params.id);
    assertEventAttachable(me(req), eid);
    await addFile(me(req), { eventId: eid }, req);
    res.json(eventDetail(me(req), eid));
  });

  interface AttRow {
    id: number;
    task_id: number | null;
    event_id: number | null;
    user_id: number | null;
    kind: 'link' | 'file';
    url: string | null;
    file_name: string | null;
    mime: string | null;
    title: string;
  }

  r.get('/files/:id', async (req, res) => {
    const a = db().get<AttRow>('SELECT * FROM attachments WHERE id = ?', id(req.params.id));
    if (!a || a.kind !== 'file' || !a.url) throw notFound();
    if (a.task_id) {
      const t = getTaskRow(a.task_id);
      if (!t || !canView(me(req), t)) throw notFound();
    }
    const data = await getFile(a.url);
    if (!data) throw notFound('הקובץ לא נמצא');
    sendStoredFile(res, data, a.mime, a.file_name);
  });

  r.delete('/attachments/:id', (req, res) => {
    const a = db().get<AttRow>('SELECT * FROM attachments WHERE id = ?', id(req.params.id));
    if (!a) throw notFound();
    const u = me(req);
    let allowed = isCommander(u) || a.user_id === u.id;
    if (!allowed && a.task_id) {
      const t = getTaskRow(a.task_id);
      allowed = !!t && canEdit(u, t);
    }
    if (!allowed) throw forbidden();
    db().tx(() => {
      db().run('DELETE FROM attachments WHERE id = ?', a.id);
      logActivity({ taskId: a.task_id, eventId: a.event_id, userId: u.id, action: 'attachment_removed', text: `${u.display_name} הסיר את "${a.title}"` });
    });
    if (a.kind === 'file' && a.url && !courseFileInUse(a.url)) void removeFile(a.url);
    changed('tasks', 'events');
    res.json({ ok: true });
  });

  // ---------------- requests ----------------

  r.get('/requests', (req, res) => {
    const status = str(req.query.status);
    res.json(status === 'all' ? listRequests(me(req)) : listRequests(me(req), "r.status = 'pending'"));
  });

  r.post('/requests/:id/decide', (req, res) => {
    decideRequest(me(req), id(req.params.id), req.body);
    res.json({ ok: true });
  });

  // ---------------- weeks & lessons ----------------

  r.get('/weeks', (req, res) => res.json(req.query.course === '1' ? listCourseWeeks() : listWeeks()));
  r.post('/weeks', requireAbility('weeks'), (req, res) => res.json(getWeek(createWeek(me(req), req.body))));
  r.post('/weeks/generate', requireAbility('weeks'), (req, res) => {
    generateWeeks(me(req), req.body);
    res.json(listWeeks());
  });
  // course weeks from a Google calendar: preview first, then create / update the chosen ones
  const calendarUrl = z.string().trim().min(8, 'הדביקו את כתובת היומן').max(2000);
  // the weeks whose number is not their dates' in the calendar - and setting them right
  r.get('/weeks/renumber', requireAbility('weeks'), (req, res) => res.json(renumberPlan(req.query.calendar === '1')));
  r.post('/weeks/renumber', requireAbility('weeks'), (req, res) => {
    const { calendar } = z.object({ calendar: z.boolean().optional().default(false) }).parse(req.body ?? {});
    res.json({ updated: renumberWeeks(me(req), calendar) });
  });
  r.get('/weeks/calendar', requireCommander, (_req, res) => res.json({ url: weeksCalendarUrl() }));
  r.post('/weeks/calendar/preview', requireCommander, async (req, res) => {
    res.json(await previewCalendarWeeks(z.object({ url: calendarUrl }).parse(req.body).url));
  });
  r.post('/weeks/calendar/apply', requireCommander, async (req, res) => {
    const dateKey = z.string().refine(isDateKey, 'תאריך לא תקין');
    const body = z
      .object({
        url: calendarUrl,
        items: z
          .array(
            z.object({
              uid: z.string().min(1).max(500),
              name: z.string().trim().min(1).max(80),
              startDate: dateKey,
              endDate: dateKey,
              number: z.number().int().min(0).max(100).nullable(),
              weekId: z.number().int().positive().nullable(),
            }),
          )
          .max(60),
        showInSchedule: z.boolean().optional(),
      })
      .parse(req.body);
    const weeks = applyCalendarWeeks(me(req), body.url, body.items);
    // optionally the calendar's events also appear in the schedule (already connected: nothing to do)
    if (body.showInSchedule) await addCalendarSource(me(req), 'יומן הקורס', body.url).catch(() => undefined);
    res.json(weeks);
  });
  // ---------------- course tracks ----------------
  r.get('/tracks', (_req, res) => res.json(listTracks()));
  r.post('/tracks', requireAbility('tracks'), (req, res) => res.json(getTrack(createTrack(me(req), req.body))));
  // tracks that lost their lead: who led them, as the backups kept it
  r.get('/tracks/lead-history', requireAbility('tracks'), async (_req, res) => res.json(await trackLeadHistory()));
  r.get('/tracks/:id', async (req, res) => res.json(await trackWithPrevious(me(req), id(req.params.id))));
  r.patch('/tracks/:id', (req, res) => {
    updateTrack(me(req), id(req.params.id), req.body);
    res.json(getTrack(id(req.params.id)));
  });
  r.delete('/tracks/:id', requireAbility('tracks'), (req, res) => {
    deleteTrack(me(req), id(req.params.id));
    res.json({ ok: true });
  });

  r.get('/weeks/:id', (req, res) => res.json(weekDetail(me(req), id(req.params.id))));
  r.patch('/weeks/:id', (req, res) => {
    updateWeek(me(req), id(req.params.id), req.body);
    res.json(getWeek(id(req.params.id)));
  });
  r.delete('/weeks/:id', requireCommander, (req, res) => {
    deleteWeek(id(req.params.id));
    res.json({ ok: true });
  });
  r.post('/weeks/:id/open', (req, res) => {
    const ids = openWeek(me(req), id(req.params.id), req.body);
    res.json({ ids });
  });
  r.post('/weeks/:id/approve', requireCommander, (req, res) => {
    approveWeek(me(req), id(req.params.id));
    res.json(getWeek(id(req.params.id)));
  });
  // before the company commander's approval: an experienced מפק"צ's CR of the week's plans
  r.put('/weeks/:id/plans-cr', (req, res) => {
    setPlansCr(me(req), id(req.params.id), req.body);
    res.json(getWeek(id(req.params.id)));
  });
  // "בוצע אישור תוכניות עם המ"פ" on a week, and on a track
  r.put('/weeks/:id/plans-reviewed', (req, res) => {
    setPlansReviewed(me(req), 'week', id(req.params.id), req.body);
    res.json(getWeek(id(req.params.id)));
  });
  r.put('/tracks/:id/plans-reviewed', (req, res) => {
    setPlansReviewed(me(req), 'track', id(req.params.id), req.body);
    res.json({ ok: true });
  });
  r.get('/weeks/:id/close-check', (req, res) => res.json(closeCheck(me(req), id(req.params.id))));
  r.post('/weeks/:id/close', (req, res) => {
    closeWeek(me(req), id(req.params.id), req.body);
    res.json(getWeek(id(req.params.id)));
  });
  r.post('/weeks/:id/lessons', (req, res) => {
    addLesson(me(req), id(req.params.id), req.body);
    res.json(weekDetail(me(req), id(req.params.id)));
  });
  r.delete('/lessons/:id', (req, res) => {
    deleteLesson(me(req), id(req.params.id));
    res.json({ ok: true });
  });

  // ---------------- templates & recurring ----------------

  r.get('/templates', (req, res) => res.json(listTemplates(str(req.query.kind))));
  r.get('/templates/:id', (req, res) => res.json(getTemplate(id(req.params.id))));
  r.post('/templates', requireAbility('templates'), (req, res) => res.json(getTemplate(saveTemplate(me(req), req.body))));
  r.put('/templates/:id', requireAbility('templates'), (req, res) => res.json(getTemplate(saveTemplate(me(req), req.body, id(req.params.id)))));
  r.delete('/templates/:id', requireAbility('templates'), (req, res) => {
    deleteTemplate(id(req.params.id));
    res.json({ ok: true });
  });
  r.post('/templates/:id/apply', (req, res) => res.json({ ids: applyTemplate(me(req), id(req.params.id), req.body) }));

  r.get('/recurring', (_req, res) => res.json(listRules()));
  r.post('/recurring', requireAbility('templates'), (req, res) => {
    saveRule(me(req), req.body);
    res.json(listRules());
  });
  r.put('/recurring/:id', requireAbility('templates'), (req, res) => {
    saveRule(me(req), req.body, id(req.params.id));
    res.json(listRules());
  });
  r.delete('/recurring/:id', requireAbility('templates'), (req, res) => {
    deleteRule(id(req.params.id));
    res.json(listRules());
  });

  // ---------------- schedule ----------------

  r.get('/events', (req, res) => {
    const today = localDateKey(clock.now(), tz());
    const from = isDateKey(req.query.from) ? req.query.from : today;
    const to = isDateKey(req.query.to) ? req.query.to : from;
    const list = listEventsFor(me(req), from, to);
    const google = googleOfMany(list.map((e) => e.id));
    res.json(google.size ? list.map((e) => (google.has(e.id) ? { ...e, google: google.get(e.id) } : e)) : list);
  });
  // the search over the events, as Google Calendar's: ?q= every word; from a year back to a year on, or ?from=&to=
  r.get('/events/search', (req, res) => {
    const today = localDateKey(clock.now(), tz());
    const from = isDateKey(req.query.from) ? req.query.from : addDays(today, -366);
    const to = isDateKey(req.query.to) ? req.query.to : addDays(today, 366);
    if (to < from || to > addDays(from, 3 * 366)) throw badRequest('טווח של עד שלוש שנים');
    res.json(searchEvents(me(req), str(req.query.q) ?? '', from, to));
  });
  // who is busy when on a day, for finding a time: ?date=&users=1,2,3 (&except= the event being edited)
  r.get('/events/busy', (req, res) => {
    if (!isDateKey(req.query.date)) throw badRequest('חסר תאריך');
    const users = (str(req.query.users) ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
    const except = Number(req.query.except);
    res.json(busyOn(me(req), req.query.date, users, Number.isInteger(except) && except > 0 ? except : undefined));
  });
  r.post('/events', async (req, res) => {
    const eid = createEvent(me(req), req.body);
    await setEventTarget(me(req), eid, googleChoice(req.body));
    await syncAfterChange();
    res.json(detailOf(me(req), eid));
  });
  // the trash: what was deleted in the last 30 days, back again or gone for good
  r.get('/events/trash', (req, res) => res.json(listTrash(me(req))));
  r.post('/events/:id/untrash', async (req, res) => {
    const restored = untrashEvent(me(req), id(req.params.id));
    await syncAfterChange();
    res.json({ restored });
  });
  r.delete('/events/:id/forever', async (req, res) => {
    const deleted = purgeEvent(me(req), id(req.params.id));
    await syncAfterChange();
    res.json({ deleted });
  });
  // a guest's answer: { response: 'accepted' | 'declined' | 'tentative', scope: 'one' | 'all' }
  r.post('/events/:id/respond', (req, res) => {
    const body = z.object({ response: z.enum(RESPONSES), scope: z.enum(['one', 'all']).optional() }).parse(req.body ?? {});
    respondEvent(me(req), id(req.params.id), body.response, body.scope ?? 'one');
    res.json(detailOf(me(req), id(req.params.id)));
  });
  r.get('/events/:id', (req, res) => res.json(detailOf(me(req), id(req.params.id))));
  // one of a repeating series: { scope: 'following' | 'all' } takes the change to the rest of it
  r.patch('/events/:id', async (req, res) => {
    const { scope, ...patch } = (req.body ?? {}) as Record<string, unknown>;
    const out = updateEvent(me(req), id(req.params.id), patch, seriesScope(scope));
    await setEventTarget(me(req), id(req.params.id), googleChoice(patch));
    await syncAfterChange();
    res.json({ ...detailOf(me(req), id(req.params.id)), ...out });
  });
  r.post('/events/:id/shift-tasks', (req, res) => res.json({ shifted: shiftEventTasks(me(req), id(req.params.id), req.body) }));
  r.post('/events/:id/cancel', async (req, res) => {
    cancelEvent(me(req), id(req.params.id), req.body);
    await syncAfterChange();
    res.json(detailOf(me(req), id(req.params.id)));
  });
  r.post('/events/:id/restore', async (req, res) => {
    restoreEvent(me(req), id(req.params.id));
    await syncAfterChange();
    res.json(detailOf(me(req), id(req.params.id)));
  });
  r.delete('/events/:id', async (req, res) => {
    const deleted = deleteEvent(me(req), id(req.params.id), seriesScope(req.query.scope));
    await syncAfterChange();
    res.json({ ok: true, deleted });
  });

  // ---------------- writing into Google Calendar (gcalSync.ts) ----------------

  // the course's grade sheet in Google (gradeSheet.ts): its link, and the account that writes into it
  const sheetHere = () => {
    if (currentSlot()) throw badRequest('גליון הציונים מחובר בקורס הנוכחי');
  };
  r.put('/grade-sheet', requireCommander, (req, res) => {
    sheetHere();
    setGradeSheetLink(z.object({ url: z.string().max(500) }).parse(req.body).url);
    res.json(gradeSheetStatus(me(req)));
  });
  r.post('/grade-sheet/connect', requireCommander, (req, res) => {
    sheetHere();
    res.json({ url: gradeSheetConnectUrl(me(req), origin(req)) });
  });
  r.delete('/grade-sheet', requireCommander, (req, res) => {
    sheetHere();
    disconnectGradeSheet();
    res.json(gradeSheetStatus(me(req)));
  });

  // the branch's שבצ״ק table in Google (rosterSheet.ts): its link, connecting the account that writes it, and "now"
  const rosterHere = () => {
    if (currentSlot()) throw badRequest('טבלת השבצ״ק מחוברת בקורס הנוכחי');
  };
  r.get('/roster-sheet', requireCommander, (_req, res) => res.json(rosterSheetStatus()));
  r.put('/roster-sheet', requireCommander, async (req, res) => {
    rosterHere();
    setRosterSheetLink(z.object({ url: z.string().max(500) }).parse(req.body).url);
    await updateRosterSheetNow();
    res.json(rosterSheetStatus());
  });
  r.post('/roster-sheet/now', requireCommander, async (_req, res) => {
    rosterHere();
    await updateRosterSheetNow();
    res.json(rosterSheetStatus());
  });
  r.post('/roster-sheet/connect', requireCommander, (req, res) => {
    rosterHere();
    res.json({ url: gradeSheetConnectUrl(me(req), origin(req), 'roster') });
  });

  r.get('/google/calendar', async (req, res) => res.json(await googleStatus(me(req))));
  r.post('/google/calendar/connect', (req, res) => {
    const { back } = z.object({ back: z.string().max(300).optional() }).parse(req.body ?? {});
    res.json({ url: connectUrl(me(req), origin(req), back) });
  });
  r.delete('/google/calendar', async (req, res) => {
    disconnect(me(req).id);
    changed('events');
    res.json(await googleStatus(me(req)));
  });
  // one's personal calendar for the tasks others give: each gets its time to work on it there (taskSlots.ts)
  r.put('/google/calendar/tasks', async (req, res) => {
    await setSlotTarget(me(req), req.body ?? {});
    res.json(await googleStatus(me(req)));
  });
  // one's own open tasks, written into one's Google calendar (taskGoogle.ts): the main one, another, or off
  r.put('/google/calendar/task-events', async (req, res) => {
    await setTaskCalendar(me(req), req.body ?? {});
    await syncTaskEvents(origin(req), 6000, 25);
    res.json(await googleStatus(me(req)));
  });
  // the Google calendar every event of the course's calendar goes to (from today on): the commander's choice
  r.put('/google/calendar/course', async (req, res) => {
    const { calendarId } = z.object({ calendarId: z.string().max(300).nullable() }).parse(req.body ?? {});
    await setCourseTarget(me(req), calendarId);
    await syncGoogle(4000, 10);
    changed('events');
    res.json(await googleStatus(me(req)));
  });
  // what still waits goes out (the calendar asks while some wait)
  r.post('/google/calendar/sync', async (req, res) => {
    await placeTaskSlots(3000);
    await syncTaskEvents(origin(req), 6000, 25);
    const out = await syncGoogle(8000, 25);
    if (out.done) changed('events');
    res.json({ ...out, status: await googleStatus(me(req)) });
  });

  // ---------------- Google Calendar ----------------

  r.get('/calendar/feed', (req, res) => res.json(calendarFeed(me(req).id, origin(req))));
  r.post('/calendar/feed/rotate', (req, res) => res.json(calendarFeed(me(req).id, origin(req), true)));
  r.get('/calendar/sources', (_req, res) => res.json(listCalendarSources()));
  r.post('/calendar/sources', requireCommander, async (req, res) => {
    const { name, url, color } = z
      .object({ name: z.string().trim().max(60).default(''), url: z.string().trim().min(8, 'הדביקו את כתובת היומן').max(2000), color: z.enum(GOOGLE_COLOR_IDS).nullable().default(null) })
      .parse(req.body);
    await addCalendarSource(me(req), name, url, color);
    changed('events');
    res.json(listCalendarSources());
  });
  // its colour, as it is in Google: for everyone
  r.patch('/calendar/sources/:id', requireCommander, (req, res) => {
    const { color } = z.object({ color: z.enum(GOOGLE_COLOR_IDS).nullable() }).parse(req.body);
    setCalendarSourceColor(id(req.params.id), color);
    changed('events');
    res.json(listCalendarSources());
  });
  r.delete('/calendar/sources/:id', requireCommander, (req, res) => {
    removeCalendarSource(id(req.params.id));
    changed('events');
    res.json(listCalendarSources());
  });
  // the calendar the plan documents read (calendar.ts): the commander's
  r.get('/plan-calendars', requireCommander, async (_req, res) => res.json(await listPlanCalendars()));
  r.post('/plan-calendars', requireCommander, async (req, res) => {
    // one of the schedule's connected calendars (by its id - its address stays here), or a new address
    const from = z.object({ sourceId: z.number().int().positive() }).safeParse(req.body);
    if (from.success) await addPlanCalendarFromSource(from.data.sourceId);
    else {
      const { name, url } = z.object({ name: z.string().trim().max(60).default(''), url: z.string().trim().min(8, 'הדביקו את כתובת היומן').max(2000) }).parse(req.body);
      await addPlanCalendar(name, url);
    }
    changed('plans');
    res.json(await listPlanCalendars(0));
  });
  r.delete('/plan-calendars/:index', requireCommander, async (req, res) => {
    removePlanCalendar(Number(req.params.index));
    changed('plans');
    res.json(await listPlanCalendars(0));
  });
  r.get('/calendar/external', async (req, res) => {
    const today = localDateKey(clock.now(), tz());
    const from = isDateKey(req.query.from) ? req.query.from : today;
    const to = isDateKey(req.query.to) && req.query.to >= from ? req.query.to : from;
    res.json(await externalEvents(from, to, me(req).id));
  });

  // ---------------- views & reports ----------------

  // the commander's overview is the course's; anyone else's is their own (reports.ts)
  r.get('/dashboard', (req, res) => res.json(dashboard(me(req))));
  // the commander's control panel, beside it (panel.ts): what is here at once, and the main events ahead apart
  r.get('/panel', requireCommander, (req, res) => res.json(panelData(me(req))));
  r.get('/panel/ahead', requireCommander, async (_req, res) => res.json(await panelAhead()));
  r.get('/my', (req, res) => res.json(myTasks(me(req))));
  r.get('/team', requireCommander, (req, res) => res.json(team(me(req))));
  r.get('/team/:id', (req, res) => res.json(staffPage(me(req), id(req.params.id))));
  r.get('/briefing', (req, res) => res.json(briefing(me(req))));
  r.get('/reports/weekly', (req, res) => res.json(weeklyReport(me(req), isDateKey(req.query.from) ? req.query.from : undefined)));
  r.get('/reports/lookahead', (req, res) => res.json(lookAhead(me(req))));
  r.get('/reports/day-end', (req, res) => res.json(dayEnd(me(req))));
  r.get('/search', (req, res) => res.json(search(me(req), str(req.query.q) ?? '')));

  r.get('/activity', (req, res) => {
    const u = me(req);
    const limit = Math.min(300, Number(req.query.limit) || 80);
    const rows = listActivity('1=1', [], isCommander(u) ? limit : 500);
    if (isCommander(u)) return res.json(rows);
    // command and control: the staff see the log of their own tasks (owner or participant), not the course's
    const visible = new Set<number>(visibleTasks(u).filter((t: Task) => t.ownerId === u.id || t.participantIds.includes(u.id)).map((t: Task) => t.id));
    res.json(rows.filter((a) => a.taskId && visible.has(a.taskId)).slice(0, limit));
  });

  // ---------------- notifications ----------------

  // the ones still open - what they are about finished, they are out (journal.ts FINISHED). "known": the ones
  // a screen shows now; those of them finished since come after the list, marked so, for it to see them go
  r.get('/notifications', (req, res) => {
    const u = me(req);
    const cat = str(req.query.category);
    // put off for later: only in their own list ("נדחו")
    const snoozed = req.query.snoozed === '1';
    const rows = db().all<Parameters<typeof toNotification>[0]>(
      `${NOTIFICATION_ROWS} WHERE n.user_id = ? AND ${snoozed ? 'n.snoozed_until IS NOT NULL' : 'n.snoozed_until IS NULL'} AND NOT ${FINISHED} ${cat ? 'AND n.category = ?' : ''}
       ORDER BY ${snoozed ? 'n.snoozed_until' : 'n.created_at DESC'}, n.id DESC LIMIT 200`,
      ...(cat ? [u.id, cat] : [u.id]),
    );
    const known = [...new Set((str(req.query.known) ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 300);
    const finished = known.length
      ? db().all<Parameters<typeof toNotification>[0]>(`${NOTIFICATION_ROWS} WHERE n.user_id = ? AND n.id IN (${known.map(() => '?').join(', ')}) AND ${FINISHED}`, u.id, ...known)
      : [];
    res.json([...rows, ...finished].map(toNotification));
  });

  // how many are unread - the bell, after the connection came back
  r.get('/notifications/unread', (req, res) => res.json({ unread: unreadCount(me(req).id) }));

  r.post('/notifications/:id/snooze', (req, res) => {
    const { until } = z.object({ until: isoDateTime.nullable() }).parse(req.body);
    if (until && Date.parse(until) <= clock.now().getTime()) throw badRequest('הזמן שנבחר כבר עבר');
    if (!snoozeNotification(me(req).id, id(req.params.id), until)) throw notFound('ההתראה לא נמצאה');
    notificationsChanged(me(req).id);
    res.json({ unread: unreadCount(me(req).id) });
  });

  r.post('/notifications/read', (req, res) => {
    const { ids, all } = z.object({ ids: z.array(z.number().int()).max(500).optional(), all: z.boolean().optional() }).parse(req.body);
    const u = me(req);
    if (all) db().run('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL', nowIso(), u.id);
    else for (const n of ids ?? []) db().run('UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL', nowIso(), n, u.id);
    notificationsChanged(u.id);
    res.json({ unread: unreadCount(u.id) });
  });

  // read by mistake, or to come back to: new again (one that is put off stays put off)
  r.post('/notifications/unread', (req, res) => {
    const { ids } = z.object({ ids: z.array(z.number().int()).min(1).max(500) }).parse(req.body);
    const u = me(req);
    for (const n of ids) db().run('UPDATE notifications SET read_at = NULL WHERE id = ? AND user_id = ? AND snoozed_until IS NULL', n, u.id);
    notificationsChanged(u.id);
    res.json({ unread: unreadCount(u.id) });
  });

  // the calendar in the shape of the Google Calendar API
  r.use('/calendar/v3', gcalRouter());
  r.use(v3Router());
  r.use(takpatzRouter());

  r.use((_req, _res, next) => next(notFound('נתיב לא קיים')));
  return r;
}
