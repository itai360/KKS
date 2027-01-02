// The staff's checklist for each cadet (server/src/staffChecks.ts): a table for each team - its cadets down the side,
// what the staff does with each across the top. A square is tapped once it happened; the assignment's asks for its
// grade, which goes into the cadet's evaluation file and the course's grade sheet in Google.

import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { NO_TEAM_ID } from '@shared/cadetStatus';
import { STAFF_CHECK_ITEMS, TALK_DETAILS, type StaffCheckItem, type TalkDetails } from '@shared/staffChecks';
import { FEEDBACK_DOC_TITLES } from '@shared/feedbackDocx';
import type { EvaluationFile, GradeSheetStatus, StaffCheckMark, StaffChecksBoard, StaffChecksTeam } from '@shared/types';
import { CadetStatusDialog } from '../components/CadetStatus';
import { cadetFeedbackSpec } from '../components/CadetFeedbacks';
import { ask } from '../components/Confirm';
import { FeedbackFormDialog } from '../components/ExperienceFeedback';
import { Icon } from '../components/Icon';
import { useToast } from '../components/Toasts';
import { Empty, ErrorBox, Field, Loading, Modal, PageHead } from '../components/ui';
import { api } from '../lib/api';
import { GAP, fmtDateTime } from '../lib/format';
import { emitLocalChange } from '../lib/realtime';
import { useApi } from '../lib/useApi';
import { matchesSearch } from '@shared/search';
import { SearchInput } from '../components/SearchInput';

const SHEET_RESULT: Record<string, { title: string; tone: 'green' | 'red' }> = {
  ok: { title: 'גליון הציונים חובר', tone: 'green' },
  scope: { title: 'לא ניתנה הרשאה ל-Drive - צריך לסמן אותה בחלון של Google', tone: 'red' },
  failed: { title: 'החיבור ל-Google לא הצליח - נסו שוב', tone: 'red' },
  denied: { title: 'החיבור התחיל בחשבון אחר - נסו שוב מכאן', tone: 'red' },
  cancelled: { title: 'החיבור בוטל', tone: 'red' },
};

