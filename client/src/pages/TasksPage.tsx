// Section 6 - the course task repository, as a table, list or board, with filters.

import { useContext, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { PRIORITIES, PRIORITY_LABELS, STATUSES, STATUS_LABELS, type TaskStatus } from '@shared/constants';
import type { Task } from '@shared/types';
import { shortDate } from '@shared/dates';
import { DeadlineText, PriorityBadge, StatusBadge } from '../components/Badges';
import { Icon } from '../components/Icon';
import { useNewTask } from '../components/NewTask';
import { BulkCheck, bulkClick, BulkToggle, useBulk } from '../components/Bulk';
import { unlessHeld, useTaskMenu } from '../components/TaskMenu';
import { canQuickUpdate, doneNow, GroupTag, prefetchSubtasks, prefetchTask, ProgressBadge, SubtaskContext, SubtaskList, TaskBulkScope, TaskCheck, TaskList, useGroupTag, useLiveFlash, useSubtaskFold, useTaskTick } from '../components/TaskRow';
import { finishedJustNow, leaveClass, noteFinished, useLeaving, type LeavePhase } from '../lib/leaving';
import { useToast } from '../components/Toasts';
import { Empty, ErrorBox, Loading, openable, PageHead, Seg, Select } from '../components/ui';
import { api, qs } from '../lib/api';
import { saveSheet } from '../lib/sheet';
import { fmtDateTime } from '../lib/format';
import { emitLocalChange } from '../lib/realtime';
import { useSession } from '../lib/session';
import { useIncremental } from '../lib/incremental';
import { useApi, useTick } from '../lib/useApi';
import { foldTasks, groupLabel, type TaskView } from '../lib/taskGroups';

type View = 'table' | 'list' | 'board';
// a remembered view is a convenience: storage can be missing or blocked
function readPref(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writePref(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* not saved */
  }
}

const SCOPES: [string, string][] = [
  ['open', 'פתוחות'],
  ['overdue', 'באיחור'],
  ['today', 'להיום'],
  ['week', 'לשבוע הקרוב'],
  ['attention', 'חריגות'],
  ['scheduled', 'מתוזמנות'],
  ['done', 'הושלמו'],
  ['all', 'הכל'],
];

export function TasksPage() {
  const [params, setParams] = useSearchParams();
  const { staff, users, weeks, tracks, settings, can, user, userName } = useSession();
  const newTask = useNewTask();
  const toast = useToast();
  const [view, setView] = useState<View>(() => (window.innerWidth < 860 ? 'list' : ((readPref('kks.tasksView') as View | null) ?? 'table')));
  useTick();

  const f = {
    scope: params.get('scope') ?? 'open',
    owner: params.get('owner') ?? '',
    week: params.get('week') ?? '',
    track: params.get('track') ?? '',
    domain: params.get('domain') ?? '',
    status: params.get('status') ?? '',
    priority: params.get('priority') ?? '',
    q: params.get('q') ?? '',
    routine: params.get('routine') ?? '0',
  };
  const set = (k: keyof typeof f, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  const url = `/api/tasks${qs({
    scope: f.scope === 'all' ? undefined : f.scope,
    owner: f.owner,
    week: f.week,
    track: f.track,
    domain: f.domain,
    status: f.status,
    priority: f.priority,
    q: f.q,
    recurring: f.routine === '1' ? undefined : '0',
  })}`;
  const { data, error, loading } = useApi<Task[]>(url, ['tasks', 'weeks', 'events', 'cadets', 'debriefs', 'users', 'settings']);
  // a task given to a group is one row, under the group's name - unless the list is one person's
  const collapse = !f.owner;
  // a task's parts are not rows of their own: under it, opened by a tap on it
  const { tops, fold } = useSubtaskFold(data);
  const rows = useMemo(() => foldTasks(tops, user.id, collapse), [tops, collapse, user.id]);
  const changeView = (v: View) => {
    setView(v);
    writePref('kks.tasksView', v);
  };
  const people = can('tasks') ? users : staff;
  const active = [f.owner, f.week, f.track, f.domain, f.status, f.priority, f.q].filter(Boolean).length;
  const [filtersOpen, setFiltersOpen] = useState(false);

  return (
    <TaskBulkScope tasks={data ?? []} collapse={collapse}>
    <div className="page">
      <PageHead
        title="כל המשימות"
        sub={data ? `${rows.length} משימות` : undefined}
        actions={
          <>
            {/* on a phone: beside the scopes below */}
            <BulkToggle className="hide-mobile" />
            <Seg
              value={view}
              onChange={changeView}
              options={[
                { value: 'table', label: 'טבלה', icon: 'tasks' },
                { value: 'list', label: 'רשימה', icon: 'layers' },
                { value: 'board', label: 'לוח', icon: 'board' },
              ]}
            />
            <button
              className="btn hide-mobile"
              onClick={() => data && exportCsv(data, userName).catch((e: Error) => toast({ title: e.message, tone: 'red' }))}
              disabled={!data?.length}
              title="ייצוא הרשימה המסוננת - נפתח ב-Google Sheets ובאקסל"
            >
              <Icon name="download" /> Sheets / אקסל
            </button>
            <button className="btn btn-primary" onClick={() => newTask({ weekId: f.week ? Number(f.week) : undefined })}>
              <Icon name="plus" /> משימה
            </button>
          </>
        }
      />
      {/* the scopes, and on a phone the filters and selecting beside them: one line before the tasks */}
      <div className="list-tools mb-12">
        <div className="chips chips-scroll">
          {SCOPES.map(([v, l]) => (
            <button key={v} className={`chip${f.scope === v ? ' on' : ''}${v === 'overdue' && f.scope === v ? ' t-red' : ''}`} onClick={() => set('scope', v === 'open' ? '' : v)}>
              {l}
            </button>
          ))}
        </div>
        <button className={`btn btn-sm only-mobile${active ? ' is-set' : ''}`} onClick={() => setFiltersOpen(!filtersOpen)} aria-expanded={filtersOpen} aria-label={active ? `סינון - ${active} פעילים` : 'סינון'}>
          <Icon name="filter" /> {active ? active : 'סינון'}
        </button>
        <BulkToggle className="btn-sm only-mobile" />
      </div>
      <div className={`filters${filtersOpen ? '' : ' mobile-collapsed'}`}>
        <input className="input" placeholder="מילת מפתח..." value={f.q} onChange={(e) => set('q', e.target.value)} aria-label="חיפוש במשימות" />
        <Select className="select" value={f.owner} onChange={(e) => set('owner', e.target.value)} aria-label="איש סגל">
          <option value="">כל הסגל</option>
          {people.map((u) => (
            <option key={u.id} value={u.id}>
              {u.displayName}
            </option>
          ))}
        </Select>
        <Select className="select" value={f.week} onChange={(e) => set('week', e.target.value)} aria-label="שבוע">
          <option value="">כל השבועות</option>
          <option value="none">ללא שבוע</option>
          {weeks.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </Select>
        <Select className="select" value={f.track} onChange={(e) => set('track', e.target.value)} aria-label="ציר">
          <option value="">כל הצירים</option>
          <option value="none">ללא ציר</option>
          {tracks.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </Select>
        <Select className="select" value={f.domain} onChange={(e) => set('domain', e.target.value)} aria-label="תחום">
          <option value="">כל התחומים</option>
          {settings.domains.map((d) => (
            <option key={d}>{d}</option>
          ))}
        </Select>
        <Select className="select" value={f.status} onChange={(e) => set('status', e.target.value)} aria-label="סטטוס">
          <option value="">כל הסטטוסים</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABELS[s]}
            </option>
          ))}
          <option value="overdue">באיחור</option>
        </Select>
        <Select className="select" value={f.priority} onChange={(e) => set('priority', e.target.value)} aria-label="עדיפות">
          <option value="">כל העדיפויות</option>
          {PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {PRIORITY_LABELS[p]}
            </option>
          ))}
        </Select>
        <label className="check small">
          <input type="checkbox" checked={f.routine === '1'} onChange={(e) => set('routine', e.target.checked ? '1' : '')} />
          כולל משימות שגרה
        </label>
        {active > 0 && (
          <button className="btn btn-ghost btn-sm" onClick={() => setParams(f.scope !== 'open' ? { scope: f.scope } : {}, { replace: true })}>
            <Icon name="x" /> נקה סינון
          </button>
        )}
      </div>
      <ErrorBox error={error} />
      {loading && !data ? (
        <Loading rows={6} />
      ) : !data?.length ? (
        <Empty icon="filter" title="אין משימות" text="אין משימות שתואמות את הסינון." />
      ) : (
        <SubtaskContext.Provider value={fold}>
          {view === 'list' ? <TaskList tasks={tops} collapse={collapse} /> : view === 'table' ? <TaskTable rows={rows} /> : <Board rows={rows} />}
        </SubtaskContext.Provider>
      )}
    </div>
    </TaskBulkScope>
  );
}

