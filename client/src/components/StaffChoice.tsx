// A list of people of the staff the commander chooses for something of the whole course (a setting of users' ids):
// one line that says who they are, and the dialog that changes it. The same for who types in the grades
// (GradeEditors.tsx) and who runs the takpatz (takpatz/Managers.tsx).

import { useState, type ReactNode } from 'react';
import type { User } from '@shared/types';
import { api } from '../lib/api';
import { emitLocalChange } from '../lib/realtime';
import { useSession } from '../lib/session';
import { Icon, type IconName } from './Icon';
import { useToast } from './Toasts';
import { ErrorBox, Modal } from './ui';
import { GAP } from '../lib/format';

export interface StaffChoiceProps {
  setting: 'gradeEditors' | 'takpatzManagers';
  icon: IconName;
  /** the line with people chosen, before their names */
  chosen: string;
  /** the line with none (only the commander sees it) */
  none: string;
  title: string;
  explain: ReactNode;
  /** who can be chosen */
  among: (u: User) => boolean;
  className?: string;
}

export function StaffChoiceLine(p: StaffChoiceProps) {
  const { users, settings, isCommander } = useSession();
  const [editing, setEditing] = useState(false);
  const names = (settings[p.setting] ?? []).map((id) => users.find((u) => u.id === id)?.displayName).filter(Boolean);
  if (!isCommander && !names.length) return null;
  return (
    <div className={`track-access small ${p.className ?? 'mb-12'}`}>
      <Icon name={p.icon} size={15} />
      <span className="grow">{names.length ? `${p.chosen}: ${names.join(', ')}` : p.none}</span>
      {isCommander && (
        <button type="button" className="link-btn tiny" onClick={() => setEditing(true)} aria-label={`${p.title} - ${names.length ? 'שינוי' : 'בחירה'}`}>
          {names.length ? 'שינוי' : 'בחירה'}
        </button>
      )}
      {editing && <StaffChoiceDialog {...p} onClose={() => setEditing(false)} />}
    </div>
  );
}

function StaffChoiceDialog({ setting, title, explain, among, onClose }: StaffChoiceProps & { onClose: () => void }) {
  const { users, settings } = useSession();
  const toast = useToast();
  const [chosen, setChosen] = useState<Set<number>>(() => new Set(settings[setting] ?? []));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const staff = users.filter((u) => u.active && among(u));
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
      await api.patch('/api/settings', { [setting]: [...chosen] });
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
      title={title}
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
      <p className="small muted">{explain}</p>
      <div className="col gap-6 mt-12">
        {staff.map((u) => (
          <label key={u.id} className="check track-pick">
            <input type="checkbox" checked={chosen.has(u.id)} onChange={() => toggle(u.id)} />
            <span>
              {u.displayName}
              {u.title && <span className="muted">{GAP}{u.title}</span>}
            </span>
          </label>
        ))}
      </div>
      <ErrorBox error={error} />
    </Modal>
  );
}