export function StaffChecksPage() {
  const { data, error, loading, reload } = useApi<StaffChecksBoard>('/api/staff-checks', ['cadets']);
  const [params, setParams] = useSearchParams();
  const toast = useToast();
  const [board, setBoard] = useState<StaffChecksBoard | null>(null);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<{ team: StaffChecksTeam; cadet: StaffChecksTeam['cadets'][number]; item: StaffCheckItem } | null>(null);
  const shown = board ?? data ?? null;
  useEffect(() => {
    setBoard(null);
  }, [data]);

  // back from Google's sign-in: how it went
  useEffect(() => {
    const r = params.get('sheet');
    if (!r) return;
    const m = SHEET_RESULT[r];
    if (m) toast({ title: m.title, tone: m.tone });
    setParams(
      (p) => {
        p.delete('sheet');
        return p;
      },
      { replace: true },
    );
  }, [params, setParams, toast]);

  /** one square, as the server keeps it now */
  const put = (cadetId: number, key: string, mark: StaffCheckMark | null) =>
    setBoard((b) => {
      const base = b ?? data;
      if (!base) return b;
      return {
        ...base,
        teams: base.teams.map((t) => ({
          ...t,
          cadets: t.cadets.map((c) => {
            if (c.id !== cadetId) return c;
            const marks = { ...c.marks };
            if (mark) marks[key] = mark;
            else delete marks[key];
            return { ...c, marks };
          }),
        })),
      };
    });

  const save = async (cadetId: number, key: string, body: { done: boolean; grade?: number | null; data?: Record<string, string>; details?: TalkDetails }) => {
    const r = await api.put<{ mark: StaffCheckMark | null; filled: string[] }>(`/api/staff-checks/${cadetId}/${key}`, body);
    put(cadetId, key, r.mark);
    emitLocalChange('cadets');
    filledNow.current = r.filled ?? [];
    return r.mark;
  };
  const filledNow = useRef<string[]>([]);

  // a square opens its form: what is written there is kept with the mark and shown in the evaluation file
  const tap = (team: StaffChecksTeam, cadet: StaffChecksTeam['cadets'][number], item: StaffCheckItem) => {
    if (!team.canMark && !cadet.marks[item.key]) return;
    setOpen({ team, cadet, item });
  };

  const retry = async (cadetId: number, key: string) => {
    try {
      const r = await api.post<{ mark: StaffCheckMark | null }>(`/api/staff-checks/${cadetId}/${key}/sheet`);
      put(cadetId, key, r.mark);
      toast(r.mark?.sheet === 'written' ? { title: 'הציון נכתב בגליון', tone: 'green' } : { title: r.mark?.sheetNote || 'הציון עוד לא נכתב בגליון', tone: 'red' });
    } catch (e) {
      toast({ title: (e as Error).message, tone: 'red' });
    }
  };

  return (
    <div className="page">
      <PageHead title="מעקב על צוערים" />
      <ErrorBox error={error} />
      {loading && !shown ? (
        <Loading rows={4} />
      ) : !shown ? null : (
        <>
          <GradeSheetCard sheet={shown.sheet} onChanged={() => void reload()} />
          {shown.teams.length > 0 && (
            <div className="filters">
              <SearchInput className="input" value={q} placeholder="חיפוש צוער או צוות" aria-label="חיפוש צוער" onValue={setQ} />
            </div>
          )}
          {!shown.teams.length ? (
            <Empty icon="users" title="אין עדיין צוערים" text="אחרי שמוסיפים צוערים לצוותים, הטבלה של כל צוות מופיעה כאן." />
          ) : (
            (() => {
              // the search: a cadet by name, or a whole team by its name or its commander's
              const teams = q.trim()
                ? shown.teams
                    .map((t) => (matchesSearch(q, t.name, t.commanderName) ? t : { ...t, cadets: t.cadets.filter((c) => matchesSearch(q, c.name)) }))
                    .filter((t) => t.cadets.length)
                : shown.teams;
              return !teams.length ? (
                <Empty icon="search" title="לא נמצאו צוערים" text={`אין צוער או צוות שמתאים ל"${q.trim()}".`} />
              ) : (
                teams.map((t) => <TeamTable key={t.id ?? 'none'} team={t} part={t.cadets.length < (shown.teams.find((x) => x.id === t.id)?.cadets.length ?? 0)} onTap={(c, i) => void tap(t, c, i)} onRetry={(c, k) => void retry(c, k)} />)
              );
            })()
          )}
        </>
      )}
      {open && (
        <CheckDialog
          cadet={open.cadet}
          item={open.item}
          mark={open.cadet.marks[open.item.key] ?? null}
          canMark={open.team.canMark}
          onClose={() => setOpen(null)}
          onFeedback={() => void reload()}
          onClear={async () => {
            await save(open.cadet.id, open.item.key, { done: false });
            setOpen(null);
            toast({ title: 'הסימון בוטל', tone: 'green' });
          }}
          onSave={async (body) => {
            const mark = await save(open.cadet.id, open.item.key, { done: true, ...body });
            setOpen(null);
            const filled = filledNow.current.length ? `${GAP}הוזן בתיק ההערכה: ${filledNow.current.join(', ')}` : '';
            if (body.grade == null) toast({ title: `נשמר - ומופיע בתיק ההערכה${filled}`, tone: 'green' });
            else if (mark?.sheet === 'written') toast({ title: `הציון ${body.grade} נשמר ונכתב בגליון`, tone: 'green' });
            else if (mark?.sheet === 'error') toast({ title: `הציון נשמר - בגליון לא נכתב: ${mark.sheetNote}`, tone: 'red' });
            else toast({ title: `הציון ${body.grade} נשמר בתיק ההערכה`, tone: 'green' });
          }}
        />
      )}
    </div>
  );
}

