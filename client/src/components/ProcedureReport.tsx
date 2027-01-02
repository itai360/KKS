// Not keeping to procedures (אי עמידה בנהלים) - from the "+" and the quick search: the cadet, what happened, and a
// few words. Kept in the cadet's file as discipline (shared/procedures.ts), seen by the writer, the team commander
// and the course commander. Where the commander imported the course's enforcement ladder (מדרג אכיפה), what
// happened is picked by its category and case there; the form tells which time this is and what the ladder says,
// takes a discipline note where it calls for one, and once saved a window says what to do now: the ladder's steps,
// this time's lit, and what to tell the cadet - the note's own wording from the document where it has one.
// Without a ladder: a weapon left, a weapon on the back, a phone (in what situation), the dress (which items) or
// something else (written).

import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { committeeTo, DISCIPLINE_COMMITTEE_KIND, DISCIPLINE_NOTE_LIMIT } from '@shared/constants';
import {
  DRESS_ITEMS,
  PROCEDURE_KINDS,
  PROCEDURE_LABELS,
  PROCEDURE_LIMITS,
  PROCEDURE_SUBJECT,
  caseWords,
  kindOfCase,
  procedureExemption,
  procedureMissing,
  procedureOffense,
  procedureWhat,
  timeWord,
  type ProcedureKind,
  type ProcedureSaved,
} from '@shared/procedures';
import type { Cadet, DisciplineLetter, DisciplineOffense, DisciplinePreview } from '@shared/types';
import { api, qs } from '../lib/api';
import { emitLocalChange } from '../lib/realtime';
import { useSession } from '../lib/session';
import { useApi } from '../lib/useApi';
import { ask } from './Confirm';
import { timeLabel, useGuide } from './Discipline';
import { Icon } from './Icon';
import { Select } from './pickers';
import { useToast } from './Toasts';
import { ErrorBox, Field, Modal } from './ui';
import { GAP } from '../lib/format';

let openHost: (() => void) | null = null;
/** asked for before the host was up (the app just opened): it opens as the host mounts */
let asked = false;

/** Opens the report, empty */
export function addProcedure(): void {
  if (openHost) openHost();
  else asked = true;
}

export function ProcedureReportHost() {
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
  return open ? <ProcedureModal onClose={() => setOpen(false)} /> : null;
}

/** the tone of which time this is: the first quietly, a repeat in orange, a third and on in red */
export const timeTone = (n: number) => (n >= 3 ? 't-red' : n === 2 ? 't-orange' : 't-gray');

/** "אחר" among the ladder's categories: what the ladder has no case for, in words */
const OTHER = '__other';

function ProcedureModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const { isCommander } = useSession();
  const cadets = useApi<Cadet[]>('/api/cadets', ['cadets']);
  const guide = useGuide();
  const [cadetId, setCadetId] = useState<number | null>(null);
  const [kind, setKind] = useState<ProcedureKind | null>(null);
  const [other, setOther] = useState('');
  const [situation, setSituation] = useState('');
  const [dress, setDress] = useState<string[]>([]);
  const [details, setDetails] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // the ladder: a category, then its case
  const [cat, setCat] = useState<string | null>(null);
  const [caseKey, setCaseKey] = useState<string | null>(null);
  // a discipline note: as the ladder says, until the one reporting chooses
  const [formalSet, setFormalSet] = useState<boolean | null>(null);
  const [saved, setSaved] = useState<{ res: ProcedureSaved; cadet: Cadet; offense: DisciplineOffense | null } | null>(null);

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

  // the ladder's cases that say something, by category in the document's order
  const offenses = useMemo(() => (guide.data?.offenses ?? []).filter((o) => o.steps.some(Boolean) && !guide.data?.unenforced.includes(o.key)), [guide.data]);
  const letters = guide.data?.letters ?? [];
  const ladder = offenses.length > 0;
  const categories = useMemo(() => [...new Set(offenses.map((o) => o.category || 'כללי'))], [offenses]);
  const casesOf = (c: string) => offenses.filter((o) => (o.category || 'כללי') === c);
  const chosen = offenses.find((o) => o.key === caseKey) ?? null;
  const pickCategory = (c: string) => {
    setCat(c);
    const list = c === OTHER ? [] : casesOf(c);
    setCaseKey(list.length === 1 ? list[0].key : null);
    setFormalSet(null);
  };
  const pickCase = (key: string) => {
    setCaseKey(key);
    setFormalSet(null);
  };

  // what is reported: with the ladder, the case's own kind - or "אחר" in its words
  const theKind: ProcedureKind | null = ladder ? (chosen ? kindOfCase(chosen, offenses) : cat === OTHER ? 'other' : null) : kind;
  const theOther = ladder && chosen && theKind === 'other' ? caseWords(chosen) : other;
  const report = { cadetId: cadetId ?? 0, kind: theKind ?? undefined, other: theOther, situation, dress, details };
  const missing = [...(ladder && cat && cat !== OTHER && !chosen ? ['המקרה'] : []), ...procedureMissing(report)];
  // which time this is for the cadet - not for words of "אחר" still being typed
  const offense = cadet && theKind && (theKind !== 'other' || chosen) ? procedureOffense({ kind: theKind, other: theOther }) : null;
  const preview = useApi<DisciplinePreview>(cadet && offense ? `/api/cadets/${cadet.id}/discipline-preview${qs({ offense, ladder: chosen?.key })}` : null, ['cadets']).data;
  const exemption = cadet ? procedureExemption(theKind, cadet.exemptions) : undefined;
  // what the ladder says for this time, today - the server's word (the course's rule for the week in it)
  const said = chosen && preview ? { step: preview.step ?? null, beyond: !!preview.beyond, why: preview.why ?? null } : null;
  // a discipline note is the course commander's; for anyone else the ladder's word goes to him as a recommendation
  // the threshold week (שבוע סף): recorded and counted, without punishment or a note
  const threshold = !!preview?.threshold;
  // a weapon left the first time: no discipline note, the commander's either - it is the second time's
  const noNote = !!preview?.noNote;
  const formal = isCommander && !threshold && !noNote && (formalSet ?? !!said?.step?.note);

  const toggleDress = (item: string) => setDress((d) => (d.includes(item) ? d.filter((x) => x !== item) : [...d, item]));

  const save = async () => {
    if (missing.length || !cadet || !theKind) return;
    if (
      formal &&
      preview?.refers &&
      !(await ask({
        title: `זו הערת המשמעת ה-${preview.notes + 1} של ${cadet.fullName}`,
        body: `לפי הנוהל הוא עולה ${committeeTo(DISCIPLINE_COMMITTEE_KIND)}: הוועדה תיפתח בתיק ההערכה שלו, ומפקד הקורס יקבל התראה.`,
        confirm: `שמירה והעברה ${committeeTo(DISCIPLINE_COMMITTEE_KIND)}`,
      }))
    )
      return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<ProcedureSaved>('/api/procedures', { cadetId: cadet.id, kind: theKind, other: theOther, situation, dress, details, ladder: chosen?.key ?? '', formal });
      emitLocalChange('cadets');
      // with the ladder: what to do now; without it, a word that it was kept
      if (chosen) {
        setSaved({ res, cadet, offense: chosen });
        return;
      }
      toast({
        title: `נרשם בתיק של ${cadet.fullName}`,
        body: `${procedureWhat({ kind: theKind, other: theOther, dress })} · ${timeLabel(res.occurrence)}${res.formal ? ` · הערת משמעת ${res.notes} מתוך ${DISCIPLINE_NOTE_LIMIT}` : ''}`,
        tone: 'green',
        link: `/cadets/${cadet.id}`,
      });
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  if (saved?.offense) return <EnforcementModal saved={saved.res} cadet={saved.cadet} offense={saved.offense} letters={letters} details={details} onClose={onClose} />;

  return (
    <Modal
      title={PROCEDURE_SUBJECT}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-primary" onClick={() => void save()} disabled={busy || missing.length > 0}>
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
        className="col gap-16 proc-form"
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

        {ladder ? (
          <>
            <fieldset className="proc-group">
              <legend>
                קטגוריה<span className="req"> *</span>
              </legend>
              <div className="chips proc-kinds" role="radiogroup" aria-label="קטגוריה">
                {[...categories, OTHER].map((c) => (
                  <label key={c} className={`chip proc-chip${cat === c ? ' on' : ''}`}>
                    <input type="radio" name="proc-cat" value={c} checked={cat === c} onChange={() => pickCategory(c)} className="proc-input" />
                    {c === OTHER ? 'אחר' : c}
                  </label>
                ))}
              </div>
            </fieldset>
            {cat && cat !== OTHER && casesOf(cat).length > 1 && (
              <fieldset className="proc-more proc-group" key={`cases-${cat}`}>
                <legend>
                  המקרה<span className="req"> *</span>
                </legend>
                <div className="chips proc-kinds proc-cases" role="radiogroup" aria-label="המקרה">
                  {casesOf(cat).map((o) => (
                    <label key={o.key} className={`chip proc-chip${caseKey === o.key ? ' on' : ''}`}>
                      <input type="radio" name="proc-case" value={o.key} checked={caseKey === o.key} onChange={() => pickCase(o.key)} className="proc-input" />
                      {o.name}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            {chosen && chosen.definition.length > 0 && (
              <p className="tiny muted proc-def">
                <b>מה נחשב:</b> {chosen.definition.join(', ')}
              </p>
            )}
          </>
        ) : (
          <fieldset className="proc-group">
            <legend>
              מה קרה<span className="req"> *</span>
            </legend>
            <div className="chips proc-kinds" role="radiogroup" aria-label="מה קרה">
              {PROCEDURE_KINDS.map((k) => (
                <label key={k} className={`chip proc-chip${kind === k ? ' on' : ''}`}>
                  <input type="radio" name="proc-kind" value={k} checked={kind === k} onChange={() => setKind(k)} className="proc-input" />
                  {PROCEDURE_LABELS[k]}
                </label>
              ))}
            </div>
            {isCommander && guide.data && (
              <p className="tiny muted proc-def">
                <Icon name="lightbulb" size={13} /> טוענים את מדרג האכיפה של הקורס ב<Link to="/settings">הגדרות</Link> - ואז בוחרים כאן קטגוריה ומקרה, ואחרי השמירה רואים מה עושים לפי המדרג ומה להגיד לצוער.
              </p>
            )}
          </fieldset>
        )}

        {theKind === 'phone' && (
          <div className="proc-more" key="phone">
            <Field label="מה הסיטואציה">
              <input className="input" value={situation} onChange={(e) => setSituation(e.target.value)} maxLength={PROCEDURE_LIMITS.situation} placeholder="לדוגמה: בשיעור, במסדר, בזמן תרגיל" autoComplete="off" />
            </Field>
          </div>
        )}
        {theKind === 'dress' && (
          <fieldset className="proc-more proc-group" key="dress">
            <legend>
              מה בדיגום<span className="req"> *</span>
            </legend>
            <div className="chips proc-kinds">
              {DRESS_ITEMS.map((item) => (
                <label key={item} className={`chip proc-chip${dress.includes(item) ? ' on' : ''}`}>
                  <input type="checkbox" checked={dress.includes(item)} onChange={() => toggleDress(item)} className="proc-input" />
                  {dress.includes(item) && <Icon name="check" size={14} />}
                  {item}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {theKind === 'other' && !chosen && (
          <div className="proc-more" key="other">
            <Field label="מה לא נשמר" required>
              <input className="input" value={other} onChange={(e) => setOther(e.target.value)} maxLength={PROCEDURE_LIMITS.other} placeholder="לדוגמה: גילוח" autoComplete="off" autoFocus />
            </Field>
          </div>
        )}

        {cadet && chosen && preview && (
          <div className={`ladder-hint ${threshold ? 't-gray' : said?.step?.note || said?.step?.committee ? 't-red' : 't-orange'}`} role="status">
            <div className="strong">
              {timeLabel(preview.occurrence)} של {cadet.firstName}{GAP}{chosen.name}
            </div>
            {said?.step ? (
              <div className="proc-step">
                {threshold ? '' : said.beyond ? 'מעבר לשלבים שבמדרג - הצעד האחרון: ' : 'לפי המדרג: '}
                {said.step.text.split('\n').join(' · ')}
              </div>
            ) : (
              <div>אין במדרג צעד לפעם הזו.</div>
            )}
            {said?.why && <div className="tiny proc-why">{said.why}</div>}
          </div>
        )}
        {cadet && theKind && preview && !chosen && threshold && (
          <div className="tiny proc-why" role="status">
            {preview.why}
          </div>
        )}
        {cadet && theKind && preview && (!chosen || exemption) && (
          <div className="proc-status" role="status">
            {!chosen && (theKind !== 'other' || other.trim()) && (
              <span>
                <span className={`badge ${timeTone(preview.occurrence)}`}>{timeLabel(preview.occurrence)}</span> של {cadet.firstName} ב{theKind === 'other' ? other.trim() : PROCEDURE_LABELS[theKind]}
              </span>
            )}
            {exemption && (
              <span className="proc-exempt">
                <Icon name="alert" size={14} /> ל{cadet.firstName} יש פטור בנושא {exemption} - כדאי לבדוק לפני שרושמים.
              </span>
            )}
          </div>
        )}
        {cadet && chosen && preview && !isCommander && said?.step?.note && (
          <div className="small proc-formal">
            <b>המדרג קובע הערת משמעת</b> - היא תירשם בתיק הצוער כהערת משמעת, ומפקד הקורס ומפקד הצוות יקבלו עדכון.
          </div>
        )}
        {cadet && chosen && preview && noNote && !threshold && (
          <div className="small proc-formal muted">
            <b>הפקרת נשק - פעם ראשונה:</b> ללא הערת משמעת. האירוע נרשם ונספר, והערת משמעת תינתן בפעם השנייה.
          </div>
        )}
        {cadet && chosen && preview && isCommander && !threshold && !noNote && (
          <label className="check proc-formal">
            <input type="checkbox" checked={formal} onChange={(e) => setFormalSet(e.target.checked)} />
            <span>
              <b>הערת משמעת</b>
              {said?.step?.note && <span className="small"> - המדרג קובע הערת משמעת</span>}
              <span className="small muted">
                {' '}
                {GAP}עד עכשיו {preview.notes} מתוך {DISCIPLINE_NOTE_LIMIT}
                {preview.refers && ` - הערה נוספת תעלה אותו ${committeeTo(DISCIPLINE_COMMITTEE_KIND)}`}
              </span>
            </span>
          </label>
        )}

        <Field label="פירוט">
          <textarea className="textarea" rows={3} value={details} onChange={(e) => setDetails(e.target.value)} maxLength={PROCEDURE_LIMITS.details} placeholder="מה ראית, איפה ומתי - ומה נעשה במקום" />
        </Field>
        <p className="tiny muted entry-privacy">
          <Icon name="lock" size={13} /> נשמר במשמעת שבתיק הצוער - גלוי רק לך, למפקד הצוות ולמפקד הקורס.
        </p>
        <ErrorBox error={error} />
      </form>
    </Modal>
  );
}

/** "זו הפעם השנייה" */
const ORD = ['ראשונה', 'שנייה', 'שלישית', 'רביעית', 'חמישית', 'שישית', 'שביעית', 'שמינית', 'תשיעית', 'עשירית'];
const theTime = (n: number) => (ORD[n - 1] ? `הפעם ה${ORD[n - 1]}` : `הפעם ה-${n}`);
const stepWords = (text: string) => text.split('\n').join(' · ');

/** a note's wording from the document: its numbered points, each with its head in bold ("חומרת המעשה:") */
function LetterText({ letter }: { letter: DisciplineLetter }) {
  const lines = letter.body.split('\n').filter(Boolean);
  return (
    <div className="enf-letter">
      <div className="enf-letter-title">{letter.title}</div>
      <ol>
        {lines.map((l, i) => {
          const m = /^\s*\d+[.)]\s*([^:]{2,40}):\s*(.*)$/.exec(l) ?? /^\s*([^:]{2,40}):\s*(.*)$/.exec(l);
          const plain = l.replace(/^\s*\d+[.)]\s*/, '');
          return (
            <li key={i}>
              {m ? (
                <>
                  <b>{m[1]}:</b> {m[2]}
                </>
              ) : (
                plain
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/**
 * Saved: what to do now. The case and which time it is; the ladder's steps for the case - those of the times
 * before, this time's lit, the next one's said - and what to tell the cadet: the discipline note's own wording
 * from the course's document where it has one, else the points the ladder gives (what happened, what is done
 * now, what comes the next time).
 */
function EnforcementModal({ saved, cadet, offense, letters, details, onClose }: { saved: ProcedureSaved; cadet: Cadet; offense: DisciplineOffense; letters: DisciplineLetter[]; details: string; onClose: () => void }) {
  const toast = useToast();
  const n = saved.occurrence;
  const at = saved.beyond ? offense.steps.length : n;
  const step = saved.step;
  const next = !saved.beyond ? (offense.steps[n] ?? null) : null;
  const letter = step?.letter != null && !saved.beyond ? (letters[step.letter] ?? null) : null;
  const tone = step?.committee || step?.note || saved.formal ? 't-red' : n >= 2 ? 't-orange' : 't-gray';
  const points = [
    `מה קרה: ${offense.name}${details.trim() ? ` - ${details.trim().split('\n')[0]}` : ''}.`,
    `זו ${theTime(n)} שזה קורה.`,
    step ? `מה נעשה עכשיו: ${stepWords(step.text)}.` : '',
    next ? `ובפעם הבאה: ${stepWords(next.text)}.` : '',
    saved.formal ? `נרשמת לך הערת משמעת - ${saved.notes} מתוך ${DISCIPLINE_NOTE_LIMIT}. צבירת ${DISCIPLINE_NOTE_LIMIT} הערות משמעת מעלה ${committeeTo(DISCIPLINE_COMMITTEE_KIND)}.` : '',
  ].filter(Boolean);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(letter ? `${letter.title}\n${letter.body}` : points.join('\n'));
      toast({ title: 'הועתק', tone: 'green' });
    } catch {
      toast({ title: 'ההעתקה לא הצליחה', tone: 'red' });
    }
  };
  return (
    <Modal
      title="מה עושים עכשיו"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-primary" onClick={onClose} data-autofocus>
            סגירה
          </button>
          <Link to={`/cadets/${cadet.id}`} className="btn btn-ghost" onClick={onClose}>
            לתיק של {cadet.firstName}
          </Link>
        </>
      }
    >
      <div className="enf">
        <div className="enf-head">
          <span className={`enf-time ${tone}`}>
            <span className="enf-time-n mono">{n}</span>
            <span className="enf-time-w">{timeWord(n)}</span>
          </span>
          <div className="grow">
            <div className="enf-case">
              {offense.category && <span className="muted">{offense.category} › </span>}
              {offense.name}
            </div>
            <div className="small muted">
              {cadet.fullName}
              {cadet.teamName && `${GAP}${cadet.teamName}`}{GAP}<Icon name="check" size={12} /> נשמר בתיק
            </div>
          </div>
        </div>

        {saved.formal && (
          <div className="enf-flag t-red" role="status">
            <Icon name="shield" size={16} /> נרשמה הערת משמעת - {saved.notes} מתוך {DISCIPLINE_NOTE_LIMIT}
            {saved.committee && <>{GAP}{cadet.firstName} עולה {committeeTo(DISCIPLINE_COMMITTEE_KIND)}</>}
          </div>
        )}
        {!saved.formal && step?.note && (
          <div className="enf-flag t-orange" role="status">
            <Icon name="alert" size={16} /> המדרג קובע הערת משמעת, והיא לא נרשמה. אפשר לרשום אותה בתיק הצוער.
          </div>
        )}
        {step?.committee && (
          <div className="enf-flag t-red" role="status">
            <Icon name="alert" size={16} /> לפי המדרג: עולה לוועדת הערכה{GAP}{' '}
            <Link to={`/evaluations/${cadet.id}`} onClick={onClose}>
              לתיק ההערכה
            </Link>
          </div>
        )}

        <section className="enf-part">
          <h3 className="enf-title">
            <Icon name="checks" size={16} /> הצעדים לפי מדרג האכיפה
          </h3>
          <ol className="enf-ladder">
            {offense.steps.map((own, i) => {
              const k = i + 1;
              const state = k < at ? 'is-past' : k === at ? 'is-now' : k === at + 1 ? 'is-next' : 'is-later';
              // this time: what was said for it (the course's rule for the week may add to the table's)
              const s = k === at && step && !saved.beyond ? step : own;
              return (
                <li key={k} className={`enf-step ${state}`} aria-current={k === at ? 'step' : undefined}>
                  <span className="enf-step-n mono" aria-hidden="true">
                    {k}
                  </span>
                  <span className="enf-step-body">
                    <span className="enf-step-when">
                      {timeWord(k)}
                      {k === at && <b>{GAP}עכשיו</b>}
                      {k === at + 1 && `${GAP}בפעם הבאה`}
                    </span>
                    <span className="enf-step-text">{s ? stepWords(s.text) : 'אין צעד במדרג'}</span>
                  </span>
                  {s?.note && <span className="badge t-red enf-step-tag">הערת משמעת</span>}
                  {s?.committee && <span className="badge t-red enf-step-tag">ועדה</span>}
                </li>
              );
            })}
          </ol>
          {saved.why && <p className="tiny muted enf-why">{saved.why}</p>}
          {saved.beyond && <p className="tiny muted">זו {theTime(n)} - מעבר לשלבים שבמדרג, ולכן הצעד האחרון שבו.</p>}
        </section>

        <section className="enf-part">
          <div className="row gap-8">
            <h3 className="enf-title grow">
              <Icon name="message" size={16} /> מה להגיד ל{cadet.firstName}
            </h3>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void copy()}>
              <Icon name="copy" size={14} /> העתקה
            </button>
          </div>
          {letter ? (
            <>
              <p className="tiny muted enf-sub">נוסח הערת המשמעת מהמסמך של הקורס:</p>
              <LetterText letter={letter} />
            </>
          ) : (
            <>
              <p className="tiny muted enf-sub">נקודות לשיחה, לפי המדרג:</p>
              <ul className="enf-say">
                {points.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>
    </Modal>
  );
}
