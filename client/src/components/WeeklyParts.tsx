// Parts of the weekly (pages/WeeklyPage.tsx) that read what the course already has:
// - the week's goals, first of all, and its main blocks, in the schedule - as the week's plan has them
//   (server/src/plans.ts), and
// - enforcing the procedures: the cadets reported for not keeping one since the weekly before, and which, and
// - the cadets' status: who was absent (חיסורים, shared/absences.ts) on those days and the days of the week.

import { useState } from 'react';
import { Link } from 'react-router';
import { shortDate, weekdayName } from '@shared/dates';
import { byHe } from '@shared/sort';
import { absenceWhat, daysWord, type CadetAbsenceListed } from '@shared/absences';
import { PROCEDURE_KINDS, PROCEDURE_LABELS, byCadet, kindCounts, type ProcedureCadet, type ProcedureOverview } from '@shared/procedures';
import type { CadetPunishments, PlanEvent, WeekPunishment, WeekPunishments } from '@shared/types';
import type { WeeklyBrief } from '@shared/weekly';
import { CheckMark } from './CheckMark';
import { Icon } from './Icon';
import { KIND_LABELS } from './PlanParts';
import { todayKey } from '../lib/format';
import { useApi } from '../lib/useApi';
import { ErrorBox, Modal } from './ui';

const when = (e: PlanEvent) =>
  e.endDate !== e.date ? `${weekdayName(e.date)}-${weekdayName(e.endDate)} ${shortDate(e.date)}-${shortDate(e.endDate)}` : `${weekdayName(e.date)} ${shortDate(e.date)}`;

/** the week's goals: a card of its own, before the parts of the meeting - always open */
export function WeekGoalsCard({ brief, error, weekId, canPlans }: { brief: WeeklyBrief | null; error: string | null; weekId: number; canPlans: boolean }) {
  return (
    <section className="card weekly-goals" id="weekly-goals" aria-labelledby="weekly-goals-h">
      <div className="card-head">
        <Icon name="target" />
        <h2 className="grow weekly-section-title" id="weekly-goals-h">
          מטרות השבוע
          {brief?.topic && <span className="weekly-section-sub">{brief.topic}</span>}
        </h2>
        {brief && canPlans && (
          <Link to={`/plans/${weekId}`} className="btn btn-ghost btn-sm">
            {brief.goalsEdited ? 'באישור התוכנית' : 'טיוטה - לעריכה'}
            <Icon name="chevronLeft" size={14} />
          </Link>
        )}
      </div>
      <div className="card-body">
        {!brief ? (
          error ? (
            <p className="small muted">לא הצלחנו לקרוא את מטרות השבוע: {error}</p>
          ) : (
            <div className="skeleton" style={{ height: 96 }} aria-busy="true" />
          )
        ) : brief.goals.length ? (
          <ol className="wbrief-goals">
            {brief.goals.map((g, i) => (
              <li key={i}>{g}</li>
            ))}
          </ol>
        ) : (
          <p className="small muted">אין עדיין מטרות לשבוע הזה.</p>
        )}
      </div>
    </section>
  );
}

