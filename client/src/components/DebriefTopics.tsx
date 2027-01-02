// A debrief's points for discussion (נקודות לדיון), as the weekly's topics: anyone on the staff raises one while
// the debrief is a draft; in the debrief it is marked discussed with what was decided, and a task where one
// follows. The same part in every debrief - the general one and the forms (server: debriefs.ts).

import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { DebriefDetail, DebriefTopic } from '@shared/types';
import { CheckMark } from './CheckMark';
import { ask } from './Confirm';
import { DoneDrawer } from './DoneDrawer';
import { Icon } from './Icon';
import { useNewTask } from './NewTask';
import { useToast } from './Toasts';
import { ErrorBox, Field, Modal } from './ui';
import { api } from '../lib/api';
import { GAP, fmtAgo } from '../lib/format';
import { emitLocalChange } from '../lib/realtime';

export const TOPICS_TITLE = 'נקודות לדיון';

/** the part: its number where the debrief is a numbered form, the weekly's hand otherwise */
export function DebriefTopics({ data, setData, id, n }: { data: DebriefDetail; setData: (d: DebriefDetail) => void; id: string; n?: number }) {
  const [editing, setEditing] = useState<DebriefTopic | null>(null);
  const topics = data.topics;
  const open = topics.filter((t) => !t.done);
  const done = topics.filter((t) => t.done);
  const all = topics.length > 0 && !open.length;
  return (
    <section className="card dsec debrief-topics" id={id} aria-labelledby={`${id}-h`}>
      <div className="card-head">
        {n ? <span className="dsec-num">{n}</span> : <Icon name="hand" />}
        <h2 className="grow" id={`${id}-h`}>
          {TOPICS_TITLE}
        </h2>
        {topics.length > 0 && (
          <span className={`weekly-progress${all ? ' is-all' : ''}`} title={`נדונו ${done.length} מתוך ${topics.length}`}>
            <span className="mono tiny">
              {done.length}/{topics.length}
            </span>
            <span className="mini-bar" aria-hidden="true">
              <i style={{ width: `${(done.length / topics.length) * 100}%` }} />
            </span>
          </span>
        )}
      </div>
      <div className="card-body col gap-12">
        {data.canAddTopic && <p className="tiny muted weekly-hint no-print">מה שעלה ורוצים לדון בו בתחקיר. כל אחד בסגל יכול להוסיף; בתחקיר מסמנים ״נדון״ וכותבים מה הוחלט.</p>}
        {!topics.length ? (
          <p className="small muted">{data.canAddTopic ? 'אין עדיין נקודות לדיון.' : 'לא עלו נקודות לדיון.'}</p>
        ) : open.length ? (
          <ul className="weekly-items">
            {open.map((t) => (
              <TopicRow key={t.id} topic={t} onEdit={setEditing} setData={setData} />
            ))}
          </ul>
        ) : (
          <p className="small weekly-all-settled">
            <CheckMark size={16} /> כל הנקודות נדונו.
          </p>
        )}
        {done.length > 0 && (
          <DoneDrawer id={`debrief-${data.debrief.id}-topics-done`} count={done.length} label="נדונו">
            <ul className="weekly-items">
              {done.map((t) => (
                <TopicRow key={t.id} topic={t} onEdit={setEditing} setData={setData} />
              ))}
            </ul>
          </DoneDrawer>
        )}
        {data.canAddTopic && <QuickAdd debriefId={data.debrief.id} setData={setData} />}
      </div>
      {editing && <TopicDialog topic={editing} data={data} setData={setData} onClose={() => setEditing(null)} />}
    </section>
  );
}

function TopicRow({ topic: t, onEdit, setData }: { topic: DebriefTopic; onEdit: (t: DebriefTopic) => void; setData: (d: DebriefDetail) => void }) {
  const toast = useToast();
  // marked at once; the answer from the server takes over when it comes
  const [mine, setMine] = useState<boolean | null>(null);
  useEffect(() => {
    setMine(null);
  }, [t.done]);
  const done = mine ?? t.done;
  const toggle = async () => {
    const next = !done;
    setMine(next);
    try {
      setData(await api.patch<DebriefDetail>(`/api/debrief-topics/${t.id}`, { done: next }));
      emitLocalChange('debriefs');
    } catch (e) {
      setMine(null);
      toast({ title: (e as Error).message, tone: 'red' });
    }
  };
  const opens = t.canEdit || t.canSettle;
  return (
    <li>
      <div className={`weekly-item${done ? ' done' : ''}`}>
        <button
          type="button"
          className={`task-check small${done ? ' checked' : ''}${mine ? ' just-checked' : ''}`}
          role="checkbox"
          aria-checked={done}
          aria-label={`נדון: ${t.title}`}
          title={t.canSettle ? (done ? 'סומן נדון - לחיצה מבטלת' : 'סימון נדון') : 'נדון'}
          disabled={!t.canSettle}
          onClick={() => void toggle()}
        >
          <Icon name="check" />
        </button>
        <div className="grow weekly-item-main">
          {opens ? (
            <button type="button" className="weekly-item-title" onClick={() => onEdit(t)}>
              {t.title}
            </button>
          ) : (
            <span className="weekly-item-title">{t.title}</span>
          )}
          {t.details && <div className="small weekly-item-details">{t.details}</div>}
          {t.outcome && (
            <div className="small weekly-outcome">
              <b>הוחלט:</b> {t.outcome}
            </div>
          )}
          <div className="weekly-item-meta tiny muted">
            {t.taskId && (
              <Link to={`/tasks/${t.taskId}`} className="badge t-green">
                <Icon name="tasks" size={12} /> {t.taskTitle ?? 'משימה'}
              </Link>
            )}
            {t.createdByName && (
              <span>
                {t.createdByName}{GAP}{fmtAgo(t.createdAt)}
              </span>
            )}
          </div>
        </div>
        {opens && (
          <button type="button" className="icon-btn no-print" onClick={() => onEdit(t)} aria-label={`פרטים והחלטה: ${t.title}`} title="פרטים, החלטה ומשימה">
            <Icon name="edit" size={16} />
          </button>
        )}
      </div>
    </li>
  );
}