function TaskTable({ rows }: { rows: TaskView[] }) {
  const { userName } = useSession();
  const [sort, setSort] = useState<'deadline' | 'priority' | 'owner' | 'group' | 'status'>('deadline');
  const sorted = useMemo(() => {
    const rank = { low: 0, normal: 1, high: 2, critical: 3 };
    const list = [...rows];
    const owner = (r: TaskView) => (r.folded ? '' : r.task.ownerName);
    const group = (r: TaskView) => groupLabel(r.task, userName) || '\uffff';
    const byDeadline = (a: TaskView, b: TaskView) => a.task.deadline.localeCompare(b.task.deadline);
    if (sort === 'priority') list.sort((a, b) => rank[b.task.priority] - rank[a.task.priority] || byDeadline(a, b));
    else if (sort === 'owner') list.sort((a, b) => owner(a).localeCompare(owner(b), 'he') || byDeadline(a, b));
    // tasks of the same group together, people on their own last
    else if (sort === 'group') list.sort((a, b) => group(a).localeCompare(group(b), 'he') || byDeadline(a, b));
    else if (sort === 'status') list.sort((a, b) => STATUSES.indexOf(a.task.status) - STATUSES.indexOf(b.task.status) || byDeadline(a, b));
    else list.sort(byDeadline);
    return list;
  }, [rows, sort, userName]);
  // ticked done here and gone from the table: it stays a moment, done, and fades
  const leaving = useLeaving(sorted, (r) => r.task.id, (id, last) => finishedJustNow('tasks', id) && { ...last, task: doneNow(last.task) });
  const { shown, more } = useIncremental(leaving.rows);
  const th = (key: typeof sort, label: string) => (
    <th>
      <button className="btn btn-ghost btn-sm" style={{ padding: 0, height: 'auto', fontSize: 12, color: sort === key ? 'var(--ink)' : undefined }} onClick={() => setSort(key)}>
        {label} {sort === key && '↓'}
      </button>
    </th>
  );
  return (
    <div className="card" style={{ overflowX: 'auto' }}>
      <table className="table tasks-table">
        <thead>
          <tr>
            <th className="tone-cell" />
            <th>משימה</th>
            {th('owner', 'אחראי')}
            {th('group', 'קבוצה')}
            <th>יצר</th>
            <th>תחום</th>
            <th>שבוע</th>
            {th('deadline', 'דד-ליין')}
            {th('priority', 'עדיפות')}
            {th('status', 'סטטוס')}
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => (
            <TaskTableRows key={r.task.id} t={r.task} folded={r.folded} leaving={leaving.phaseOf(r.task.id)} />
          ))}
        </tbody>
      </table>
      {more}
    </div>
  );
}