/** each row of the names as tall as its row of squares (a grade under a square, a long heading) */
function useRowsAlike(names: RefObject<HTMLTableElement | null>, grid: RefObject<HTMLTableElement | null>) {
  useLayoutEffect(() => {
    const g = grid.current;
    const n = names.current;
    if (!g || !n) return;
    const sync = () => {
      for (let i = 0; i < Math.min(g.rows.length, n.rows.length); i++) n.rows[i].style.height = `${g.rows[i].getBoundingClientRect().height}px`;
    };
    sync();
    const watch = new ResizeObserver(sync);
    watch.observe(g);
    return () => {
      watch.disconnect();
    };
  });
}

function TeamTable({ team, part, onTap, onRetry }: { team: StaffChecksTeam; part: boolean; onTap: (c: StaffChecksTeam['cadets'][number], i: StaffCheckItem) => void; onRetry: (cadetId: number, key: string) => void }) {
  const names = useRef<HTMLTableElement>(null);
  const grid = useRef<HTMLTableElement>(null);
  useRowsAlike(names, grid);
  const [who, setWho] = useState<StaffCheckItem | null>(null);
  const count = (key: string) => `${team.cadets.filter((c) => c.marks[key]).length}/${team.cadets.length}`;
  return (
    <section className="card staff-checks-card" aria-labelledby={`team-${team.id ?? 'none'}`}>
      <div className="card-head">
        <Icon name="users" />
        <h2 className="grow" id={`team-${team.id ?? 'none'}`}>
          {team.name}
          {team.commanderName && <span className="small muted">{GAP}{team.commanderName}</span>}
        </h2>
        {team.mine && <span className="badge t-blue">הצוות שלי</span>}
      </div>
      {!team.cadets.length ? (
        <div className="card-body small muted">אין צוערים בצוות.</div>
      ) : (
        <div className="sc-split">
          {/* the names stand apart from the squares and do not move: only the squares scroll sideways (a pinned
              column in a table scrolled right to left is put out of place on an iPhone, and the names were gone).
              Each square says whose it is, so the names here are for the eye alone */}
          <table className="staff-checks sc-names" ref={names} aria-hidden="true">
            <thead>
              <tr>
                <th>שם הצוער</th>
              </tr>
            </thead>
            <tbody>
              {team.cadets.map((c) => (
                <tr key={c.id}>
                  <th title={c.name}>{c.name}</th>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th className="tiny muted">בוצע</th>
              </tr>
            </tfoot>
          </table>
          <div className="staff-checks-scroll">
            <table className="staff-checks sc-grid" ref={grid}>
              <thead>
                <tr>
                  {STAFF_CHECK_ITEMS.map((i) => (
                    <th key={i.key} scope="col">
                      {i.label}
                      {i.grade && <span className="sc-grade-tag">+ ציון</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {team.cadets.map((c) => (
                  <tr key={c.id}>
                    {STAFF_CHECK_ITEMS.map((i) => {
                      const m = c.marks[i.key];
                      const label = `${i.label} - ${c.name}`;
                      return (
                        <td key={i.key}>
                          <button
                            type="button"
                            className={`sc-box${m ? ' on' : ''}`}
                            aria-pressed={!!m}
                            aria-label={label}
                            disabled={!team.canMark && !m}
                            title={m ? `${m.byName ? `${m.byName} · ` : ''}${fmtDateTime(m.at)}${Object.keys(m.data).length ? ' · יש פירוט' : ''}` : team.canMark ? 'סימון - נפתח חלון לפירוט' : 'רק מפקד הצוות מסמן'}
                            onClick={() => onTap(c, i)}
                          >
                            {m && <Icon name="check" size={14} />}
                            {m && Object.keys(m.data).length > 0 && <span className="sc-has-data" aria-hidden="true" />}
                          </button>
                          {m && m.grade !== null && (
                            <span className="sc-grade">
                              {m.grade}
                              {m.sheet === 'written' && (
                                <span className="sc-sheet ok" title={`נכתב בגליון${m.sheetNote ? ` (${m.sheetNote})` : ''}`}>
                                  <Icon name="checks" size={11} />
                                </span>
                              )}
                              {m.sheet === 'error' && (
                                <button type="button" className="sc-sheet err" title={`לא נכתב בגליון: ${m.sheetNote} - לחיצה לניסיון חוזר`} aria-label={`ניסיון חוזר לכתוב בגליון את הציון של ${c.name}`} onClick={() => onRetry(c.id, i.key)}>
                                  !
                                </button>
                              )}
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  {STAFF_CHECK_ITEMS.map((i) => (
                    <td key={i.key} className="tiny muted mono">
                      {/* who is still without it: of the whole team, so not while only some of it is shown */}
                      {part ? (
                        count(i.key)
                      ) : (
                        <button type="button" className="panel-cell" aria-haspopup="dialog" title={`${i.label} - מי בוצע ומי טרם`} onClick={() => setWho(i)}>
                          {count(i.key)}
                        </button>
                      )}
                    </td>
                  ))}
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
      {who && <CadetStatusDialog ask={{ keys: ['checks'], team: team.id ?? NO_TEAM_ID, item: who.key }} title={`${who.label} - ${team.name}`} onClose={() => setWho(null)} />}
    </section>
  );
}

/** a square's form: its guide, its grade where it has one, and what is written - kept with the mark and shown in
 * the evaluation file. The mid and end feedback write the feedback itself */
function CheckDialog({
  cadet,
  item,
  mark,
  canMark,
  onClose,
  onSave,
  onClear,
  onFeedback,
}: {
  cadet: StaffChecksTeam['cadets'][number];
  item: StaffCheckItem;
  mark: StaffCheckMark | null;
  canMark: boolean;
  onClose: () => void;
  onSave: (body: { grade?: number | null; data: Record<string, string>; details?: TalkDetails }) => Promise<void>;
  onClear: () => Promise<void>;
  onFeedback: () => void;
}) {
  const [data, setData] = useState<Record<string, string>>(() => ({ ...(mark?.data ?? {}) }));
  // the whole talk pasted in: sorted into the fields, and what it tells of the cadet's file
  const [whole, setWhole] = useState('');
  const [pasting, setPasting] = useState(false);
  const [details, setDetails] = useState<TalkDetails>({});
  const [splitting, setSplitting] = useState(false);
  const split = async () => {
    setSplitting(true);
    setError(null);
    try {
      const r = await api.post<{ data: Record<string, string>; details: TalkDetails }>(`/api/staff-checks/${cadet.id}/${item.key}/split`, { text: whole });
      setData((d) => ({ ...d, ...r.data }));
      setDetails(r.details ?? {});
      setPasting(false);
    } catch (e) {
      setError((e as Error).message);
    }
    setSplitting(false);
  };
  const [grade, setGrade] = useState(mark?.grade != null ? String(mark.grade) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = Number(grade);
  const gradeOk = !item.grade || (grade.trim() !== '' && Number.isFinite(n) && n >= 0 && n <= 100);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  // the fields the experiences screen writes are its own: not kept here as well
  const synced = !!mark?.synced && !!item.experience;
  const isSynced = (key: string) => synced && !!item.experience?.fields.includes(key);
  const own = synced ? Object.fromEntries(Object.entries(data).filter(([k]) => !isSynced(k))) : data;
  const submit = () => gradeOk && void run(() => onSave({ ...(item.grade ? { grade: n } : {}), data: own, ...(Object.keys(details).length ? { details } : {}) }));
  const clear = async () => {
    const written = Object.values(mark?.data ?? {}).some(Boolean);
    if (!(await ask({ title: `לבטל את הסימון של ${cadet.name}?`, body: [written && 'מה שנכתב כאן יימחק.', mark?.grade != null && `הציון (${mark.grade}) נשאר בתיק ההערכה ובגליון.`].filter(Boolean).join(' ') || undefined, confirm: 'ביטול הסימון', danger: written }))) return;
    void run(onClear);
  };
  return (
    <Modal
      wide={item.fields.length > 3}
      narrow={item.fields.length <= 1 && !item.feedback}
      title={`${item.label} - ${cadet.name}`}
      onClose={onClose}
      footer={
        canMark ? (
          <>
            {mark && !synced && (
              <button className="btn btn-ghost" onClick={() => void clear()} disabled={busy}>
                ביטול הסימון
              </button>
            )}
            <span className="grow" />
            <button className="btn" onClick={onClose} disabled={busy}>
              סגירה
            </button>
            <button className="btn btn-primary" onClick={submit} disabled={busy || !gradeOk}>
              {busy ? 'שומר...' : mark ? 'שמירה' : 'סימון ושמירה'}
            </button>
          </>
        ) : (
          <button className="btn" onClick={onClose}>
            סגירה
          </button>
        )
      }
    >
      <form
        className="col gap-12 sc-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {mark && (
          <p className="tiny muted">
            סומן {fmtDateTime(mark.at)}
            {mark.byName ? `${GAP}${mark.byName}` : ''}
          </p>
        )}
        {item.experience && (
          <div className="info-box small row gap-6 wrap">
            <span className="grow">
              {synced
                ? item.key === 'experience_feedback'
                  ? 'מסומן ומתעדכן אוטומטית מהמשובים שנכתבו במסך ההתנסויות - כל משוב שנכתב או נערך שם מופיע כאן.'
                  : 'מסומן ומתעדכן אוטומטית מההתנסויות ששובצו עם מטרות במסך ההתנסויות.'
                : item.key === 'experience_feedback'
                  ? 'כשכותבים משוב על התנסות של הצוער במסך ההתנסויות - הוא מסומן כאן אוטומטית, עם תוכן המשוב.'
                  : 'כשמשבצים לצוער התנסות עם מטרות במסך ההתנסויות - הוא מסומן כאן אוטומטית.'}
            </span>
            <Link className="btn btn-sm" to="/experiences" onClick={onClose}>
              למסך ההתנסויות
            </Link>
          </div>
        )}
        {item.guide && (
          <div className="info-box small col gap-6">
            {item.guide.map((g) => (
              <p key={g} style={{ margin: 0 }}>
                {g}
              </p>
            ))}
          </div>
        )}
        {canMark && item.fields.length > 1 && (
          <div className="card card-pad col gap-6 sc-paste">
            {!pasting ? (
              <button type="button" className="btn btn-sm" onClick={() => setPasting(true)}>
                <Icon name="file" size={14} /> הדבקת השיחה כולה - חלוקה לפי הנושאים
              </button>
            ) : (
              <>
                <Field label="כל המלל של השיחה" hint="מדביקים את הסיכום או התמליל כמו שהוא - והוא מתחלק לסעיפים למטה. אחרי זה בודקים ומתקנים לפני השמירה.">
                  <textarea className="input" rows={8} value={whole} onChange={(e) => setWhole(e.target.value)} data-autofocus />
                </Field>
                <div className="row gap-6">
                  <button type="button" className="btn btn-primary btn-sm" disabled={splitting || !whole.trim()} onClick={() => void split()}>
                    {splitting ? 'מחלק...' : 'חלוקה לפי הנושאים'}
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" disabled={splitting} onClick={() => setPasting(false)}>
                    ביטול
                  </button>
                </div>
              </>
            )}
            {Object.keys(details).length > 0 && (
              <div className="small col gap-6">
                <b>ייכנס לתיק ההערכה (רק במקום שעוד ריק):</b>
                {(Object.keys(TALK_DETAILS) as (keyof typeof TALK_DETAILS)[])
                  .filter((k) => details[k])
                  .map((k) => (
                    <label key={k} className="row gap-6">
                      <span className="muted" style={{ minWidth: 80 }}>
                        {TALK_DETAILS[k]}
                      </span>
                      <input className="input grow" value={details[k] ?? ''} onChange={(e) => setDetails((d) => ({ ...d, [k]: e.target.value }))} />
                    </label>
                  ))}
              </div>
            )}
          </div>
        )}
        {item.feedback && <FeedbackPart cadetId={cadet.id} kind={item.feedback} canWrite={canMark} onSaved={onFeedback} />}
        {item.grade && (
          <Field label="הציון (0-100)" required={canMark} hint={canMark ? `נשמר בתיק ההערכה ונכתב בגליון הציונים בעמודה "${item.grade.column}"` : undefined}>
            <input className="input mono" inputMode="decimal" value={grade} onChange={(e) => setGrade(e.target.value)} readOnly={!canMark} data-autofocus aria-invalid={grade !== '' && !gradeOk} />
          </Field>
        )}
        {item.fields.map((f, i) => (
          <div key={f.key} className="col gap-6">
            {f.part && <h3 className="sc-part">{f.part}</h3>}
            <Field label={f.label} hint={f.hint}>
              <textarea
                className="input"
                rows={isSynced(f.key) && f.key !== 'experience' ? 6 : f.part && !f.part.startsWith('רישום') ? 3 : 2}
                value={data[f.key] ?? ''}
                onChange={(e) => setData((d) => ({ ...d, [f.key]: e.target.value }))}
                readOnly={!canMark || isSynced(f.key)}
                {...(i === 0 && !item.grade && !isSynced(f.key) ? { 'data-autofocus': true } : {})}
              />
            </Field>
          </div>
        ))}
        {canMark && item.fields.length > 0 && <p className="tiny muted">מה שנכתב כאן מופיע בתיק ההערכה של הצוער. אפשר לחזור ולהוסיף בכל עת.</p>}
        <ErrorBox error={error} />
      </form>
    </Modal>
  );
}

/** the mid or end feedback from the square: written, or not yet - and its dialog, as in the evaluation file */
function FeedbackPart({ cadetId, kind, canWrite, onSaved }: { cadetId: number; kind: 'mid' | 'end'; canWrite: boolean; onSaved: () => void }) {
  const { data: file, setData, error } = useApi<EvaluationFile>(`/api/evaluations/${cadetId}`, ['cadets']);
  const [writing, setWriting] = useState(false);
  const f = file?.feedbacks?.[kind] ?? null;
  const title = FEEDBACK_DOC_TITLES[kind];
  return (
    <div className="card card-pad col gap-6">
      <ErrorBox error={error} />
      <div className="row gap-6 wrap">
        <b className="grow small">{title}</b>
        {!file ? <span className="tiny muted">טוען...</span> : f ? <span className="badge t-green">ציון {f.score}</span> : <span className="badge">עוד לא נכתב</span>}
      </div>
      {file && canWrite && (
        <button type="button" className={`btn btn-sm${f ? '' : ' btn-primary'}`} onClick={() => setWriting(true)}>
          <Icon name={f ? 'edit' : 'plus'} size={14} /> {f ? `עריכת ה${title}` : `כתיבת ה${title}`}
        </button>
      )}
      <p className="tiny muted" style={{ margin: 0 }}>
        המשוב נשמר בתיק ההערכה, ושמירתו מסמנת את הריבוע.
      </p>
      {writing && file && (
        <FeedbackFormDialog
          spec={cadetFeedbackSpec(file, kind, (feedbacks) => {
            setData({ ...file, feedbacks });
            onSaved();
          })}
          onClose={() => setWriting(false)}
        />
      )}
    </div>
  );
}

/** the course's grade sheet: its link, and the Google account that writes into it */
function GradeSheetCard({ sheet, onChanged }: { sheet: GradeSheetStatus; onChanged: () => void }) {
  const toast = useToast();
  const [url, setUrl] = useState(sheet.url);
  const [busy, setBusy] = useState(false);
  // set up once: a line says how it stands, and opens what there is to set
  const [open, setOpen] = useState(false);
  useEffect(() => {
    setUrl(sheet.url);
  }, [sheet.url]);
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try {
      await fn();
      if (ok) toast({ title: ok, tone: 'green' });
      onChanged();
    } catch (e) {
      toast({ title: (e as Error).message, tone: 'red' });
    }
    setBusy(false);
  };
  const connect = () =>
    run(async () => {
      const r = await api.post<{ url: string }>('/api/grade-sheet/connect');
      window.location.href = r.url;
    });
  const state = !sheet.url ? 'לא הוגדר גליון ציונים' : !sheet.connected ? 'הגליון עוד לא מחובר - הציונים נשמרים בתיקי ההערכה' : sheet.lastError ? sheet.lastError : `הציונים נכתבים בגליון${sheet.fileName ? ` "${sheet.fileName}"` : ''}`;
  if (!sheet.canManage)
    return (
      <div className={`card grade-sheet-card small${sheet.connected && !sheet.lastError ? '' : ' muted'}`} role="status">
        <Icon name="file" size={16} /> {state}
      </div>
    );
  return (
    <section className="card grade-sheet-card" aria-labelledby="grade-sheet-h">
      <div className="row wrap gap-6">
        <Icon name="file" size={18} />
        <b className="grow" id="grade-sheet-h">
          גליון הציונים ב-Google <span className={`small grade-sheet-state ${sheet.lastError ? 'text-red' : 'muted'}`}>{state}</span>
        </b>
        <button type="button" className="btn btn-ghost btn-sm" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'סגירה' : sheet.connected ? 'הגדרות' : 'חיבור הגליון'}
        </button>
      </div>
      {open && (
      <>
      {sheet.connected && sheet.email && <p className="small muted">מחובר בחשבון {sheet.email}</p>}
      <div className="row wrap gap-6">
        <input className="input grow" dir="ltr" placeholder="קישור לגליון (Google Sheets או Excel ב-Drive)" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="קישור לגליון הציונים" />
        <button className="btn" disabled={busy || url.trim() === sheet.url} onClick={() => void run(() => api.put('/api/grade-sheet', { url }), 'הקישור נשמר')}>
          שמירה
        </button>
      </div>
      {sheet.url && (
        <div className="row wrap gap-6">
          {!sheet.available ? (
            <span className="small muted">החיבור ל-Google עוד לא הוגדר בשרת.</span>
          ) : (
            <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => void connect()}>
              <Icon name="link" size={15} /> {sheet.connected ? 'חיבור מחדש / חשבון אחר' : 'חיבור חשבון Google שיכול לערוך את הגליון'}
            </button>
          )}
          {sheet.connected && (
            <>
              <button className="btn btn-sm" disabled={busy} onClick={() => void run(async () => {
                const r = await api.post<{ written: number; failed: number }>('/api/staff-checks/sheet/retry');
                toast({ title: r.written || r.failed ? `נכתבו ${r.written} ציונים${r.failed ? `, ${r.failed} לא` : ''}` : 'כל הציונים כבר בגליון', tone: r.failed ? 'red' : 'green' });
              })}>
                כתיבת הציונים שעוד לא נכתבו
              </button>
              <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void run(() => api.del('/api/grade-sheet'), 'החיבור נותק')}>
                ניתוק
              </button>
            </>
          )}
        </div>
      )}
      <p className="tiny muted">החשבון שמתחברים איתו צריך הרשאת עריכה לגליון. הציון נכתב בשורה של הצוער (לפי מספר אישי או שם), בעמודה של הציון: {STAFF_CHECK_ITEMS.filter((i) => i.grade).map((i) => `"${i.grade!.column}"`).join(', ')}.</p>
      </>
      )}
    </section>
  );
}