/** a line to add with Enter - the way to keep up during the debrief itself */
function QuickAdd({ debriefId, setData }: { debriefId: number; setData: (d: DebriefDetail) => void }) {
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const add = async () => {
    if (!title.trim()) return;
    setBusy(true);
    setError(null);
    try {
      setData(await api.post<DebriefDetail>(`/api/debriefs/${debriefId}/topics`, { title: title.trim() }));
      setTitle('');
      emitLocalChange('debriefs');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="weekly-quick no-print"
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
    >
      <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="נקודה לדיון - למשל: התיאום מול המטבח בשטח" aria-label="נקודה לדיון" maxLength={300} />
      <button className="btn btn-sm" disabled={busy || !title.trim()}>
        <Icon name="plus" /> הוספה
      </button>
      {error && <ErrorBox error={error} />}
    </form>
  );
}

function TopicDialog({ topic, data, setData, onClose }: { topic: DebriefTopic; data: DebriefDetail; setData: (d: DebriefDetail) => void; onClose: () => void }) {
  const newTask = useNewTask();
  const toast = useToast();
  const [title, setTitle] = useState(topic.title);
  const [details, setDetails] = useState(topic.details);
  const [done, setDone] = useState(topic.done);
  const [outcome, setOutcome] = useState(topic.outcome);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const d = data.debrief;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      setData(
        await api.patch<DebriefDetail>(`/api/debrief-topics/${topic.id}`, {
          ...(topic.canEdit ? { title: title.trim(), details: details.trim() } : {}),
          ...(topic.canSettle ? { done, outcome: outcome.trim() } : {}),
        }),
      );
      emitLocalChange('debriefs');
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!(await ask({ title: 'למחוק את הנקודה?', body: topic.title, confirm: 'מחיקה', danger: true }))) return;
    try {
      setData(await api.del<DebriefDetail>(`/api/debrief-topics/${topic.id}`));
      emitLocalChange('debriefs');
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const toTask = () => {
    newTask(
      {
        title: title.trim() || topic.title,
        description: [`מהתחקיר "${d.title}"`, details.trim(), outcome.trim() && `הוחלט בתחקיר: ${outcome.trim()}`].filter(Boolean).join('\n\n'),
        weekId: d.weekId,
        debriefId: d.id,
        heading: 'משימה מהתחקיר',
      },
      (ids) => {
        if (!ids[0]) return;
        void api
          .patch<DebriefDetail>(`/api/debrief-topics/${topic.id}`, { taskId: ids[0] })
          .then((res) => {
            setData(res);
            emitLocalChange('debriefs', 'tasks');
          })
          .catch((e: Error) => toast({ title: e.message, tone: 'red' }));
      },
    );
    onClose();
  };

  return (
    <Modal
      title="נקודה לדיון"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-primary" onClick={() => void save()} disabled={busy || (topic.canEdit && !title.trim())}>
            <Icon name="check" /> שמירה
          </button>
          {topic.canSettle && !topic.taskId && (
            <button className="btn" onClick={toTask}>
              <Icon name="tasks" /> משימה מזה
            </button>
          )}
          <span className="grow" />
          {topic.canEdit && (
            <button className="btn btn-ghost text-red" onClick={() => void remove()}>
              <Icon name="trash" /> מחיקה
            </button>
          )}
        </>
      }
    >
      <div className="col gap-12">
        {topic.canEdit ? (
          <>
            <Field label="על מה רוצים לדון" required>
              <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} />
            </Field>
            <Field label="פירוט">
              <textarea className="textarea" value={details} onChange={(e) => setDetails(e.target.value)} maxLength={4000} style={{ minHeight: 70 }} />
            </Field>
          </>
        ) : (
          <div>
            <div className="strong">{topic.title}</div>
            {topic.details && <p className="small mt-8" style={{ whiteSpace: 'pre-wrap' }}>{topic.details}</p>}
          </div>
        )}
        {topic.canSettle && (
          <>
            <label className="row small">
              <input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} />
              נדון
            </label>
            <Field label="מה הוחלט">
              <textarea className="textarea" value={outcome} onChange={(e) => setOutcome(e.target.value)} maxLength={4000} style={{ minHeight: 70 }} />
            </Field>
          </>
        )}
        <div className="tiny muted">
          {topic.createdByName && `הועלה ע"י ${topic.createdByName}${GAP}${fmtAgo(topic.createdAt)}`}
          {topic.taskId && (
            <>
              {GAP}
              <Link to={`/tasks/${topic.taskId}`}>משימה: {topic.taskTitle}</Link>
            </>
          )}
        </div>
        <ErrorBox error={error} />
      </div>
    </Modal>
  );
}