/**
 * A task's row, and under it its parts while opened: one row across the table holding the same short panel
 * as the list - drawn so it never widens a column, so nothing in the table moves as it opens
 */
function TaskTableRows({ t, folded, leaving }: { t: Task; folded: boolean; leaving?: LeavePhase }) {
  const fold = useContext(SubtaskContext);
  const has = !!fold?.has(t);
  return (
    <>
      <TaskTableRow t={t} folded={folded} leaving={leaving} />
      {has && (
        <tr className={`subtask-fold-row${fold?.open.has(t.id) ? ' is-open' : ''}`}>
          <td colSpan={10}>
            <SubtaskList task={t} />
          </td>
        </tr>
      )}
    </>
  );
}

function TaskTableRow({ t, folded, leaving }: { t: Task; folded: boolean; leaving?: LeavePhase }) {
  const navigate = useNavigate();
  const fold = useContext(SubtaskContext);
  const parts = !!fold?.has(t);
  const partsOpen = parts && !!fold?.open.has(t.id);
  const bulk = useBulk();
  const tick = useTaskTick(t, folded);
  const tag = useGroupTag(t, !folded);
  const flash = useLiveFlash(`${t.status}|${t.deadline}|${t.ownerId}|${t.title}|${t.priority}|${t.overdue}`);
  const menu = useTaskMenu(t, tick, bulk?.active || folded, fold ? () => fold.show(t.id) : undefined);
  return (
    <tr
      className={`click t-${tick.done ? 'green' : t.tone}${bulk?.selected.has(t.id) ? ' selected' : ''}${tick.done ? ' is-done' : ''}${flash ? ' flash' : ''}${menu.lifted ? ' is-lifted' : ''}${leaving ? ' is-finished' : ''}${leaving === 'fold' ? ' is-folding' : ''}${partsOpen ? ' parts-open' : ''}`}
      {...openable(bulkClick(bulk, t.id, unlessHeld(menu, () => (parts ? fold!.toggle(t.id) : navigate(`/tasks/${t.id}`)))), { role: false })}
      aria-expanded={parts ? partsOpen : undefined}
      {...menu.bind}
      onPointerEnter={() => (prefetchTask(t.id), parts && prefetchSubtasks(t.id))}
      onFocus={() => (prefetchTask(t.id), parts && prefetchSubtasks(t.id))}
    >
      <td className="tone-cell" />
      <td className="tasks-table-title">
        {/* the check beside the title, and under the title - in its own column - how many parts it has */}
        <div className="tt-cell">
          {bulk?.active ? <BulkCheck id={t.id} /> : <TaskCheck task={t} tick={tick} small />}
          <span className="strong" style={{ textDecoration: tick.done ? 'line-through' : undefined }}>
            {t.title}
          </span>
          {t.subtaskTotal > 0 && (
            <span className={`tt-sub nums${parts ? ' subtask-count' : ''}`}>
              {t.subtaskDone}/{t.subtaskTotal} משימות משנה
              {parts && <Icon name="chevronDown" size={13} className="subtask-chev" />}
            </span>
          )}
          {t.scheduled && t.startDate && (
            <span className="tt-sub task-starts" title="עד אז מוסתרת מהאחראי - תופיע לו ב-07:00 באותו יום, עם התראה">
              <Icon name="clock" size={12} /> מתחילה ב-{shortDate(t.startDate)}
            </span>
          )}
        </div>
      </td>
      <td className="nowrap">{folded ? <GroupDone t={t} /> : t.ownerName}</td>
      <td className="nowrap">
        {tag ? (
          <span className="row gap-6">
            <GroupTag label={tag} />
            {!folded && <ProgressBadge task={t} />}
          </span>
        ) : (
          <span className="faint">-</span>
        )}
      </td>
      <td className="small muted nowrap">{t.createdByName}</td>
      <td className="small nowrap">{t.domain || <span className="faint">-</span>}</td>
      <td className="small">{t.weekName || <span className="faint">-</span>}</td>
      <td style={{ whiteSpace: 'nowrap' }}>
        <span className="task-meta" style={{ marginTop: 0 }}>
          <DeadlineText task={t} />
        </span>
      </td>
      <td>
        <PriorityBadge priority={t.priority} hideNormal={false} />
      </td>
      <td style={{ whiteSpace: 'nowrap' }}>
        <span className="row gap-4">
          <StatusBadge status={tick.done ? 'done' : t.status} overdue={!tick.done && t.overdue} />
        </span>
      </td>
      {menu.menu}
    </tr>
  );
}

