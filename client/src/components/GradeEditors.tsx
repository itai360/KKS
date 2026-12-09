// Who types in exam and fitness grades for every cadet (settings.gradeEditors - e.g. the קה"ד): the commander
// chooses, on the evaluations page and in the settings' permissions. They write those grades only, through
// "הזנת ציונים לכולם" (server/src/evaluations.ts: isGradeEditor) - the rest of the file stays closed to them.

import { useState } from 'react';
import { api } from '../lib/api';
import { emitLocalChange } from '../lib/realtime';
import { useSession } from '../lib/session';
import { Icon } from './Icon';
import { useToast } from './Toasts';
import { ErrorBox, Modal } from './ui';

/** who types in exam and fitness grades for every cadet (e.g. the קה"ד) - the commander chooses */
export function GradeEditorsLine({ className = 'mb-12' }: { className?: string }) {
  const { users, settings, isCommander } = useSession();
  const [editing, setEditing] = useState(false);
  const names = (settings.gradeEditors ?? []).map((id) => users.find((u) => u.id === id)?.displayName).filter(Boolean);
  if (!isCommander && !names.length) return null;
  return (
    <div className={`track-access small ${className}`}>
      <Icon name="edit" size={15} />
      <span className="grow">
        {names.length
          ? `מזינים ציוני מבחנים וכושר גופני לכל הצוערים: ${names.join(', ')}`
          : 'אפשר לתת לאיש סגל (למשל הקה"ד) להזין ציוני מבחנים וכושר גופני לכל הצוערים - בלי לפתוח את שאר התיק.'}
      </span>
      {isCommander && (
        <button type="button" className="link-btn tiny" onClick={() => setEditing(true)}>
          {names.length ? 'שינוי' : 'בחירה'}
        </button>
      )}
      {editing && <GradeEditorsDialog onClose={() => setEditing(false)} />}
    </div>
  );
}

function GradeEditorsDialog({ onClose }: { onClose: () => void }) {
  const { users, settings } = useSession();
  const toast = useToast();
  const [chosen, setChosen] = useState<Set<number>>(() => new Set(settings.gradeEditors ?? []));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const staff = users.filter((u) => u.active && u.role !== 'commander');
  const toggle = (id: number) =>
    setChosen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.patch('/api/settings', { gradeEditors: [...chosen] });
      emitLocalChange('settings');
      toast({ title: 'נשמר', tone: 'green' });
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title="מי מזין ציוני מבחנים וכושר גופני"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-primary" onClick={() => void submit()} disabled={busy}>
            <Icon name="check" /> שמירה
          </button>
          <button className="btn btn-ghost" onClick={onClose}>
            ביטול
          </button>
        </>
      }
    >
      <p className="small muted">מי שנבחר מזין ועורך את ציוני המבחנים והכושר הגופני של כל הצוערים בתיקי ההערכה, דרך "הזנת ציונים לכולם". שאר התיק נשאר פתוח רק למ"פ ולמפק"צ האחראי.</p>
      <div className="col gap-6 mt-12">
        {staff.map((u) => (
          <label key={u.id} className="check track-pick">
            <input type="checkbox" checked={chosen.has(u.id)} onChange={() => toggle(u.id)} />
            <span>
              {u.displayName}
              {u.title && <span className="muted"> · {u.title}</span>}
            </span>
          </label>
        ))}
      </div>
      <ErrorBox error={error} />
    </Modal>
  );
}

