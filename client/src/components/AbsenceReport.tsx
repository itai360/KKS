// A cadet's absence (חיסור) - from the "+": the cadet, from which day to which day and why, and how many
// absences they have so far. Kept in the cadet's evaluation file (server/src/cadetAbsences.ts).

import { useEffect, useMemo, useState } from 'react';
import { ABSENCE_NOTE_MAX, absenceDays, absencesWord, absenceTotals, daysWord, type AbsenceSummary, type AbsenceTotals, type CadetAbsence } from '@shared/absences';
import type { Cadet } from '@shared/types';
import { api } from '../lib/api';
import { todayKey } from '../lib/format';
import { emitLocalChange } from '../lib/realtime';
import { useApi } from '../lib/useApi';
import { Icon } from './Icon';
import { DateInput, Select } from './pickers';
import { useToast } from './Toasts';
import { ErrorBox, Field, Modal } from './ui';

let openHost: (() => void) | null = null;
let asked = false;

/** Opens the form, empty */
export function addAbsence(): void {
  if (openHost) openHost();
  else asked = true;
}

export function AbsenceReportHost() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    openHost = () => setOpen(true);
    if (asked) {
      asked = false;
      setOpen(true);
    }
    return () => {
      openHost = null;
    };
  }, []);
  return open ? <AbsenceModal onClose={() => setOpen(false)} /> : null;
}

/** the tone of how many days were missed */
export const absenceTone = (days: number) => (days >= 7 ? 't-red' : days >= 3 ? 't-orange' : days > 0 ? 't-yellow' : 't-gray');

function AbsenceModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const cadets = useApi<Cadet[]>('/api/cadets', ['cadets']);
  const [cadetId, setCadetId] = useState<number | null>(null);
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
  const missing = [...(!cadet ? ['שם הצוער'] : []), ...(!start ? ['מתאריך'] : []), ...(!end ? ['עד תאריך'] : [])];
  const badRange = !!start && !!end && end < start;

  const save = async () => {
    if (missing.length || badRange || !cadet) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ absence: CadetAbsence; totals: AbsenceTotals }>('/api/cadet-absences', { cadetId: cadet.id, startDate: start, endDate: end, note });
      emitLocalChange('cadets');
      toast({
        title: `החיסור נרשם בתיק של ${cadet.fullName}`,
        body: `${daysWord(res.absence.days)} · עד כה: ${absencesWord(res.totals.count)}, ${daysWord(res.totals.days)} בסך הכל`,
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
        <Field label="סיבה">
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={ABSENCE_NOTE_MAX} placeholder="לדוגמה: גימלים, מיון, אירוע משפחתי" autoComplete="off" />
        </Field>
        {cadet && t && (
          <div className={`ladder-hint ${absenceTone(withThis ?? t.days)}`} role="status">
            <div className="strong">
              עד כה ל{cadet.firstName}: {t.count ? `${absencesWord(t.count)} · ${daysWord(t.days)}` : 'אין חיסורים'}
            </div>
            {withThis !== null && <div className="tiny">עם החיסור הזה: {absencesWord(t.count + 1)} · {daysWord(withThis)} בסך הכל</div>}
          </div>
        )}
        <ErrorBox error={error} />
      </form>
    </Modal>
  );
}