/** a row for a whole group, in the owner's column: how many have done theirs */
function GroupDone({ t }: { t: Task }) {
  const { userName } = useSession();
  const left = t.groupCopies.filter((c) => !c.done).map((c) => userName(c.ownerId));
  const done = t.groupCopies.length - left.length;
  return (
    <span className="small muted" title={left.length ? `עוד לא: ${left.join(', ')}` : undefined}>
      {done === t.groupCopies.length ? 'כולם השלימו' : `${done} מתוך ${t.groupCopies.length} השלימו`}
    </span>
  );
}

const BOARD_COLUMNS: TaskStatus[] = ['todo', 'in_progress', 'waiting', 'pending_approval', 'done'];

function Board({ rows }: { rows: TaskView[] }) {
  const navigate = useNavigate();
  const toast = useToast();
  const { user, isCommander } = useSession();
  const [over, setOver] = useState<TaskStatus | null>(null);

  const drop = async (taskId: number, to: TaskStatus) => {
    setOver(null);
    const row = rows.find((x) => x.task.id === taskId);
    if (!row || row.task.status === to) return;
    // a whole group's card moves as its people do their copies
    if (row.folded) return toast({ title: 'משימה של קבוצה מתקדמת כשכל אחד מעדכן את שלו', body: 'פתח אותה כדי לראות מי השלים', tone: 'blue' });
    const t = row.task;
    if (!canQuickUpdate(t, user.id, isCommander)) return toast({ title: 'רק האחראים יכולים לעדכן סטטוס', tone: 'red' });
    let action: string | null = null;
    if (to === 'in_progress' && t.status === 'todo') action = 'start';
    else if (to === 'in_progress' && t.status === 'waiting') action = 'unblock';
    else if (to === 'done' || to === 'pending_approval') action = t.status === 'pending_approval' ? 'approve' : 'complete';
    else if (to === 'waiting') {
      toast({ title: 'סימון חסם דורש הסבר - פתח את המשימה', tone: 'blue' });
      return navigate(`/tasks/${t.id}`);
    }
    if (!action) return toast({ title: 'מעבר זה לא אפשרי מהלוח', tone: 'red' });
    try {
      const d = await api.post<{ task: Task }>(`/api/tasks/${t.id}/transition`, { action });
      // closed: it goes from its column done, folding
      if (d.task?.status === 'done') noteFinished('tasks', [t.id]);
      emitLocalChange('tasks');
    } catch (e) {
      toast({ title: (e as Error).message, tone: 'red' });
    }
  };

  return (
    <div className="board">
      {BOARD_COLUMNS.map((col) => {
        const list = rows.filter((r) => r.task.status === col);
        return (
          <div
            key={col}
            className={`board-col${over === col ? ' drop' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(col);
            }}
            onDragLeave={() => setOver(null)}
            onDrop={(e) => void drop(Number(e.dataTransfer.getData('text/plain')), col)}
          >
            <div className="board-col-head">
              <StatusBadge status={col} />
              <span className="mono tiny muted">{list.length}</span>
            </div>
            <BoardCards rows={list} />
          </div>
        );
      })}
    </div>
  );
}

function BoardCards({ rows }: { rows: TaskView[] }) {
  // ticked done here and gone from the column: it stays a moment, done, and folds away
  const leaving = useLeaving(rows, (r) => r.task.id, (id, last) => finishedJustNow('tasks', id) && { ...last, task: doneNow(last.task) });
  const { shown, more } = useIncremental(leaving.rows, 60);
  return (
    <>
      {shown.map((r) => (
        <div key={r.task.id} className={leaveClass(leaving.phaseOf(r.task.id))}>
          <BoardCard t={r.task} folded={r.folded} />
        </div>
      ))}
      {more}
    </>
  );
}

function BoardCard({ t, folded }: { t: Task; folded: boolean }) {
  const navigate = useNavigate();
  const bulk = useBulk();
  const tick = useTaskTick(t, folded);
  const tag = useGroupTag(t, !folded);
  const flash = useLiveFlash(`${t.status}|${t.deadline}|${t.ownerId}|${t.title}|${t.priority}|${t.overdue}`);
  const menu = useTaskMenu(t, tick, bulk?.active || folded);
  return (
    <div
      className={`board-card t-${tick.done ? 'green' : t.tone}${bulk?.selected.has(t.id) ? ' selected' : ''}${tick.done ? ' is-done' : ''}${flash ? ' flash' : ''}${menu.lifted ? ' is-lifted' : ''}`}
      draggable={!bulk?.active && !folded}
      onDragStart={(e) => e.dataTransfer.setData('text/plain', String(t.id))}
      {...openable(bulkClick(bulk, t.id, unlessHeld(menu, () => navigate(`/tasks/${t.id}`))))}
      {...menu.bind}
      onPointerEnter={() => prefetchTask(t.id)}
      onFocus={() => prefetchTask(t.id)}
    >
      <div className="task-title row gap-6">
        {bulk?.active ? <BulkCheck id={t.id} /> : <TaskCheck task={t} tick={tick} small />}
        <span style={{ textDecoration: tick.done ? 'line-through' : undefined }}>{t.title}</span>
      </div>
      <div className="task-meta dotted">
        {!folded && <span>{t.ownerName}</span>}
        {tag && <GroupTag label={tag} className={folded ? '' : 'sep'} />}
        <span className="sep">
          <DeadlineText task={t} />
        </span>
      </div>
      <div className="row gap-4 mt-8 wrap">
        <ProgressBadge task={t} />
        <PriorityBadge priority={t.priority} />
        {t.overdue && <span className="badge t-red">באיחור</span>}
        {t.domain && <span className="badge">{t.domain}</span>}
      </div>
      {menu.menu}
    </div>
  );
}

// each person's copy on its own line - the group in its own column - so it can be followed in the sheet
function exportCsv(tasks: Task[], userName: (id: number) => string) {
  return saveSheet(
    'משימות',
    ['משימה', 'אחראי', 'קבוצה', 'משתתפים', 'יצר', 'תחום', 'שבוע', 'דד-ליין', 'עדיפות', 'סטטוס', 'באיחור', 'הושלמה'],
    tasks.map((t) => [
      t.title,
      t.ownerName,
      groupLabel(t, userName),
      t.participantIds.map(userName).join(', '),
      t.createdByName,
      t.domain,
      t.weekName ?? '',
      fmtDateTime(t.deadline),
      PRIORITY_LABELS[t.priority],
      STATUS_LABELS[t.status],
      t.overdue ? 'כן' : '',
      t.completedAt ? fmtDateTime(t.completedAt) : '',
    ]),
  );
}
