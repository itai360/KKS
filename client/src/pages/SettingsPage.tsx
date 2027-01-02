// Section 36 - setting up the course (dates, weeks, staff, domains, templates,
// recurring tasks, permissions) and personal settings.

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router';
import { ROLE_LABELS, type Role } from '@shared/constants';
import { GradeEditorsLine } from '../components/GradeEditors';
import { TakpatzManagersLine } from '../components/takpatz/Managers';
import { ABILITY_GROUPS, COMMANDER_ONLY, staffMay, type AbilityInfo, type StaffAbility } from '@shared/permissions';
import type { CourseSettings, RecurringRule, SnapshotInfo, GoogleRequest, SnapshotLabel, Template, User } from '@shared/types';
import { BulkCheck, bulkClick, BulkScope, BulkToggle, useBulk } from '../components/Bulk';
import { GuideImportCard } from '../components/Discipline';
import { AbsencesCard } from '../components/Absences';
import { DoneDrawer } from '../components/DoneDrawer';
import { Icon } from '../components/Icon';
import { InstallCard } from '../components/InstallApp';
import { SectionRail, type RailItem } from '../components/SectionRail';
import { useToast } from '../components/Toasts';
import { DateInput, ErrorBox, Field, FloatingActions, Loading, Modal, openable, PageHead, Seg, TimeInput } from '../components/ui';
import { api } from '../lib/api';
import { demoHooks, IS_DEMO } from '../lib/demo';
import { leaveClass, useLeaving } from '../lib/leaving';
import { emitLocalChange } from '../lib/realtime';
import { useSession } from '../lib/session';
import { GAP, fmtAgo, fmtDateTime } from '../lib/format';
import { useApi } from '../lib/useApi';
import { useHashScroll } from '../lib/hashScroll';
import { onThemeChange, setThemePref, themePref, type ThemePref } from '../lib/theme';
import { onRailChange, railHover, railPref, setRailHover, setRailPref } from '../lib/railPrefs';
import { useMedia } from '../lib/media';
import { BOTTOM_BAR_MEDIA } from '../lib/bottomBar';
import { GenerateWeeks } from './WeeksPage';
import { turnPushOff, turnPushOn, usePushState } from '../lib/push';
import { ask } from '../components/Confirm';
import { TwoFactorSettings } from '../components/TwoFactor';
import { ParallelCoursesCard } from '../components/ParallelCourses';
import { courseChoices, CourseSwitchCard, usePreviousCycles } from '../components/CourseSwitch';
import { STAFF_GROUP_RULE_LABELS, type StaffGroupDef } from '@shared/staffGroups';
import { useStaffGroups } from '../lib/taskGroups';

export function SettingsPage() {
  const { isCommander, user, parallel } = useSession();
  // the previous cycles, to read - for the staff here (the commander has them in "קורסים" below)
  const previousCycles = usePreviousCycles();
  // the page's parts, in order - each one a stop on the floating strip once the page is scrolled
  const parts: { key: string; label: string; node: ReactNode }[] = [
    // the staff: the next cycle the commander opened, to move into (the commander has it in "קורסים" below)
    ...(!isCommander && (courseChoices(parallel).length > 1 || previousCycles.length > 0) ? [{ key: 'courses', label: 'מחזורים', node: <CourseSwitchCard /> }] : []),
    ...(isCommander
      ? [
          { key: 'setup', label: 'הקמת הקורס', node: <SetupChecklist /> },
          { key: 'course', label: 'פרטי הקורס', node: <CourseSettingsCard /> },
          { key: 'courses', label: 'קורסים', node: <ParallelCoursesCard /> },
          { key: 'staff', label: 'סגל ומשתמשים', node: <StaffCard /> },
          { key: 'domains', label: 'תחומים', node: <DomainsCard /> },
          { key: 'groups', label: 'קבוצות סגל', node: <StaffGroupsCard /> },
          { key: 'permissions', label: 'הרשאות', node: <PermissionsCard /> },
          { key: 'guide', label: 'מדרג אכיפה', node: <GuideImportCard /> },
          { key: 'backups', label: 'גיבויים', node: <BackupCard /> },
          { key: 'more', label: 'מסכים נוספים', node: <MoreScreensCard /> },
        ]
      : []),
    { key: 'contact', label: 'פרטי קשר', node: <ContactCard /> },
    { key: 'absences', label: 'היעדרויות', node: <AbsencesCard userId={user.id} mine canEdit /> },
    { key: 'appearance', label: 'מראה', node: <AppearanceCard /> },
    ...(IS_DEMO ? [] : [{ key: 'app', label: 'אפליקציה בטלפון', node: <InstallCard /> }]),
    { key: 'push', label: 'התראות', node: <BrowserNotificationsCard /> },
    { key: 'password', label: 'סיסמה', node: <PasswordCard /> },
    { key: 'twofactor', label: 'אימות דו-שלבי', node: <TwoFactorSettings /> },
  ];
  const rail: RailItem[] = parts.map((p, i) => ({ id: `part-${p.key}`, n: i + 1, label: p.label }));
  return (
    <div className="page narrow">
      <PageHead title={isCommander ? 'הגדרות והקמת קורס' : 'הגדרות'} />
      <SectionRail label="חלקי ההגדרות" items={rail} />
      <div className="col gap-16">
        {parts.map((p) => (
          <div key={p.key} id={`part-${p.key}`} className="settings-part">
            {p.node}
          </div>
        ))}
      </div>
    </div>
  );
}

/** the screens taken out of the menu to keep it short - still here, a tap away (recurring tasks keep opening) */
const MORE_SCREENS: { to: string; label: string; icon: string; hint: string }[] = [
  { to: '/recurring', label: 'משימות חוזרות', icon: 'repeat', hint: 'משימה שנפתחת כל יום או כל שבוע' },
  { to: '/day-end', label: 'סיכום יום', icon: 'moon', hint: 'מה נסגר היום ומה נשאר למחר' },
  { to: '/lookahead', label: 'מבט קדימה', icon: 'eye', hint: 'מה מגיע בשבועות הקרובים' },
  { to: '/command', label: 'פקודות שלי', icon: 'zap', hint: 'משימה במשפט אחד' },
  { to: '/activity', label: 'יומן פעילות', icon: 'history', hint: 'כל פעולה במערכת' },
  { to: '/directory', label: 'אנשי קשר', icon: 'phone', hint: 'טלפונים ווואטסאפ של הסגל' },
];

