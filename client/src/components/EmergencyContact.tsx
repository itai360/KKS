// A cadet's contact for an emergency (כתובת למקרה אסון): who, their relation, their phone and the address - in
// the cadet's file (a card), on the screen of every cadet's (pages/EmergencyPage.tsx), and the dialog that writes it
// (whoever may edit the cadet's details). The list import brings it from the course's sheet (shared/cadetColumns.ts).

import { useState } from 'react';
import type { Cadet, CadetEmergency } from '@shared/types';
import { api } from '../lib/api';
import { telHref } from '../lib/contact';
import { emitLocalChange } from '../lib/realtime';
import { Icon } from './Icon';
import { useToast } from './Toasts';
import { ErrorBox, Field, Modal } from './ui';

export const hasEmergency = (e: CadetEmergency | undefined) => !!e && !!(e.name || e.phone || e.address);

/** the address on a map */
export const mapHref = (address: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

/** the contact, as lines: who and their relation, the phone to call, the address to reach */
export function EmergencyLines({ e }: { e: CadetEmergency }) {
  const tel = telHref(e.phone);
  return (
    <div className="col gap-4 small">
      {(e.name || e.relation) && (
        <div>
          <b>{e.name}</b>
          {e.relation && <span className="muted"> ({e.relation})</span>}
        </div>
      )}
      {e.phone && (
        <div className="row gap-6">
          <Icon name="phone" size={13} />
          {tel ? (
            <a href={tel} className="mono" dir="ltr">
              {e.phone}
            </a>
          ) : (
            <span className="mono" dir="ltr">
              {e.phone}
            </span>
          )}
        </div>
      )}
      {e.address && (
        <div className="row gap-6">
          <Icon name="pin" size={13} />
          <a href={mapHref(e.address)} target="_blank" rel="noreferrer">
            {e.address}
          </a>
        </div>
      )}
    </div>
  );
}

/** in the cadet's file */
export function EmergencyCard({ cadet }: { cadet: Cadet }) {
  const [editing, setEditing] = useState(false);
  const e = cadet.emergency;
  if (!hasEmergency(e) && !cadet.canEdit) return null;
  return (
    <div className="card">
      <div className="card-head">
        <Icon name="home" />
        <h3 className="grow">כתובת למקרה אסון</h3>
        {cadet.canEdit && (
          <button className="btn btn-ghost btn-sm no-print" onClick={() => setEditing(true)} aria-label="עריכת הכתובת למקרה אסון">
            <Icon name="edit" size={14} /> עריכה
          </button>
        )}
      </div>
      <div className="card-body">{hasEmergency(e) ? <EmergencyLines e={e} /> : <p className="small muted">עוד לא נרשמו פרטים.</p>}</div>
      {editing && <EmergencyDialog cadet={cadet} onClose={() => setEditing(false)} />}
    </div>
  );
}

export function EmergencyDialog({ cadet, onClose }: { cadet: Cadet; onClose: () => void }) {
  const toast = useToast();
  const [v, setV] = useState<CadetEmergency>(cadet.emergency ?? { name: '', relation: '', phone: '', address: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof CadetEmergency) => (ev: React.ChangeEvent<HTMLInputElement>) => setV((x) => ({ ...x, [k]: ev.target.value }));
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.patch(`/api/cadets/${cadet.id}`, { emergency: v });
      emitLocalChange('cadets');
      toast({ title: 'הכתובת למקרה אסון נשמרה', tone: 'green' });
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`כתובת למקרה אסון - ${cadet.fullName}`}
      onClose={onClose}
      footer={
        <button className="btn btn-primary" disabled={busy} onClick={() => void save()}>
          {busy ? 'שומר...' : 'שמירה'}
        </button>
      }
    >
      <div className="col gap-12">
        <div className="row wrap gap-12">
          <Field label="שם איש הקשר" className="grow">
            <input className="input" value={v.name} onChange={set('name')} maxLength={80} data-autofocus />
          </Field>
          <Field label="קרבה">
            <input className="input" value={v.relation} onChange={set('relation')} maxLength={40} placeholder="אמא, אבא, אח..." style={{ maxWidth: 160 }} />
          </Field>
        </div>
        <Field label="טלפון">
          <input className="input" value={v.phone} onChange={set('phone')} maxLength={30} dir="ltr" inputMode="tel" style={{ maxWidth: 220 }} />
        </Field>
        <Field label="כתובת">
          <input className="input" value={v.address} onChange={set('address')} maxLength={200} />
        </Field>
        <ErrorBox error={error} />
      </div>
    </Modal>
  );
}
