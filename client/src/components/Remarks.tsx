// Remarks (התייחסויות) on a week or a track (server: remarks.ts): free text anyone on the staff writes there, each
// with its writer and when. The writer changes or takes back their own; the commander may take any out.

import { useState } from 'react';
import type { Remark, RemarkSubject } from '@shared/types';
import { ask } from './Confirm';
import { Icon } from './Icon';
import { useToast } from './Toasts';
import { ErrorBox } from './ui';
import { api } from '../lib/api';
import { fmtAgo, fmtDateTime } from '../lib/format';
import { emitLocalChange } from '../lib/realtime';
import { useSession } from '../lib/session';
import { useApi } from '../lib/useApi';

export function Remarks({ subject, id }: { subject: RemarkSubject; id: number }) {
  const { readOnly } = useSession();
  const { data, error, setData } = useApi<Remark[]>(`/api/remarks?subject=${subject}&id=${id}`, ['weeks', 'users']);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const list = data ?? [];
  const add = async () => {
    if (!text.trim()) return;
    setBusy(true);
    setFail(null);
    try {
      setData(await api.post<Remark[]>('/api/remarks', { subject, subjectId: id, body: text.trim() }));
      setText('');
      emitLocalChange('weeks');
    } catch (e) {
      setFail((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card remarks" id="remarks" aria-labelledby={`remarks-${subject}-${id}`}>
      <div className="card-head">
        <Icon name="message" />
        <h2 className="grow" id={`remarks-${subject}-${id}`}>
          התייחסויות
        </h2>
        {list.length > 0 && <span className="count-pill">{list.length}</span>}
      </div>
      <div className="card-body col gap-12">
        {error && <ErrorBox error={error} />}
        {list.length ? (
          <ul className="remark-list">
            {list.map((r) => (
              <RemarkRow key={r.id} remark={r} setData={setData} />
            ))}
          </ul>
        ) : (
          <p className="small muted">{subject === 'week' ? 'עוד אין התייחסויות לשבוע.' : 'עוד אין התייחסויות לציר.'}</p>
        )}
        {!readOnly && (
          <form
            className="remark-new no-print"
            onSubmit={(e) => {
              e.preventDefault();
              void add();
            }}
          >
            <textarea
              className="textarea"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void add();
                }
              }}
              placeholder={subject === 'week' ? 'התייחסות לשבוע - מה חשוב לדעת, מה כדאי לשים לב אליו' : 'התייחסות לציר - מה חשוב לדעת, מה כדאי לשים לב אליו'}
              aria-label="התייחסות חדשה"
              maxLength={4000}
              rows={3}
            />
            <div className="row">
              <span className="grow tiny muted">כל אחד בסגל יכול לכתוב{subject === 'week' ? '; אחראי השבוע' : '; האחראי על הציר'} מקבל התראה.</span>
              <button className="btn btn-sm btn-primary" disabled={busy || !text.trim()}>
                <Icon name="plus" /> הוספה
              </button>
            </div>
            {fail && <ErrorBox error={fail} />}
          </form>
        )}
      </div>
    </section>
  );
}

function RemarkRow({ remark: r, setData }: { remark: Remark; setData: (d: Remark[]) => void }) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(r.body);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      setData(await api.patch<Remark[]>(`/api/remarks/${r.id}`, { body: text.trim() }));
      setEditing(false);
      emitLocalChange('weeks');
    } catch (e) {
      toast({ title: (e as Error).message, tone: 'red' });
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!(await ask({ title: 'למחוק את ההתייחסות?', body: r.body.slice(0, 160), confirm: 'מחיקה', danger: true }))) return;
    try {
      setData(await api.del<Remark[]>(`/api/remarks/${r.id}`));
      emitLocalChange('weeks');
    } catch (e) {
      toast({ title: (e as Error).message, tone: 'red' });
    }
  };
  return (
    <li className="remark">
      <div className="remark-meta tiny muted row gap-6">
        <b className="remark-who">{r.createdByName ?? 'איש סגל לשעבר'}</b>
        <span title={fmtDateTime(r.createdAt)}>{fmtAgo(r.createdAt)}</span>
        {r.edited && <span>· נערך</span>}
        <span className="grow" />
        {r.canEdit && !editing && (
          <button type="button" className="icon-btn no-print" onClick={() => setEditing(true)} aria-label="עריכת ההתייחסות" title="עריכה">
            <Icon name="edit" size={14} />
          </button>
        )}
        {r.canDelete && !editing && (
          <button type="button" className="icon-btn no-print" onClick={() => void remove()} aria-label="מחיקת ההתייחסות" title="מחיקה">
            <Icon name="trash" size={14} />
          </button>
        )}
      </div>
      {editing ? (
        <div className="col gap-8">
          <textarea className="textarea" value={text} onChange={(e) => setText(e.target.value)} maxLength={4000} rows={3} aria-label="עריכת ההתייחסות" data-autofocus />
          <div className="row gap-6">
            <button type="button" className="btn btn-sm btn-primary" disabled={busy || !text.trim()} onClick={() => void save()}>
              שמירה
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => {
                setText(r.body);
                setEditing(false);
              }}
            >
              ביטול
            </button>
          </div>
        </div>
      ) : (
        <div className="small remark-body">{r.body}</div>
      )}
    </li>
  );
}