function MoreScreensCard() {
  return (
    <section className="card">
      <div className="card-head">
        <Icon name="more" />
        <h3 className="grow">מסכים נוספים</h3>
      </div>
      <div className="card-body col gap-6">
        <p className="small muted">הוצאו מהתפריט כדי שיהיה קצר וממוקד. הם כאן אם צריך אותם.</p>
        <div className="more-screens">
          {MORE_SCREENS.map((m) => (
            <Link key={m.to} to={m.to} className="more-screen">
              <Icon name={m.icon} size={16} />
              <span className="grow">
                <span className="strong">{m.label}</span>
                <span className="tiny muted">{GAP}{m.hint}</span>
              </span>
              <Icon name="chevronLeft" size={14} />
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}

interface SetupStep {
  done: boolean;
  label: string;
  hint?: string;
  link?: string;
  action?: () => void;
  actionLabel?: string;
}

/** the steps still to take; the ones taken in a line under them - one taken while on screen is ticked a
 *  moment, then folds into it - and once all are taken, the card says so in one line */
function SetupChecklist() {
  const { settings, weeks, staff, loaded } = useSession();
  const templates = useApi<Template[]>('/api/templates', ['templates']);
  const recurring = useApi<RecurringRule[]>('/api/recurring', ['recurring']);
  const [gen, setGen] = useState(false);
  // what is still loading is not "not done": the steps are told apart only once all of it is in - so a
  // visit does not see steps "taken" that only came in late
  const ready = loaded && templates.data !== undefined && recurring.data !== undefined;
  const steps = useMemo<SetupStep[]>(
    () => [
      { done: true, label: 'יצירת הקורס', hint: settings.courseName },
      { done: !!settings.startDate && !!settings.endDate, label: 'תאריכי התחלה וסיום', hint: settings.startDate ? `${settings.startDate} - ${settings.endDate ?? '?'}` : 'בכרטיס פרטי הקורס' },
      { done: weeks.length > 0, label: 'רשימת שבועות הקורס', hint: weeks.length ? `${weeks.length} שבועות` : undefined, action: () => setGen(true), actionLabel: 'יצירת שבועות' },
      { done: weeks.length > 0 && weeks.every((w) => w.leadId), label: 'אחראי לכל שבוע', hint: weeks.length ? `${weeks.filter((w) => w.leadId).length}/${weeks.length}` : undefined, link: '/weeks' },
      { done: staff.length > 0, label: 'אנשי הסגל', hint: staff.length ? `${staff.length} אנשי סגל` : 'בכרטיס אנשי סגל' },
      { done: settings.domains.length > 0, label: 'תחומי אחריות', hint: `${settings.domains.length} תחומים` },
      { done: (templates.data?.length ?? 0) > 0, label: 'תבניות בסיסיות', hint: templates.data?.length ? `${templates.data.length} תבניות` : undefined, link: '/templates' },
    ],
    [settings, weeks, staff, templates.data, recurring.data],
  );
  const open = useMemo(() => (ready ? steps.filter((s) => !s.done) : []), [steps, ready]);
  const taken = useMemo(() => (ready ? steps.filter((s) => s.done) : []), [steps, ready]);
  const leaving = useLeaving(open, (s) => s.label, (label) => taken.find((s) => s.label === label));
  const step = (s: SetupStep) => (
    <div key={s.label} className="row small">
      <span className={`task-check${s.done ? ' checked' : ''}`} style={{ width: 22, height: 22, cursor: 'default' }}>
        <Icon name="check" />
      </span>
      <span className={`grow ${s.done ? '' : 'strong'}`}>{s.label}</span>
      {s.hint && <span className="tiny muted">{s.hint}</span>}
      {!s.done && s.link && (
        <Link to={s.link} className="btn btn-sm">
          להגדרה
        </Link>
      )}
      {!s.done && s.action && (
        <button className="btn btn-sm" onClick={s.action}>
          {s.actionLabel}
        </button>
      )}
    </div>
  );
  return (
    <div className="card">
      <div className="card-head">
        <Icon name="flag" />
        <h3 className="grow">הקמת הקורס</h3>
        {ready && (
          <span className="mono small">
            {taken.length}/{steps.length}
          </span>
        )}
      </div>
      <div className="card-body col gap-6">
        {!ready ? (
          <Loading rows={2} />
        ) : leaving.rows.length ? (
          leaving.rows.map((s) => (
            <div key={s.label} className={leaveClass(leaving.phaseOf(s.label))}>
              {step(s)}
            </div>
          ))
        ) : (
          <p className="small all-done-line">
            <Icon name="check" size={15} /> הקמת הקורס הושלמה - כל הצעדים בוצעו.
          </p>
        )}
        <DoneDrawer id="setup-done" count={taken.length} label="בוצעו">
          <div className="col gap-6">{taken.map(step)}</div>
        </DoneDrawer>
      </div>
      {gen && <GenerateWeeks onClose={() => setGen(false)} />}
    </div>
  );
}

const COURSE_FIELDS = ['courseName', 'courseSymbol', 'startDate', 'endDate', 'timezone', 'staleDays', 'defaultDeadlineTime', 'overloadThreshold', 'readinessWarnThreshold', 'docClassification', 'docHeader'] as const;
const same = (a: unknown, b: unknown) => String(a ?? '') === String(b ?? '');

function CourseSettingsCard() {
  const { settings } = useSession();
  const toast = useToast();
  const [s, setS] = useState<CourseSettings>(settings);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // what the form started from: a change made elsewhere (another card, someone else) comes in to the fields
  // not touched here - never over what is being typed
  const base = useRef(settings);
  useEffect(() => {
    setS((cur) => {
      const next = { ...settings };
      for (const k of COURSE_FIELDS) if (!same(cur[k], base.current[k])) (next as Record<string, unknown>)[k] = cur[k];
      return next;
    });
    base.current = settings;
  }, [settings]);
  const dirty = COURSE_FIELDS.some((k) => !same(s[k], base.current[k]));
  const undo = () => setS(base.current);
  // Ctrl+S / ⌘S saves, while there is something to save
  const saveRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    if (!dirty) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveRef.current();
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [dirty]);
  const save = async () => {
    setError(null);
    setSaving(true);
    try {
      await api.patch('/api/settings', {
        courseName: s.courseName,
        courseSymbol: s.courseSymbol,
        startDate: s.startDate || null,
        endDate: s.endDate || null,
        timezone: s.timezone,
        staleDays: Number(s.staleDays),
        defaultDeadlineTime: s.defaultDeadlineTime,
        overloadThreshold: Number(s.overloadThreshold),
        readinessWarnThreshold: Number(s.readinessWarnThreshold),
        docClassification: s.docClassification ?? '',
        docHeader: s.docHeader ?? '',
      });
      toast({ title: 'ההגדרות נשמרו', tone: 'green' });
      emitLocalChange('settings');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  saveRef.current = () => void save();
  return (
    <div className="card" id="course">
      <div className="card-head">
        <h3 className="grow">פרטי הקורס</h3>
        {dirty && <span className="badge t-orange">לא נשמר</span>}
        <button className={`btn btn-sm${dirty ? ' btn-primary' : ''}`} onClick={() => void save()} disabled={!dirty || saving}>
          {saving ? 'שומר...' : dirty ? 'שמור' : 'נשמר'}
        </button>
      </div>
      {/* while something here is not saved: a bar in sight wherever the page is, to save it or put it back */}
      {dirty &&
        createPortal(
          <div className="save-bar no-print" role="status">
            <span className="small">שינויים בפרטי הקורס שלא נשמרו</span>
            <button type="button" className="btn btn-sm save-bar-undo" onClick={undo}>
              ביטול
            </button>
            <button type="button" className="btn btn-sm save-bar-save" onClick={() => void save()} disabled={saving}>
              {saving ? 'שומר...' : 'שמירה'}
            </button>
          </div>,
          document.body,
        )}
      <div className="card-body">
        <div className="form-grid">
          <Field label="שם הקורס">
            <input className="input" value={s.courseName} onChange={(e) => setS({ ...s, courseName: e.target.value })} />
          </Field>
          <Field label="סמל הקורס" hint="מופיע בכניסה ובתפריט (עד 12 תווים)">
            <input className="input" value={s.courseSymbol} maxLength={12} onChange={(e) => setS({ ...s, courseSymbol: e.target.value })} />
          </Field>
          <Field label="תאריך התחלה">
            <DateInput value={s.startDate ?? ''} onChange={(v) => setS({ ...s, startDate: v || null })} />
          </Field>
          <Field label="תאריך סיום">
            <DateInput value={s.endDate ?? ''} onChange={(v) => setS({ ...s, endDate: v || null })} />
          </Field>
          <Field label="שעת דד-ליין ברירת מחדל">
            <TimeInput value={s.defaultDeadlineTime} onChange={(v) => setS({ ...s, defaultDeadlineTime: v })} />
          </Field>
          <Field label="אזור זמן">
            <input className="input" dir="ltr" value={s.timezone} onChange={(e) => setS({ ...s, timezone: e.target.value })} />
          </Field>
          <Field label='"לא עודכן" אחרי (ימים)' hint="משימה פתוחה בלי עדכון תופיע בצהוב">
            <input className="input" type="number" min={0} max={30} value={s.staleDays} onChange={(e) => setS({ ...s, staleDays: Number(e.target.value) })} />
          </Field>
          <Field label="סף עומס (משימות בשבוע)" hint="מעל המספר - התראת עומס על איש הסגל">
            <input className="input" type="number" min={1} value={s.overloadThreshold} onChange={(e) => setS({ ...s, overloadThreshold: Number(e.target.value) })} />
          </Field>
          <Field label="סף מוכנות נמוכה (%)" hint="שבוע שמתחיל בשבועיים הקרובים מתחת לסף יוצף">
            <input className="input" type="number" min={0} max={100} value={s.readinessWarnThreshold} onChange={(e) => setS({ ...s, readinessWarnThreshold: Number(e.target.value) })} />
          </Field>
          <Field label="סיווג במסמכים לצוער" hint='בראש כל משוב שיוצא מהמערכת - לדוגמה: בלמ"ס'>
            <input className="input" value={s.docClassification ?? ''} maxLength={40} onChange={(e) => setS({ ...s, docClassification: e.target.value })} />
          </Field>
          <Field label="כותרת המסמכים לצוער" hint="שורה לכל שורה בכותרת: מערך ההדרכה, הענף, הקורס. ריק - שם הקורס" className="span-2">
            <textarea className="textarea" rows={3} value={s.docHeader ?? ''} maxLength={400} onChange={(e) => setS({ ...s, docHeader: e.target.value })} placeholder={s.courseName} />
          </Field>
        </div>
        <div className="mt-12">
          <ErrorBox error={error} />
        </div>
      </div>
    </div>
  );
}

/** a username from a Google address: the part before the @, as the list allows */
const usernameOf = (email: string) => email.split('@')[0].replace(/[^\w.\-]/g, '').slice(0, 40) || 'user';

/** Google accounts that tried to sign in and are not in the list: added in a tap, or let go */
function GoogleRequests({ onAdd }: { onAdd: (g: GoogleRequest) => void }) {
  const { data } = useApi<GoogleRequest[]>('/api/users/google-requests', ['users']);
  const toast = useToast();
  if (!data?.length) return null;
  return (
    <div className="card-body g-requests">
      <div className="g-requests-head">
        <div className="row gap-6">
          <Icon name="bell" size={16} />
          <b>{data.length === 1 ? 'מישהו ניסה להיכנס עם Google' : `${data.length} ניסו להיכנס עם Google`}</b>
        </div>
        <div className="tiny muted">עוד לא ברשימה - אחרי ההוספה נכנסים עם אותו חשבון</div>
      </div>
      <ul className="g-requests-list">
        {data.map((g) => (
          <li key={g.email} className="row wrap gap-6">
            <div className="col grow" style={{ minWidth: 0 }}>
              <span className="strong">{g.name || g.email}</span>
              <span className="tiny muted" dir="ltr" style={{ textAlign: 'right' }}>
                {g.email}
              </span>
            </div>
            <span className="tiny muted">
              {fmtWhen(g.lastAt)}
              {g.tries > 1 ? `${GAP}${g.tries} ניסיונות` : ''}
            </span>
            <button className="btn btn-sm btn-primary" onClick={() => onAdd(g)}>
              <Icon name="plus" /> הוספה
            </button>
            <button
              className="btn btn-sm btn-ghost"
              onClick={async () => {
                await api.del(`/api/users/google-requests/${encodeURIComponent(g.email)}`);
                emitLocalChange('users');
                toast({ title: 'הבקשה הוסרה', body: 'אם ינסו שוב להיכנס, היא תחזור.' });
              }}
            >
              הסרה
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** "היום 14:05", "אתמול", "3.11" */
function fmtWhen(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86_400_000);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (diff === 0) return `היום ${hm}`;
  if (diff === 1) return `אתמול ${hm}`;
  return `${d.getDate()}.${d.getMonth() + 1}`;
}

function StaffCard() {
  const { data } = useApi<User[]>('/api/users?all=1', ['users']);
  const [editing, setEditing] = useState<User | 'new' | GoogleRequest | null>(null);
  // the ones who can sign in; the ones turned off are out of the way, in a drawer under them
  // those waiting for the next course are of the staff too (they sign in, and work in it)
  const active = (data ?? []).filter((u) => u.active || u.nextCourse);
  const inactive = (data ?? []).filter((u) => !u.active && !u.nextCourse);
  const table = (list: User[]) => (
    <div style={{ overflowX: 'auto' }}>
      <table className="table">
        <thead>
          <tr>
            <th>שם</th>
            <th>תפקיד</th>
            <th>שם משתמש</th>
            <th>הרשאה</th>
            <th>טלפון</th>
            <th>התראות לטלפון</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {list.map((u) => (
            <StaffRow key={u.id} u={u} onOpen={() => setEditing(u)}>
              <td className="strong">
                <span className="row gap-6">
                  <BulkCheck id={u.id} />
                  {u.displayName}
                </span>
              </td>
              <td className="small">{u.title || '-'}</td>
              <td className="small">
                <div className="col">
                  <span className="mono" dir="ltr" style={{ textAlign: 'right' }}>
                    {u.username}
                  </span>
                  {u.email && (
                    <span className="tiny muted row gap-4" dir="ltr" style={{ justifyContent: 'flex-end' }}>
                      {u.email}
                      {u.googleAt && (
                        <span className="badge t-green g-badge" title={`נכנס/ה עם Google לאחרונה: ${fmtWhen(u.googleAt)}`}>
                          Google
                        </span>
                      )}
                    </span>
                  )}
                </div>
              </td>
              <td>
                <span className={`badge${u.role === 'commander' ? ' t-blue' : u.role === 'hq' ? ' t-purple' : ''}`}>{ROLE_LABELS[u.role]}</span>
                {u.nextCourse ? (
                  <span className="badge t-purple" style={{ marginInlineStart: 4 }} title="בסגל של הקורס הבא - עוד לא בקורס הנוכחי">
                    לקורס הבא
                  </span>
                ) : (
                  !u.active && (
                    <span className="badge t-red" style={{ marginInlineStart: 4 }}>
                      לא פעיל
                    </span>
                  )
                )}
              </td>
              <td className="mono small">{u.phone}</td>
              <td>
                {u.pushDevices ? (
                  <span className="badge t-green" title={`פעיל ב-${u.pushDevices} ${u.pushDevices === 1 ? 'מכשיר' : 'מכשירים'}`}>
                    <Icon name="bell" size={12} /> {u.pushDevices === 1 ? 'פעיל' : `${u.pushDevices} מכשירים`}
                  </span>
                ) : (
                  <span className="tiny muted">לא הופעל</span>
                )}
              </td>
              <td>
                <Icon name="edit" size={16} className="muted" />
              </td>
            </StaffRow>
          ))}
        </tbody>
      </table>
    </div>
  );
  return (
    <BulkScope
      entity="users"
      noun="משתמשים"
      topics={['users']}
      ids={(data ?? []).map((u) => u.id)}
      actions={[
        { key: 'active', label: 'השבתה', value: false, confirm: 'להשבית {n} משתמשים? הם ינותקו ולא יוכלו להיכנס עד שיופעלו מחדש.' },
        { key: 'active', label: 'הפעלה', value: true },
      ]}
    >
    <div className="card" id="staff">
      <div className="card-head">
        <Icon name="users" />
        <h3 className="grow">אנשי סגל ומשתמשים</h3>
        <BulkToggle />
        <button className="btn btn-sm btn-primary" onClick={() => setEditing('new')}>
          <Icon name="plus" /> משתמש
        </button>
      </div>
      <GoogleRequests onAdd={(g) => setEditing(g)} />
      {table(active)}
      {inactive.length > 0 && (
        <div className="card-body">
          <DoneDrawer id="users-inactive" count={inactive.length} label="לא פעילים">
            {table(inactive)}
          </DoneDrawer>
        </div>
      )}
      {editing && (
        <UserEditor
          user={editing === 'new' || !('id' in editing) ? null : editing}
          draft={editing !== 'new' && !('id' in editing) ? editing : undefined}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
    </BulkScope>
  );
}

function StaffRow({ u, onOpen, children }: { u: User; onOpen: () => void; children: ReactNode }) {
  const bulk = useBulk();
  return (
    <tr className={`click${bulk?.selected.has(u.id) ? ' selected' : ''}`} {...openable(bulkClick(bulk, u.id, onOpen), { role: false })}>
      {children}
    </tr>
  );
}

function UserEditor({ user, draft, onClose }: { user: User | null; draft?: GoogleRequest; onClose: () => void }) {
  const toast = useToast();
  const { staff, user: self } = useSession();
  const [displayName, setDisplayName] = useState(user?.displayName ?? (draft?.name || `מפק"צ ${staff.length + 1}`));
  const [title, setTitle] = useState(user?.title ?? '');
  const [username, setUsername] = useState(user?.username ?? (draft ? usernameOf(draft.email) : ''));
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>(user?.role ?? 'staff');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [email, setEmail] = useState(user?.email ?? draft?.email ?? '');
  const [active, setActive] = useState(user?.active ?? true);
  const [assignsFreely, setAssignsFreely] = useState(user?.assignsFreely ?? false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    try {
      if (user) await api.patch(`/api/users/${user.id}`, { displayName, title, username, role, phone, email, active, assignsFreely, ...(password ? { password } : {}) });
      else await api.post('/api/users', { displayName, title, username, ...(password ? { password } : {}), role, phone, email });
      toast({ title: user ? 'המשתמש עודכן' : 'המשתמש נוסף', body: user ? undefined : `שם משתמש: ${username}`, tone: 'green' });
      emitLocalChange('users');
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Modal
      title={user ? `עריכת ${user.displayName}` : 'משתמש חדש'}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-primary" onClick={() => void save()}>
            שמור
          </button>
          <button className="btn btn-ghost" onClick={onClose}>
            ביטול
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="שם תצוגה" required hint='כך יופיע במערכת ובזיהוי טקסט חופשי, לדוגמה: מפק"צ 2'>
          <input className="input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </Field>
        <Field label="תפקיד / כינוי" hint="לדוגמה: מפק״צ צוות 2 או שם מלא">
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="שם משתמש" required hint="אותיות לועזיות וספרות">
          <input className="input" dir="ltr" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" />
        </Field>
        <Field
          label={user ? 'סיסמה חדשה (לאיפוס)' : 'סיסמה זמנית'}
          required={!user && !email.trim()}
          hint={!user && email.trim() ? 'אפשר להשאיר ריק: הכניסה תהיה עם חשבון Google של המייל' : 'בכניסה הראשונה המשתמש יתבקש לבחור סיסמה אישית'}
        >
          <input className="input" dir="ltr" type="text" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" placeholder={user || email.trim() ? 'השאר ריק ללא שינוי' : 'לפחות 8 תווים, אותיות וספרה'} />
        </Field>
        <Field label="טלפון">
          <input className="input" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        <Field label="מייל" hint={draft ? 'החשבון שניסה להיכנס עם Google' : 'לכניסה עם חשבון Google (אם הופעלה)'}>
          <input className="input" dir="ltr" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="הרשאה">
          <Seg value={role} onChange={setRole} options={[{ value: 'staff', label: 'איש סגל' }, { value: 'commander', label: 'מפקד הקורס' }, { value: 'hq', label: 'מטה' }]} />
        </Field>
        {role === 'hq' && <div className="span-2 tiny muted">מטה: צפייה בכל המסכים בלבד - בלי לערוך, לכתוב או להוסיף.</div>}
        {user && (
          <label className="check span-2">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            משתמש פעיל (משתמש לא פעיל לא יכול להיכנס ולא מופיע בבחירת אחראי)
          </label>
        )}
        {user && role === 'staff' && (
          <label className="check span-2">
            <input type="checkbox" checked={assignsFreely} onChange={(e) => setAssignsFreely(e.target.checked)} />
            נותן/ת משימות לסגל בלי אישור (משימה של איש סגל לאיש סגל אחר מחכה שהשני יקבל אותה; מי שמסומן כאן - לא)
          </label>
        )}
        {user?.twoFactor && user.id !== self.id && (
          <div className="span-2 row wrap gap-6 two-step-reset">
            <Icon name="shield" size={16} />
            <span className="small grow">אימות דו-שלבי פעיל. אם הטלפון אבד ואין קודי גיבוי - אפשר לבטל, והמשתמש יפעיל מחדש.</span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={async () => {
                if (!(await ask({ title: `לבטל את האימות הדו-שלבי של ${user.displayName}?`, body: 'עד שיפעיל אותו מחדש, הכניסה תהיה בסיסמה בלבד.', confirm: 'ביטול האימות', danger: true }))) return;
                try {
                  await api.patch(`/api/users/${user.id}`, { resetTwoFactor: true });
                  toast({ title: 'האימות הדו-שלבי בוטל', tone: 'green' });
                  emitLocalChange('users');
                  onClose();
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              ביטול האימות
            </button>
          </div>
        )}
      </div>
      <div className="mt-12">
        <ErrorBox error={error} />
      </div>
    </Modal>
  );
}

function DomainsCard() {
  const { settings } = useSession();
  const toast = useToast();
  const [domains, setDomains] = useState(settings.domains);
  const [add, setAdd] = useState('');
  useEffect(() => {
    setDomains(settings.domains);
  }, [settings.domains]);
  const save = async (list: string[]) => {
    setDomains(list);
    try {
      await api.patch('/api/settings', { domains: list });
      emitLocalChange('settings');
    } catch (e) {
      toast({ title: (e as Error).message, tone: 'red' });
    }
  };
  return (
    <div className="card">
      <div className="card-head">
        <h3 className="grow">תחומי אחריות</h3>
      </div>
      <div className="card-body">
        <div className="chips">
          {domains.map((d) => (
            <span key={d} className="chip" style={{ cursor: 'default' }}>
              {d}
              <button className="icon-btn" style={{ width: 20, height: 20 }} aria-label={`הסר ${d}`} onClick={() => void save(domains.filter((x) => x !== d))}>
                <Icon name="x" size={12} />
              </button>
            </span>
          ))}
        </div>
        <form
          className="row mt-12"
          onSubmit={(e) => {
            e.preventDefault();
            const v = add.trim();
            if (v && !domains.includes(v)) void save([...domains, v]);
            setAdd('');
          }}
        >
          <input className="input" value={add} onChange={(e) => setAdd(e.target.value)} placeholder="תחום חדש (לדוגמה: רפואה)" style={{ maxWidth: 260 }} />
          <button className="btn" disabled={!add.trim()}>
            <Icon name="plus" /> הוסף
          </button>
        </form>
      </div>
    </div>
  );
}

/** The groups tasks go to together: a task given to one of them shows once, under its name. */
function StaffGroupsCard() {
  const { settings, users, user } = useSession();
  const toast = useToast();
  const resolved = useStaffGroups();
  const [groups, setGroups] = useState<StaffGroupDef[]>(settings.staffGroups);
  const [add, setAdd] = useState('');
  useEffect(() => {
    setGroups(settings.staffGroups);
  }, [settings.staffGroups]);
  const people = users.filter((u) => u.active);
  const save = async (list: StaffGroupDef[]) => {
    const before = groups;
    setGroups(list);
    try {
      await api.patch('/api/settings', { staffGroups: list });
      emitLocalChange('settings');
    } catch (e) {
      setGroups(before);
      toast({ title: (e as Error).message, tone: 'red' });
    }
  };
  const change = (id: string, patch: Partial<StaffGroupDef>) => void save(groups.map((g) => (g.id === id ? { ...g, ...patch } : g)));
  const rename = (g: StaffGroupDef, name: string) => {
    const v = name.trim();
    if (!v || v === g.name) return;
    if (groups.some((x) => x.id !== g.id && x.name === v)) return toast({ title: 'כבר יש קבוצה בשם הזה', tone: 'red' });
    change(g.id, { name: v });
  };
  return (
    <div className="card" id="groups">
      <div className="card-head">
        <Icon name="users" />
        <h3 className="grow">קבוצות סגל</h3>
      </div>
      <div className="card-body col gap-16">
        <p className="small muted" style={{ margin: 0 }}>
          משימה שניתנה לכמה אנשים מופיעה ברשימות פעם אחת, עם שם הקבוצה שלה בעמודה &quot;קבוצה&quot; - ולא כשורה לכל אחד. בחלון משימה חדשה אפשר לבחור קבוצה בלחיצה.
        </p>
        {groups.map((g) => {
          const members = resolved.find((r) => r.id === g.id)?.memberIds ?? [];
          return (
            <div key={g.id} className="col gap-6 group-def">
              <div className="row gap-8 wrap">
                <input
                  className="input"
                  defaultValue={g.name}
                  key={g.name}
                  aria-label="שם הקבוצה"
                  maxLength={40}
                  style={{ maxWidth: 220, fontWeight: 600 }}
                  onBlur={(e) => rename(g, e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                />
                <span className="small muted grow">{STAFF_GROUP_RULE_LABELS[g.rule]}</span>
                {g.rule === 'custom' && (
                  <button
                    className="icon-btn"
                    aria-label={`מחיקת הקבוצה ${g.name}`}
                    title="מחיקת הקבוצה"
                    onClick={async () => {
                      if (await ask({ title: `למחוק את הקבוצה "${g.name}"?`, body: 'המשימות עצמן לא נמחקות - הן פשוט יוצגו עם שמות האנשים.', confirm: 'מחיקה', danger: true })) void save(groups.filter((x) => x.id !== g.id));
                    }}
                  >
                    <Icon name="trash" size={16} />
                  </button>
                )}
              </div>
              {g.rule === 'custom' ? (
                <div className="chips">
                  {people.map((u) => {
                    const on = g.memberIds.includes(u.id);
                    return (
                      <button
                        key={u.id}
                        type="button"
                        className={`chip${on ? ' on' : ''}`}
                        aria-pressed={on}
                        onClick={() => change(g.id, { memberIds: on ? g.memberIds.filter((x) => x !== u.id) : [...g.memberIds, u.id] })}
                      >
                        {u.id === user.id ? `אני (${u.displayName})` : u.displayName}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="small">
                  {members.length ? members.map((id) => users.find((u) => u.id === id)?.displayName ?? '').join(', ') : <span className="muted">{g.rule === 'teamCommanders' ? 'אין עדיין צוות עם מפקד - מגדירים במסך הצוערים' : 'אין אנשי סגל פעילים'}</span>}
                </div>
              )}
              {g.rule === 'custom' && g.memberIds.length < 2 && <span className="tiny text-orange">בחר לפחות שני אנשים כדי שמשימות יופיעו תחת הקבוצה</span>}
            </div>
          );
        })}
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            const v = add.trim();
            if (!v) return;
            if (groups.some((g) => g.name === v)) return toast({ title: 'כבר יש קבוצה בשם הזה', tone: 'red' });
            void save([...groups, { id: `g${Date.now().toString(36)}`, name: v, rule: 'custom', memberIds: [] }]);
            setAdd('');
          }}
        >
          <input className="input" value={add} onChange={(e) => setAdd(e.target.value)} placeholder="קבוצה חדשה (לדוגמה: צוות הדרכה)" maxLength={40} style={{ maxWidth: 260 }} />
          <button className="btn" disabled={!add.trim()}>
            <Icon name="plus" /> הוסף
          </button>
        </form>
      </div>
    </div>
  );
}

/** what the staff (team commanders and the lateral staff) may do beyond their own work: a switch for each,
 *  and beside them what stays the commander's whatever is set (shared/permissions.ts) */
function PermissionsCard() {
  const { settings } = useSession();
  const toast = useToast();
  // a switch moves at once; it settles when the saved settings come back (or moves back if saving failed)
  const [pending, setPending] = useState<Partial<Record<StaffAbility, boolean>>>({});
  useEffect(() => {
    setPending((p) => {
      const left = Object.entries(p).filter(([k, v]) => staffMay(settings.staffPermissions, k as StaffAbility) !== v);
      return left.length === Object.keys(p).length ? p : Object.fromEntries(left);
    });
  }, [settings.staffPermissions]);
  const set = async (a: AbilityInfo, on: boolean) => {
    setPending((p) => ({ ...p, [a.key]: on }));
    try {
      // what was switched just before and is still saving goes in too
      await api.patch('/api/settings', { staffPermissions: { ...settings.staffPermissions, ...pending, [a.key]: on } });
      emitLocalChange('settings');
      toast({ title: on ? `פתוח לסגל: ${a.label}` : `רק שלך: ${a.label}`, tone: 'green' });
    } catch (e) {
      setPending((p) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== a.key)));
      toast({ title: (e as Error).message, tone: 'red' });
    }
  };
  return (
    <div className="card">
      <div className="card-head">
        <Icon name="lock" />
        <h3 className="grow">הרשאות הסגל</h3>
      </div>
      <div className="card-body col gap-16">
        <p className="small">
          מה המפק"צים והסגל הרוחבי יכולים לעשות מעבר לעבודה שלהם. כל אחד תמיד מנהל את מה שבאחריותו - המשימות שפתח, הצוות שלו, השבוע או הציר שהוא אחראי עליהם.
        </p>
        {ABILITY_GROUPS.map((g) => (
          <div key={g.title} className="perm-group">
            <span className="label-caps">{g.title}</span>
            {g.abilities.map((a) => {
              const on = pending[a.key] ?? staffMay(settings.staffPermissions, a.key);
              return (
                <div key={a.key} className={`perm-row${on ? ' is-on' : ''}`}>
                  <div className="grow col">
                    <span className="small strong">{a.label}</span>
                    <span className="tiny muted">{a.hint}</span>
                  </div>
                  <span className="tiny muted perm-state" aria-hidden="true">
                    {on ? 'גם הסגל' : 'רק אני'}
                  </span>
                  <label className="switch" title={on ? 'פתוח לסגל - לחיצה סוגרת' : 'רק שלך - לחיצה פותחת לסגל'}>
                    <input type="checkbox" role="switch" checked={on} onChange={(e) => void set(a, e.target.checked)} />
                    <span className="switch-track" aria-hidden="true" />
                    <span className="sr-only">{a.label} - פתוח לסגל</span>
                  </label>
                </div>
              );
            })}
          </div>
        ))}
        <div className="perm-group">
          <span className="label-caps">ציונים</span>
          <GradeEditorsLine className="" />
        </div>
        <div className="perm-group">
          <span className="label-caps">תקפ״צ</span>
          <TakpatzManagersLine className="" />
        </div>
        <div className="perm-locked">
          <span className="label-caps">
            <Icon name="lock" size={12} /> נשאר שלך בלבד
          </span>
          <div className="perm-locked-groups">
            {COMMANDER_ONLY.map((g) => (
              <div key={g.title} className="col gap-6">
                <span className="small strong">{g.title}</span>
                <ul className="perm-list tiny">
                  {g.items.map((i) => (
                    <li key={i}>{i}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="tiny muted">משימה שסימנת בה "נדרש אישור מפקד לסגירת המשימה" נסגרת רק באישור שלך - גם כשכל השאר פתוח לסגל.</p>
        </div>
      </div>
    </div>
  );
}

function BrowserNotificationsCard() {
  const toast = useToast();
  const { isCommander } = useSession();
  const state = usePushState();
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast({ title: ok, tone: 'green' });
    } catch (e) {
      toast({ title: (e as Error).message, tone: 'red' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card">
      <div className="card-head">
        <Icon name="bell" />
        <h3 className="grow">התראות לטלפון ולמחשב</h3>
        {state === 'on' && <span className="badge t-green">פעיל במכשיר הזה</span>}
      </div>
      <div className="card-body col gap-12">
        <p className="small">כל התראה שמגיעה אליך במערכת מגיעה גם לטלפון, גם כשהאפליקציה סגורה: משימה חדשה, תזכורות לפני דד-ליין, איחורים, חסמים, בקשות שמחכות לך ועדכונים על מה שבאחריותך - בכל אחת כתוב על מה היא ומה הדד-ליין. ובכל בוקר (בין 7 ל-8) - רשימת המשימות שלך: מה באיחור, מה להיום ומה בשבוע הקרוב, כל אחת עם הדד-ליין שלה.</p>
        {IS_DEMO ? (
          <p className="small muted">בגרסת ההדגמה ההתראות מופיעות בתוך המערכת. התראות לטלפון פועלות במערכת המותקנת על שרת עם HTTPS.</p>
        ) : state === 'install' ? (
          <div className="info-box">
            באייפון ההתראות מגיעות רק לאפליקציה שבמסך הבית: מתקינים אותה (ב<a href="#part-app">"אפליקציה בטלפון"</a> כאן למעלה), פותחים מהאייקון ומפעילים כאן את ההתראות.
          </div>
        ) : state === 'unsupported' ? (
          <p className="small muted">הדפדפן הזה לא תומך בהתראות. התראות ימשיכו להופיע בתוך המערכת.</p>
        ) : state === 'denied' ? (
          <p className="small text-red">ההתראות חסומות בדפדפן. אפשרו אותן בהגדרות האתר (סמל המנעול ליד הכתובת, או בהגדרות הטלפון - התראות) ונסו שוב.</p>
        ) : (
          <div className="row wrap gap-6">
            {state !== 'on' ? (
              <button className="btn btn-primary" disabled={busy || state === 'loading'} onClick={() => void act(() => turnPushOn({ test: true }), 'ההתראות הופעלו במכשיר הזה - נשלחה התראת בדיקה')}>
                <Icon name="bell" /> הפעלת התראות במכשיר הזה
              </button>
            ) : (
              <>
                <button className="btn" disabled={busy} onClick={() => void act(() => api.post('/api/push/test'), 'נשלחה התראת בדיקה')}>
                  שליחת התראת בדיקה
                </button>
                <button className="btn btn-ghost" disabled={busy} onClick={() => void act(turnPushOff, 'ההתראות כובו במכשיר הזה')}>
                  כיבוי במכשיר הזה
                </button>
              </>
            )}
          </div>
        )}
        {isCommander && !IS_DEMO && <StaffPushStatus />}
      </div>
    </div>
  );
}

/** the commander: who on the staff gets them on the phone, and who has not turned them on yet */
function StaffPushStatus() {
  const { data } = useApi<User[]>('/api/users?all=1', ['users']);
  if (!data) return null;
  const active = data.filter((u) => u.active);
  const on = active.filter((u) => (u.pushDevices ?? 0) > 0);
  const off = active.filter((u) => !u.pushDevices);
  return (
    <div className="push-staff col gap-6">
      <div className="row gap-6 small">
        <span className="strong grow">אצל הסגל</span>
        <span className={`badge${off.length ? '' : ' t-green'}`}>
          {on.length} מתוך {active.length} קיבלו התראות לטלפון
        </span>
      </div>
      {off.length > 0 && (
        <p className="tiny muted">
          עוד לא הפעילו: {off.map((u) => u.displayName).join(', ')}. כשהם נכנסים מהטלפון, מסך הבית מציע להם להפעיל בלחיצה (באייפון - אחרי התקנת האפליקציה).
        </p>
      )}
    </div>
  );
}

function DemoDataCard() {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const reset = async () => {
    if (!armed) return setArmed(true);
    setBusy(true);
    await demoHooks.reset?.();
  };
  return (
    <div className="card">
      <div className="card-head">
        <Icon name="history" />
        <h3 className="grow">נתוני ההדגמה</h3>
      </div>
      <div className="card-body row wrap">
        <p className="small grow">זו גרסת הדגמה: כל הנתונים נשמרים רק בדפדפן הזה ואינם משותפים עם אנשים אחרים. איפוס מוחק את השינויים ומחזיר את קורס הדוגמה עם תאריכים של היום.</p>
        <button className={`btn${armed ? ' btn-danger' : ''}`} disabled={busy} onClick={() => void reset()} onBlur={() => setArmed(false)}>
          {armed ? 'לחצו שוב לאישור האיפוס' : 'איפוס נתוני ההדגמה'}
        </button>
      </div>
    </div>
  );
}

function BackupCard() {
  return IS_DEMO ? <DemoDataCard /> : <Backups />;
}

const SNAPSHOT_LABELS: Record<SnapshotLabel, string> = {
  auto: 'אוטומטי',
  manual: 'ידני',
  before_delete: 'לפני מחיקה מרוכזת',
  before_restore: 'לפני שחזור',
  archive: 'קורס קודם',
};
const ALL_TOPICS = ['tasks', 'weeks', 'events', 'templates', 'recurring', 'users', 'settings', 'requests', 'cadets', 'debriefs', 'documents', 'announcements', 'alignment', 'plans', 'weekly', 'entries'];

/** Snapshots of the whole database: taken automatically, and restored from here (server/src/snapshots.ts). */
function Backups() {
  const toast = useToast();
  const list = useApi<SnapshotInfo[]>('/api/admin/snapshots', ['settings']);
  const [busy, setBusy] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const snaps = list.data ?? [];
  const shown = all ? snaps : snaps.slice(0, 8);

  const take = async () => {
    setBusy('take');
    try {
      await api.post('/api/admin/snapshots', {});
      toast({ title: 'נשמר גיבוי של המצב הנוכחי', tone: 'green' });
      await list.reload();
    } catch (e) {
      toast({ title: (e as Error).message, tone: 'red' });
    } finally {
      setBusy(null);
    }
  };
  const restore = async (s: SnapshotInfo) => {
    const when = `${fmtDateTime(s.savedAt)} (${fmtAgo(s.savedAt)})`;
    const ok = await ask({
      title: `לשחזר את המערכת למצב של ${when}?`,
      body: 'כל מה שנוסף או שונה מאז יבוטל, לכל המשתמשים. המצב הנוכחי נשמר כגיבוי "לפני שחזור", כך שאפשר לחזור אליו.',
      confirm: 'שחזור',
      danger: true,
    });
    if (!ok) return;
    setBusy(s.id);
    try {
      await api.post(`/api/admin/snapshots/${encodeURIComponent(s.id)}/restore`, {});
      emitLocalChange(...ALL_TOPICS);
      toast({ title: 'המערכת שוחזרה', body: `למצב של ${when}`, tone: 'green' });
      await list.reload();
    } catch (e) {
      toast({ title: (e as Error).message, tone: 'red' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="card">
      <div className="card-head">
        <Icon name="history" />
        <h3 className="grow">גיבויים ושחזור</h3>
        <button className="btn btn-sm" onClick={() => void take()} disabled={!!busy}>
          גיבוי עכשיו
        </button>
        {/* the server sends it as an attachment, so following the link saves the file */}
        <a className="btn btn-sm" href="/api/admin/backup">
          <Icon name="download" /> הורדת עותק
        </a>
      </div>
      <div className="card-body">
        <p className="small muted" style={{ marginTop: 0 }}>
          המערכת שומרת גיבוי של כל הנתונים כל חצי שעה של עבודה, גיבוי אחד לכל יום במשך חודש, וגם רגע לפני מחיקה של הרבה פריטים יחד. אם משהו נמחק או השתבש - אפשר להחזיר מכאן את המצב מכל אחת מהנקודות האלה.
        </p>
        <ErrorBox error={list.error} />
        {list.data && snaps.length === 0 && <div className="small muted">עדיין אין גיבויים - הראשון יישמר אחרי השינוי הבא, או בלחיצה על "גיבוי עכשיו".</div>}
      </div>
      {shown.length > 0 && (
        <div className="list-plain">
          {shown.map((s) => (
            <div key={s.id} className="row snapshot-row">
              <div className="grow">
                <div className="strong small">{fmtDateTime(s.savedAt)}</div>
                <div className="tiny muted">
                  {fmtAgo(s.savedAt)}{GAP}{SNAPSHOT_LABELS[s.label] ?? s.label}{GAP}{Math.max(1, Math.round(s.bytes / 1024))} KB
                </div>
              </div>
              <button className="btn btn-sm" onClick={() => void restore(s)} disabled={!!busy}>
                {busy === s.id ? 'משחזר...' : 'שחזור'}
              </button>
            </div>
          ))}
          {snaps.length > shown.length && (
            <button className="btn btn-ghost btn-sm snapshot-more" onClick={() => setAll(true)}>
              כל הגיבויים ({snaps.length})
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** my phone and email - for the directory and the call buttons */
function ContactCard() {
  const { user, refresh } = useSession();
  const toast = useToast();
  const [phone, setPhone] = useState(user.phone);
  const [email, setEmail] = useState(user.email);
  const [error, setError] = useState<string | null>(null);
  useHashScroll('contact');
  const dirty = phone !== user.phone || email !== user.email;
  const save = async () => {
    setError(null);
    try {
      const saved = await api.patch<User>('/api/me/contact', { phone, email });
      // as the server keeps them (an email in small letters, spaces trimmed)
      setPhone(saved.phone);
      setEmail(saved.email);
      emitLocalChange('users');
      void refresh();
      toast({ title: 'פרטי הקשר נשמרו', tone: 'green' });
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="card" id="contact">
      <div className="card-head">
        <Icon name="phone" />
        <h3 className="grow">פרטי הקשר שלי</h3>
      </div>
      <form
        className="card-body col gap-12"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <span className="small muted">מופיעים באנשי הקשר של הקורס, עם חיוג ווואטסאפ בלחיצה.</span>
        <div className="form-grid">
          <Field label="טלפון">
            <input className="input" type="tel" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={30} placeholder="050-0000000" autoComplete="tel" />
          </Field>
          <Field label="מייל">
            <input className="input" type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={120} autoComplete="email" />
          </Field>
        </div>
        <ErrorBox error={error} />
        <FloatingActions>
          <button className="btn btn-primary btn-sm" disabled={!dirty}>
            שמירה
          </button>
        </FloatingActions>
      </form>
    </div>
  );
}

type RailChoice = 'expanded' | 'collapsed' | 'hover';
/** the side menu as it is now: the person's choice, or the screen's width */
const railChoice = (): RailChoice => {
  const fold = railPref() ?? (window.matchMedia('(max-width: 1279px)').matches ? 'collapsed' : 'expanded');
  return fold === 'expanded' ? 'expanded' : railHover() ? 'hover' : 'collapsed';
};

function AppearanceCard() {
  const [pref, setPref] = useState<ThemePref>(themePref);
  // the button in the top bar changes it too
  useEffect(() => onThemeChange(() => setPref(themePref())), []);
  // the side menu (a computer's): its button changes it too
  const phone = useMedia(BOTTOM_BAR_MEDIA);
  const [rail, setRail] = useState<RailChoice>(railChoice);
  useEffect(() => onRailChange(() => setRail(railChoice())), []);
  return (
    <div className="card">
      <div className="card-head">
        <h3 className="grow">מראה</h3>
      </div>
      <div className="card-body col gap-12">
        <div className="row wrap">
          <span className="grow small muted">בהיר, כהה (נוח בלילה ובשטח), או לפי ההגדרה של המכשיר. נשמר במכשיר הזה.</span>
          <Seg<ThemePref>
            value={pref}
            onChange={(v) => {
              setPref(v);
              setThemePref(v);
            }}
            options={[
              { value: 'auto', label: 'לפי המכשיר' },
              { value: 'light', label: 'בהיר' },
              { value: 'dark', label: 'כהה' },
            ]}
          />
        </div>
        {!phone && (
          <div className="row wrap">
            <span className="grow small muted">
              <b className="strong">סרגל הצד:</b> הנושאים, פתוח או מכווץ לסמלים - ומכווץ, הוא נפתח מעל הדף כשהעכבר עובר עליו ומתכווץ כשהעכבר יוצא. המסכים של כל נושא בלשוניות שבראש הדף.
            </span>
            <Seg<RailChoice>
              value={rail}
              onChange={(v) => {
                setRail(v);
                if (v !== 'expanded') setRailHover(v === 'hover');
                setRailPref(v === 'expanded' ? 'expanded' : 'collapsed');
              }}
              options={[
                { value: 'expanded', label: 'פתוח' },
                { value: 'collapsed', label: 'מכווץ' },
                { value: 'hover', label: 'מכווץ, נפתח במעבר עכבר' },
              ]}
            />
          </div>
        )}
      </div>
    </div>
  );
}

const inDevices = (n: number) => (n === 1 ? 'במכשיר אחד נוסף' : `ב-${n} מכשירים נוספים`);

function PasswordCard() {
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [error, setError] = useState<string | null>(null);
  const sessions = useApi<{ others: number }>('/api/auth/sessions');
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const r = await api.post<{ others: number }>('/api/auth/password', { current, next });
      toast({ title: 'הסיסמה עודכנה', body: r.others ? `החשבון נותק ${inDevices(r.others)} - שם צריך להתחבר עם הסיסמה החדשה.` : undefined, tone: 'green' });
      setCurrent('');
      setNext('');
      sessions.setData({ others: 0 });
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const endOthers = async () => {
    if (!(await ask({ title: 'להתנתק בכל המכשירים האחרים?', body: 'החיבור במכשיר הזה נשאר. בשאר המכשירים צריך יהיה להתחבר מחדש.', confirm: 'ניתוק', danger: true }))) return;
    try {
      const r = await api.post<{ others: number }>('/api/auth/sessions/end-others');
      toast({ title: r.others ? `החשבון נותק ${inDevices(r.others)}` : 'לא היו מכשירים נוספים מחוברים', tone: 'green' });
      sessions.setData({ others: 0 });
    } catch (err) {
      toast({ title: (err as Error).message, tone: 'red' });
    }
  };
  return (
    <form className="card" onSubmit={save}>
      <div className="card-head">
        <h3 className="grow">החשבון שלי - שינוי סיסמה</h3>
      </div>
      <div className="card-body form-grid">
        <Field label="סיסמה נוכחית">
          <input className="input" dir="ltr" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
        </Field>
        <Field label="סיסמה חדשה">
          <input className="input" dir="ltr" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
        </Field>
        <div className="span-2 row">
          <button className="btn" disabled={!current || next.length < 8}>
            עדכן סיסמה
          </button>
          <ErrorBox error={error} />
        </div>
        <div className="span-2 row wrap small" style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
          <span className="grow muted">
            {sessions.data?.others ? `החשבון מחובר גם ${inDevices(sessions.data.others)}.` : 'החשבון מחובר רק במכשיר הזה.'} מכשיר שאבד או מחשב משותף? אפשר לנתק אותו מכאן.
          </span>
          <button type="button" className="btn btn-sm" disabled={!sessions.data?.others} onClick={() => void endOthers()}>
            ניתוק המכשירים האחרים
          </button>
        </div>
      </div>
    </form>
  );
}
