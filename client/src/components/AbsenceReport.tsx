// A cadet's absence (חיסור) - from the "+": the cadet, from which day to which day, of which kind (ב׳, ג׳, הצ״ח,
// or אחר with its details), and how many absences they have so far. Kept in the cadet's file and evaluation file,
// and shown in the weekly as the cadets' status (server/src/cadetAbsences.ts).

import { useEffect, useMemo, useState } from 'react';
import { ABSENCE_KINDS, ABSENCE_KIND_LABELS, ABSENCE_NOTE_MAX, absenceDays, absencesWord, absenceTotals, absenceWhat, daysWord, type AbsenceKind, type AbsenceSummary, type AbsenceTotals, type CadetAbsence } from '@shared/absences';
import type { Cadet, EvaluationFile } from '@shared/types';
import { shortDate } from '@shared/dates';
import { ask } from './Confirm';
import { api } from '../lib/api';
import { GAP, todayKey } from '../lib/format';
import { emitLocalChange } from '../lib/realtime';
import { useApi } from '../lib/useApi';
import { Icon } from './Icon';
import { DateInput, Select } from './pickers';
import { useToast } from './Toasts';
import { ErrorBox, Field, Modal } from './ui';

let openHost: ((cadetId: number | null) => void) | null = null;
let asked: { cadetId: number | null } | null = null;

/** Opens the form - empty, or with the cadet already picked (from the cadet's file) */
export function addAbsence(cadetId: number | null = null): void {
  if (openHost) openHost(cadetId);
  else asked = { cadetId };
}

export function AbsenceReportHost() {
  const [open, setOpen] = useState<{ cadetId: number | null } | null>(null);
  useEffect(() => {
    openHost = (cadetId) => setOpen({ cadetId });
    if (asked) {
      setOpen(asked);
      asked = null;
    }
    return () => {
      openHost = null;
    };
  }, []);
  return open ? <AbsenceModal initialCadet={open.cadetId} onClose={() => setOpen(null)} /> : null;
}

/** the tone of how many days were missed */
export const absenceTone = (days: number) => (days >= 7 ? 't-red' : days >= 3 ? 't-orange' : days > 0 ? 't-yellow' : 't-gray');