/** the week's main blocks, by day - the head of the schedule, before the days one by one */
export function WeekBlocks({ brief, error }: { brief: WeeklyBrief | null; error: string | null }) {
  const today = todayKey();
  if (!brief) return error ? <p className="small muted">לא הצלחנו לקרוא את הלבנות הגדולות של השבוע: {error}</p> : <div className="skeleton" style={{ height: 120 }} aria-busy="true" />;
  return (
    <div className="wbrief">
      <div className="wbrief-head">
        <Icon name="layers" size={16} />
        <h3 className="grow">הלבנות הגדולות</h3>
        <span className="count-pill">{brief.key.length}</span>
      </div>
      {brief.key.length ? (
        <ol className="wbrief-blocks">
          {brief.key.map((e) => (
            <li key={e.key} className={`wbrief-block${e.endDate < today ? ' is-past' : e.date <= today ? ' is-now' : ''}`}>
              <span className="wbrief-when">
                <b>{when(e)}</b>
                {e.startTime && e.endDate === e.date && <span className="mono">{e.startTime}</span>}
              </span>
              <span className="wbrief-title">{e.title}</span>
              <span className="wbrief-kind">{KIND_LABELS[e.kind]}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="small muted">אין עדיין לבנות גדולות בלו"ז של השבוע - מבחנים, תרגילים, שטח, טקסים.</p>
      )}
    </div>
  );
}

/** a cadet's reports, by what was not kept: "דיגום - כומתה, תג שם", "טלפון ×2", the words of "אחר" */
function whatOf(c: ProcedureCadet): { text: string; n: number }[] {
  const out: { text: string; n: number }[] = [];
  for (const k of PROCEDURE_KINDS) {
    if (!c.byKind[k]) continue;
    if (k === 'other') for (const o of c.others) out.push({ text: o.text || PROCEDURE_LABELS.other, n: o.count });
    else if (k === 'dress' && c.dress.length) out.push({ text: `${PROCEDURE_LABELS.dress} - ${c.dress.map((d) => d.item).join(', ')}`, n: c.byKind.dress });
    else out.push({ text: PROCEDURE_LABELS[k], n: c.byKind[k] });
  }
  return out;
}

/** "פעם שלישית" - which time, in the course, the cadet's latest report of its kind was */
const ORDINAL = ['', 'ראשונה', 'שנייה', 'שלישית', 'רביעית', 'חמישית'];
const timeWord = (n: number) => (n < ORDINAL.length ? `פעם ${ORDINAL[n]}` : `פעם ${n}`);

/** the cadets reported for not keeping a procedure in the time given, the most first */
export function ProceduresPart({ data, error, since, until, afterWeekly }: { data: ProcedureOverview | null; error: string | null; since: string; until: string; afterWeekly: boolean }) {
  if (!data) return error ? <p className="small muted">לא הצלחנו לקרוא את הדיווחים: {error}</p> : <div className="skeleton" style={{ height: 90 }} aria-busy="true" />;
  const entries = data.entries.filter((e) => e.occurredOn >= since && e.occurredOn <= until);
  const cadets = byCadet(entries);
  const counts = kindCounts(entries);
  const span = since === until ? shortDate(since) : `${shortDate(since)}-${shortDate(until)}`;
  return (
    <div className="wproc">
      <div className="wproc-head">
        <span className="tiny muted grow">
          {afterWeekly ? 'מאז השבועי הקודם' : 'בשבוע האחרון'} · <span className="mono">{span}</span>
          {data.scope === 'teams' ? ' · הצוערים בצוותים שלך' : data.scope === 'mine' ? ' · הדיווחים שלך' : ''}
        </span>
        {PROCEDURE_KINDS.filter((k) => counts[k]).map((k) => (
          <span key={k} className="badge wproc-kind">
            {PROCEDURE_LABELS[k]} <b className="mono">{counts[k]}</b>
          </span>
        ))}
      </div>
      {cadets.length ? (
        <ul className="wproc-list">
          {cadets.map((c) => {
            const most = Math.max(0, ...c.entries.map((e) => e.occurrence ?? 0));
            return (
              <li key={c.cadetId} className="wproc-row">
                <span className={`wproc-n mono${c.total > 1 ? ' is-many' : ''}`} aria-label={`${c.total} דיווחים`}>
                  {c.total}
                </span>
                <span className="wproc-who">
                  <Link to={`/cadets/${c.cadetId}`} className="strong">
                    {c.cadetName}
                  </Link>
                  {c.teamName && <span className="tiny muted"> · {c.teamName}</span>}
                </span>
                <span className="wproc-what">
                  {whatOf(c).map((w) => (
                    <span key={w.text} className="wproc-tag">
                      {w.text}
                      {w.n > 1 && <b className="mono"> ×{w.n}</b>}
                    </span>
                  ))}
                </span>
                {most > 1 && (
                  <span className={`badge ${most >= 3 ? 't-red' : 't-orange'} wproc-again`} title="כמה פעמים בקורס, מאותו סוג">
                    {timeWord(most)} בקורס
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="small weekly-all-settled">
          <CheckMark size={16} /> אף צוער לא דווח על אי עמידה בנהלים {afterWeekly ? 'מאז השבועי הקודם' : 'בשבוע האחרון'}.
        </p>
      )}
      <Link to="/procedures" className="btn btn-ghost btn-sm wproc-all">
        לכל הדיווחים על אי עמידה בנהלים
        <Icon name="chevronLeft" size={14} />
      </Link>
    </div>
  );
}

/** how heavy a row is: a committee, a discipline note, a punishment, nothing */
/** a note on the spot (הערה במקום) is said and done there - not a punishment to give */
const onTheSpot = (r: WeekPunishment) => /הערה\s*במקום/.test(r.punishment) && !r.note && !r.committee;
const severity = (r: WeekPunishment) => (r.committee ? 3 : r.note ? 2 : r.punishment && !r.none && !onTheSpot(r) ? 1 : 0);

/** who gets a punishment in the time given: the cadet, what they did, the punishment - nothing more. A cadet's
 * name opens all they got so far */
export function PunishmentsTable({ data, error }: { data: WeekPunishments | null; error: string | null }) {
  const [cadet, setCadet] = useState<number | null>(null);
  if (!data) return error ? <p className="small muted">לא הצלחנו לקרוא: {error}</p> : <div className="skeleton" style={{ height: 60 }} aria-busy="true" />;
  const rows = data.rows.filter((r) => severity(r) > 0).sort((a, b) => byHe(a.cadetName, b.cadetName) || a.cadetId - b.cadetId || severity(b) - severity(a));
  if (!rows.length) return <p className="small muted">אין עונשים השבוע.</p>;
  return (
    <>
      <table className="wpun-table">
        <thead>
          <tr>
            <th scope="col">צוער</th>
            <th scope="col">מה עשה</th>
            <th scope="col">עונש</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.recordId}>
              <td>
                <button type="button" className="link-btn" onClick={() => setCadet(r.cadetId)} title="כל ההערות שקיבל עד עכשיו">
                  {r.cadetName}
                </button>
              </td>
              <td>{r.what}</td>
              <td className={severity(r) >= 2 ? 'is-red' : undefined}>{r.punishment}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {cadet !== null && <CadetPunishmentsDialog cadetId={cadet} onClose={() => setCadet(null)} />}
    </>
  );
}

/** all a cadet got so far: each time, what for and its punishment - and the bottom line */
function CadetPunishmentsDialog({ cadetId, onClose }: { cadetId: number; onClose: () => void }) {
  const { data, error } = useApi<CadetPunishments>(`/api/punishments/cadets/${cadetId}`, ['cadets']);
  const given = data ? data.rows.filter((r) => severity(r) > 0) : [];
  const last = given.at(-1);
  return (
    <Modal title={data ? `${data.cadetName}${data.teamName ? ` · ${data.teamName}` : ''}` : 'טוען...'} onClose={onClose}>
      <ErrorBox error={error} />
      {!data ? (
        !error && <div className="skeleton" style={{ height: 80 }} aria-busy="true" />
      ) : (
        <div className="col gap-12">
          {!data.rows.length ? (
            <p className="small muted">לא נרשמו לו הערות.</p>
          ) : (
            <table className="wpun-table">
              <thead>
                <tr>
                  <th scope="col">תאריך</th>
                  <th scope="col">מה עשה</th>
                  <th scope="col">עונש</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.recordId}>
                    <td className="mono">{shortDate(r.occurredOn)}</td>
                    <td>
                      {r.what}
                      {r.occurrence ? <span className="tiny muted"> (פעם {r.occurrence})</span> : null}
                    </td>
                    <td className={severity(r) >= 2 ? 'is-red' : undefined}>{r.punishment || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className={`info-box small col gap-6${data.committeeOpen || data.notes >= data.limit ? ' is-red' : ''}`}>
            <b>השורה התחתונה</b>
            <span>
              {data.rows.length} הערות · {data.notes} מתוך {data.limit} הערות משמעת
              {data.committeeOpen ? ' · הועבר לוועדת הערכה (ממתין להחלטה)' : ''}
            </span>
            <span>{last ? `העונש האחרון: ${last.punishment} (${shortDate(last.occurredOn)})` : 'לא נדרש עונש עד עכשיו.'}</span>
          </div>
        </div>
      )}
    </Modal>
  );
}

const absenceDays_ = (a: Pick<CadetAbsenceListed, 'startDate' | 'endDate'>) => (a.startDate === a.endDate ? shortDate(a.startDate) : `${shortDate(a.startDate)}-${shortDate(a.endDate)}`);

/** the cadets' status (סטטוס צוערים): each cadet absent on these days - each absence, its kind and days; the
 *  cadet's name opens their file, where all their absences are */
export function CadetStatusPart({ data, error }: { data: CadetAbsenceListed[] | null; error: string | null }) {
  if (!data) return error ? <p className="small muted">לא הצלחנו לקרוא את החיסורים: {error}</p> : <div className="skeleton" style={{ height: 48 }} aria-busy="true" />;
  if (!data.length) return <p className="small muted">אין חיסורים בימים האלה.</p>;
  const byCadetId = new Map<number, CadetAbsenceListed[]>();
  for (const a of data) byCadetId.set(a.cadetId, [...(byCadetId.get(a.cadetId) ?? []), a]);
  return (
    <table className="wpun-table">
      <thead>
        <tr>
          <th scope="col">צוער</th>
          <th scope="col">חיסור</th>
          <th scope="col">מתי</th>
        </tr>
      </thead>
      <tbody>
        {[...byCadetId.values()].flatMap((list) =>
          list.map((a, i) => (
            <tr key={a.id}>
              <td>
                {i === 0 && (
                  <>
                    <Link to={`/cadets/${a.cadetId}`}>{a.cadetName}</Link>
                    {a.teamName && <span className="tiny muted"> · {a.teamName}</span>}
                  </>
                )}
              </td>
              <td>{absenceWhat(a) || 'חיסור'}</td>
              <td>
                <span className="mono">{absenceDays_(a)}</span> · {daysWord(a.days)}
              </td>
            </tr>
          )),
        )}
      </tbody>
    </table>
  );
}
