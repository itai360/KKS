// Grades for every cadet at once (תיקי הערכה - הזנת ציונים לכולם): pick an exam or a fitness test, and
// type each cadet's grades in the test's own fields, row by row, as in the file: a fitness test's run
// result and score, push-ups and their score, and the total; an exam's first and second date. Enter
// goes down the column, and a column pasted from a sheet fills down. Saved together into each cadet's
// file (server/src/evaluations.ts: saveExamSheet) - the same checks and history as typing it in there.

import { useMemo, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { EVALUATION_FIELDS, EXAM_REPS_FIELDS, EXAM_TESTS, EXAM_TEXT_FIELDS, TEST_ORDER } from '@shared/evaluation';
import { matchesSearch } from '@shared/search';
import type { EvaluationExams, ExamSheet as Sheet, ExamTest } from '@shared/types';
import { api } from '../lib/api';
import { emitLocalChange } from '../lib/realtime';
import { useApi } from '../lib/useApi';
import { ask } from './Confirm';
import { Icon } from './Icon';
import { useToast } from './Toasts';
import { ErrorBox, Loading, Modal } from './ui';

type Field = keyof EvaluationExams;
type Typed = Record<number, Partial<Record<Field, string>>>;

/** "כושר גופני אמצע - ציון ריצה" is "ציון ריצה" in a column of the test */
const columnLabel = (f: Field) => EVALUATION_FIELDS[f].label.split(' - ').slice(1).join(' - ') || EVALUATION_FIELDS[f].label;
const shown = (v: string | number | null | undefined) => (v === null || v === undefined ? '' : String(v));

/** a typed cell as the file keeps it: text for a run result, a number for the rest - or a reason it is not */
function parseCell(f: Field, raw: string): { ok: true; value: string | number | null } | { ok: false; error: string } {
  const t = raw.trim();
  if (!t) return { ok: true, value: null };
  if (EXAM_TEXT_FIELDS.includes(f)) return t.length > 40 ? { ok: false, error: 'ארוך מדי' } : { ok: true, value: t };
  const n = Number(t.replace(',', '.'));
  if (!Number.isFinite(n)) return { ok: false, error: 'לא מספר' };
  if (EXAM_REPS_FIELDS.includes(f)) return Number.isInteger(n) && n >= 0 && n <= 1000 ? { ok: true, value: n } : { ok: false, error: 'מספר שלם של חזרות' };
  return n >= 0 && n <= 100 ? { ok: true, value: n } : { ok: false, error: 'ציון בין 0 ל-100' };
}

export function ExamSheet({ team, onClose }: { team: string; onClose: () => void }) {
  const toast = useToast();
  const [test, setTest] = useState<ExamTest>('fitBase');
  // no live reload while typing: a grade changed meanwhile is caught on saving
  const sheet = useApi<Sheet>(`/api/evaluations/sheet/${test}`, []);
  const [typed, setTyped] = useState<Typed>({});
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const data = sheet.data?.test === test ? sheet.data : undefined;
  const fields = data?.fields ?? [];
  const rows = useMemo(() => (data?.rows ?? []).filter((r) => (!team || String(r.teamId ?? '') === team) && matchesSearch(q, r.fullName, r.personalNumber)), [data, team, q]);

  const valueOf = (cadetId: number, f: Field) => typed[cadetId]?.[f] ?? shown(data?.rows.find((r) => r.cadetId === cadetId)?.values[f]);
  const changedCells = (data?.rows ?? []).flatMap((r) =>
    fields.filter((f) => typed[r.cadetId]?.[f] !== undefined && (typed[r.cadetId]![f] ?? '').trim() !== shown(r.values[f]).trim()).map((f) => ({ r, f })),
  );
  const bad = changedCells.map(({ r, f }) => ({ r, f, p: parseCell(f, typed[r.cadetId]![f]!) })).filter((x) => !x.p.ok);
  const dirty = changedCells.length > 0;

  const type = (cadetId: number, f: Field, v: string) => setTyped((t) => ({ ...t, [cadetId]: { ...t[cadetId], [f]: v } }));

  const pick = async (next: ExamTest) => {
    if (next === test) return;
    if (dirty && !(await ask({ title: 'לעבור למבחן אחר?', body: 'הציונים שהוקלדו ולא נשמרו יימחקו.', confirm: 'מעבר', danger: true }))) return;
    setTyped({});
    setError(null);
    setTest(next);
  };

  // Enter goes down the column; a column pasted from a sheet fills down from the cell
  const cellId = (cadetId: number, f: Field) => `es-${cadetId}-${f}`;
  const down = (i: number, f: Field) => document.getElementById(cellId(rows[i + 1]?.cadetId ?? -1, f))?.focus();
  const onKey = (e: KeyboardEvent<HTMLInputElement>, i: number, f: Field) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    down(i, f);
  };
  const onPaste = (e: ClipboardEvent<HTMLInputElement>, i: number, f: Field) => {
    const lines = e.clipboardData.getData('text').replace(/\r/g, '').replace(/\n$/, '').split('\n');
    if (lines.length < 2) return;
    e.preventDefault();
    const col = fields.indexOf(f);
    setTyped((t) => {
      const n = { ...t };
      lines.forEach((line, k) => {
        const r = rows[i + k];
        if (!r) return;
        // a row of several columns fills the cells to its left too (the test's order)
        line.split('\t').forEach((cell, j) => {
          const g = fields[col + j];
          if (g) n[r.cadetId] = { ...n[r.cadetId], [g]: cell.trim() };
        });
      });
      return n;
    });
  };

  const save = async () => {
    if (bad.length) {
      setError(`${bad[0].r.fullName} - ${columnLabel(bad[0].f)}: ${(bad[0].p as { error: string }).error}`);
      document.getElementById(cellId(bad[0].r.cadetId, bad[0].f))?.focus();
      return;
    }
    const byCadet = new Map<number, { cadetId: number; changes: Record<string, string | number | null>; base: Record<string, string | number | null> }>();
    for (const { r, f } of changedCells) {
      const row = byCadet.get(r.cadetId) ?? { cadetId: r.cadetId, changes: {}, base: {} };
      row.changes[f] = (parseCell(f, typed[r.cadetId]![f]!) as { value: string | number | null }).value;
      row.base[f] = r.values[f] ?? null;
      byCadet.set(r.cadetId, row);
    }
    setBusy(true);
    setError(null);
    try {
      const { cadets, sheet } = await api.post<{ cadets: number; sheet?: { written: number; skipped: number; error: string } }>('/api/evaluations/sheet', { test, rows: [...byCadet.values()] });
      emitLocalChange('cadets');
      const saved = cadets === 1 ? 'הציונים נשמרו בתיק של צוער אחד' : `הציונים נשמרו בתיקים של ${cadets} צוערים`;
      if (sheet?.error) toast({ title: `${saved} - בגליון הציונים לא נכתבו: ${sheet.error}`, tone: 'red' });
      else toast({ title: sheet?.written ? `${saved} ונכתבו בגליון הציונים (${sheet.written})` : saved, tone: 'green' });
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const close = async () => {
    if (dirty && !(await ask({ title: 'לסגור בלי לשמור?', body: 'הציונים שהוקלדו לא יישמרו.', confirm: 'סגירה', danger: true }))) return;
    onClose();
  };

  return (
    <Modal
      title="הזנת ציונים לכל הצוערים"
      wide
      closable={!busy}
      onClose={() => void close()}
      footer={
        <>
          <button type="button" className="btn btn-primary" disabled={!dirty || busy} onClick={() => void save()}>
            <Icon name="check" /> {dirty ? `שמירה (${new Set(changedCells.map((c) => c.r.cadetId)).size} צוערים)` : 'שמירה'}
          </button>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void close()}>
            ביטול
          </button>
        </>
      }
    >
      <div className="chips chips-scroll mb-12" role="group" aria-label="מבחן">
        {TEST_ORDER.map((t) => (
          <button key={t} type="button" className={`chip${t === test ? ' on' : ''}`} aria-pressed={t === test} onClick={() => void pick(t)}>
            {EXAM_TESTS[t].label}
          </button>
        ))}
      </div>
      <p className="small muted mb-12">
        הציונים נכנסים לתיק ההערכה של כל צוער, בסעיף "{EXAM_TESTS[test].label}". Enter יורד לצוער הבא; אפשר גם להדביק עמודה מגליון. משבצת שמרוקנים - הציון נמחק מהתיק.
      </p>
      <input className="input mb-12" placeholder="חיפוש לפי שם או מספר אישי" value={q} onChange={(e) => setQ(e.target.value)} aria-label="חיפוש צוער" />
      <ErrorBox error={error} />
      {sheet.error && !data ? (
        <ErrorBox error={sheet.error} />
      ) : !data ? (
        <Loading rows={6} />
      ) : !rows.length ? (
        <p className="muted">אין צוערים להצגה.</p>
      ) : (
        <div className="table-wrap exam-sheet">
          <table className="table">
            <thead>
              <tr>
                <th>צוער</th>
                {fields.map((f) => (
                  <th key={f}>{columnLabel(f)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.cadetId}>
                  <td>
                    <div className="strong">{r.fullName}</div>
                    <div className="tiny muted">{r.teamName ?? 'ללא צוות'}</div>
                  </td>
                  {fields.map((f) => {
                    const v = valueOf(r.cadetId, f);
                    const changed = typed[r.cadetId]?.[f] !== undefined && v.trim() !== shown(r.values[f]).trim();
                    const wrong = changed && !parseCell(f, v).ok;
                    return (
                      <td key={f}>
                        <input
                          id={cellId(r.cadetId, f)}
                          className={`input exam-cell${changed ? ' is-changed' : ''}${wrong ? ' is-wrong' : ''}`}
                          dir="ltr"
                          inputMode={EXAM_TEXT_FIELDS.includes(f) ? 'text' : 'decimal'}
                          enterKeyHint="next"
                          value={v}
                          placeholder={EXAM_TEXT_FIELDS.includes(f) ? 'דק:שנ' : '-'}
                          aria-label={`${r.fullName} - ${columnLabel(f)}`}
                          aria-invalid={wrong || undefined}
                          onChange={(e) => type(r.cadetId, f, e.target.value)}
                          onKeyDown={(e) => onKey(e, i, f)}
                          onPaste={(e) => onPaste(e, i, f)}
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}