function AbsenceModal({ initialCadet, onClose }: { initialCadet: number | null; onClose: () => void }) {
  const toast = useToast();
  const cadets = useApi<Cadet[]>('/api/cadets', ['cadets']);
  const [cadetId, setCadetId] = useState<number | null>(initialCadet);
  const [kind, setKind] = useState<AbsenceKind | null>(null);
  const [start, setStart] = useState(todayKey());
  const [end, setEnd] = useState(todayKey());
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const totals = useApi<AbsenceSummary>(cadetId ? `/api/cadets/${cadetId}/absences/summary` : null, ['cadets']);

  // the course's cadets, each team in its group - the user's own teams first
  const groups = useMemo(() => {
    const active = (cadets.data ?? []).filter((c) => c.status === 'active');
    const byTeam = new Map<string, { own: boolean; list: Cadet[] }>();
    for (const c of active) {
      const team = c.teamName ?? 'ללא צוות';
      const g = byTeam.get(team) ?? { own: false, list: [] };
      g.own ||= c.canManage;
      g.list.push(c);
      byTeam.set(team, g);
    }
    return [...byTeam].sort(([a, x], [b, y]) => Number(y.own) - Number(x.own) || Number(a === 'ללא צוות') - Number(b === 'ללא צוות')).map(([team, g]) => ({ team, list: g.list }));
  }, [cadets.data]);
  const cadet = cadets.data?.find((c) => c.id === cadetId) ?? null;
  const days = absenceDays(start, end);
  const missing = [...(!cadet ? ['שם הצוער'] : []), ...(!start ? ['מתאריך'] : []), ...(!end ? ['עד תאריך'] : []), ...(!kind ? ['סוג החיסור'] : [])];
  const badRange = !!start && !!end && end < start;

  const save = async () => {
    if (missing.length || badRange || !cadet || !kind) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ absence: CadetAbsence; totals: AbsenceTotals }>('/api/cadet-absences', { cadetId: cadet.id, startDate: start, endDate: end, kind, note: kind === 'other' ? note : '' });
      emitLocalChange('cadets');
      toast({
        title: `החיסור נרשם בתיק של ${cadet.fullName}`,
        body: `${absenceWhat(res.absence)} · ${daysWord(res.absence.days)} · עד כה: ${absencesWord(res.totals.count)}, ${daysWord(res.totals.days)} בסך הכל`,
        tone: 'green',
        link: cadet.canManage ? `/evaluations/${cadet.id}` : undefined,
      });
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const t = totals.data;
  // the total with this one - a day already counted is not counted again
  const withThis = t && !badRange && days > 0 ? absenceTotals([...t.ranges, { startDate: start, endDate: end }]).days : null;
  return (
    <Modal
      title="חיסורים"
      onClose={onClose}
      narrow
      footer={
        <>
          <button className="btn btn-primary" onClick={() => void save()} disabled={busy || missing.length > 0 || badRange}>
            <Icon name="check" /> {busy ? 'שומר...' : 'שמירה בתיק הצוער'}
          </button>
          <button className="btn btn-ghost" onClick={onClose}>
            ביטול
          </button>
          {missing.length > 0 && <span className="tiny muted entry-missing">חסר: {missing.join(', ')}</span>}
        </>
      }
    >
      <form
        className="col gap-16"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label="שם הצוער" required>
          <Select value={cadetId ?? ''} onChange={(e) => setCadetId(e.target.value ? Number(e.target.value) : null)} aria-label="שם הצוער" searchable data-autofocus>
            <option value="">{cadets.loading && !cadets.data ? 'טוען צוערים...' : 'בחירת צוער...'}</option>
            {groups.map((g) => (
              <optgroup key={g.team} label={g.team}>
                {g.list.map((c) => (
                  <option key={c.id} value={c.id} data-shown={c.teamName ? `${c.fullName} · ${c.teamName}` : c.fullName}>
                    {c.fullName}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        </Field>
        <ErrorBox error={cadets.error} />
        <div className="absence-dates">
          <Field label="מתאריך" required>
            <DateInput
              value={start}
              onChange={(v) => {
                setStart(v);
                if (v && (!end || end < v)) setEnd(v);
              }}
              aria-label="מתאריך"
            />
          </Field>
          <Field label="עד תאריך" required>
            <DateInput value={end} onChange={setEnd} min={start || undefined} aria-label="עד תאריך" aria-invalid={badRange || undefined} />
          </Field>
        </div>
        {badRange ? <div className="tiny" style={{ color: 'var(--red-ink)' }}>תאריך הסיום לפני תאריך ההתחלה</div> : start && end && <div className="tiny muted">{daysWord(days)}</div>}
        <Field label="סוג החיסור" required>
          <div className="chips" role="radiogroup" aria-label="סוג החיסור">
            {ABSENCE_KINDS.map((k) => (
              <button key={k} type="button" role="radio" aria-checked={kind === k} className={`chip${kind === k ? ' on' : ''}`} onClick={() => setKind(k)}>
                {ABSENCE_KIND_LABELS[k]}
              </button>
            ))}
          </div>
        </Field>
        {kind === 'other' && (
          <Field label="פירוט">
            <input className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={ABSENCE_NOTE_MAX} placeholder="מה החיסור" autoComplete="off" autoFocus />
          </Field>
        )}
        {cadet && t && (
          <div className={`ladder-hint ${absenceTone(withThis ?? t.days)}`} role="status">
            <div className="strong">
              עד כה ל{cadet.firstName}: {t.count ? `${absencesWord(t.count)}${GAP}${daysWord(t.days)}` : 'אין חיסורים'}
            </div>
            {withThis !== null && <div className="tiny">עם החיסור הזה: {absencesWord(t.count + 1)}{GAP}{daysWord(withThis)} בסך הכל</div>}
          </div>
        )}
        <ErrorBox error={error} />
      </form>
    </Modal>
  );
}

const absenceRange = (a: Pick<CadetAbsence, 'startDate' | 'endDate'>) => (a.startDate === a.endDate ? shortDate(a.startDate) : `${shortDate(a.startDate)}-${shortDate(a.endDate)}`);

/** the cadet's absences in their file: how many and how many days, and each one - its kind, its days, who wrote it */
export function CadetAbsencesCard({ cadet, absences }: { cadet: Pick<Cadet, 'id' | 'fullName'>; absences: CadetAbsence[] }) {
  const toast = useToast();
  const totals = absenceTotals(absences);
  const remove = async (a: CadetAbsence) => {
    if (!(await ask({ title: 'למחוק את החיסור?', body: `${absenceWhat(a) || 'חיסור'} · ${absenceRange(a)} · ${daysWord(a.days)}`, confirm: 'מחיקה', danger: true }))) return;
    try {
      await api.del<EvaluationFile>(`/api/cadet-absences/${a.id}`);
      emitLocalChange('cadets');
    } catch (e) {
      toast({ title: (e as Error).message, tone: 'red' });
    }
  };
  return (
    <div className="card">
      <div className="card-head">
        <Icon name="calendar" />
        <h3 className="grow">חיסורים</h3>
        {totals.days > 0 && <span className={`badge ${absenceTone(totals.days)}`}>{daysWord(totals.days)}</span>}
        <button className="btn btn-sm" onClick={() => addAbsence(cadet.id)} aria-label={`חיסור חדש ל${cadet.fullName}`}>
          <Icon name="plus" size={14} /> חיסור
        </button>
      </div>
      <div className="card-body col gap-6">
        {absences.length === 0 ? (
          <p className="small muted" style={{ margin: 0 }}>
            אין חיסורים.
          </p>
        ) : (
          <>
            <div className="small strong">
              סה״כ: {absencesWord(totals.count)}{GAP}{daysWord(totals.days)}
            </div>
            {absences.map((a) => (
              <div key={a.id} className="small row gap-6 absence-row">
                <span className="grow">
                  {absenceWhat(a) && <b>{absenceWhat(a)}{GAP}</b>}
                  <span className="mono">{absenceRange(a)}</span>{GAP}{daysWord(a.days)}
                  {a.authorName ? <span className="muted"> ({a.authorName})</span> : null}
                </span>
                {a.canDelete && (
                  <button type="button" className="icon-btn" onClick={() => void remove(a)} aria-label={`מחיקת החיסור ${absenceRange(a)}`} title="מחיקה">
                    <Icon name="trash" size={15} />
                  </button>
                )}
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
