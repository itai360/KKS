// Two parts of the weekly (pages/WeeklyPage.tsx) that read what the course already has:
// - the week's schedule by its main blocks and goals - as the week's plan has them (server/src/plans.ts), and
// - enforcing the procedures: the cadets reported for not keeping one since the weekly before, and which.

import { Link } from 'react-router';
import { shortDate, weekdayName } from '@shared/dates';
import { PROCEDURE_KINDS, PROCEDURE_LABELS, byCadet, kindCounts, type ProcedureCadet, type ProcedureOverview } from '@shared/procedures';
import type { PlanEvent, WeekPunishments } from '@shared/types';
import type { WeeklyBrief } from '@shared/weekly';
import { CheckMark } from './CheckMark';
import { Icon } from './Icon';
import { KIND_LABELS } from './PlanParts';
import { todayKey } from '../lib/format';

const when = (e: PlanEvent) =>
  e.endDate !== e.date ? `${weekdayName(e.date)}-${weekdayName(e.endDate)} ${shortDate(e.date)}-${shortDate(e.endDate)}` : `${weekdayName(e.date)} ${shortDate(e.date)}`;

/** the week's main blocks, by day, and its goals - the first part, before the days one by one */
export function WeekBriefPart({ brief, error, weekId, canPlans }: { brief: WeeklyBrief | null; error: string | null; weekId: number; canPlans: boolean }) {
  const today = todayKey();
  if (!brief)
    return error ? (
      <p className="small muted">לא הצלחנו לקרוא את הלבנות והמטרות של השבוע: {error}</p>
    ) : (
      <div className="wbrief" aria-busy="true">
        <div className="skeleton" style={{ height: 120 }} />
        <div className="skeleton" style={{ height: 120 }} />
      </div>
    );
  return (
    <div className="wbrief">
      <div className="wbrief-col">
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
      <div className="wbrief-col">
        <div className="wbrief-head">
          <Icon name="target" size={16} />
          <h3 className="grow">מטרות השבוע</h3>
          {canPlans && (
            <Link to={`/plans/${weekId}`} className="btn btn-ghost btn-sm">
              {brief.goalsEdited ? 'באישור התוכנית' : 'טיוטה - לעריכה'}
              <Icon name="chevronLeft" size={14} />
            </Link>
          )}
        </div>
        {brief.topic && <p className="small wbrief-topic">{brief.topic}</p>}
        <ol className="wbrief-goals">
          {brief.goals.map((g, i) => (
            <li key={i}>{g}</li>
          ))}
        </ol>
      </div>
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

/**
 * Who gets a punishment in the time given: a row for each discipline record, with what the enforcement ladder
 * gives for it - a discipline note and a committee in red, the threshold week's "no punishment" in gray.
 */
export function PunishmentsTable({ data, error, afterWeekly }: { data: WeekPunishments | null; error: string | null; afterWeekly: boolean }) {
  if (!data) return error ? <p className="small muted">לא הצלחנו לקרוא את העונשים: {error}</p> : <div className="skeleton" style={{ height: 90 }} aria-busy="true" />;
  // counted: what has a punishment (not a threshold week's "none", nor a case the ladder holds no step for)
  const due = data.rows.filter((r) => !r.none && !!r.punishment);
  const people = new Set(due.map((r) => r.cadetId)).size;
  const notes = due.filter((r) => r.note).length;
  return (
    <div className="wpun">
      <div className="wpun-head">
        <h3 className="wpun-title">מי מקבל עונש</h3>
        <span className="tiny muted grow">
          {people ? `${people} צוערים · ${due.length} עונשים` : 'אין עונשים לפי המדרג'}
          {notes ? ` · ${notes} הערות משמעת` : ''}
          {data.scope === 'teams' ? ' · הצוערים בצוותים שלך' : data.scope === 'mine' ? ' · הרישומים שלך' : ''}
        </span>
      </div>
      {data.rows.length ? (
        <div className="table-wrap">
          <table className="table wpun-table">
            <thead>
              <tr>
                <th>צוער</th>
                <th>צוות</th>
                <th>על מה</th>
                <th>פעם</th>
                <th>העונש</th>
                <th>תאריך</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.recordId} className={r.none ? 'is-none' : undefined}>
                  <td>
                    <Link to={`/cadets/${r.cadetId}`} className="strong">
                      {r.cadetName}
                    </Link>
                  </td>
                  <td className="small">{r.teamName ?? '-'}</td>
                  <td className="small">{r.what}</td>
                  <td className="small nowrap">{r.occurrence ? timeWord(r.occurrence) : '-'}</td>
                  <td>
                    {r.punishment ? (
                      <span className={`wpun-step${r.committee || r.note ? ' is-red' : r.none ? ' is-none' : ''}`}>{r.punishment}</span>
                    ) : (
                      <span className="tiny muted" title="למקרה הזה אין צעד במדרג האכיפה">לא נקבע במדרג</span>
                    )}
                  </td>
                  <td className="small nowrap" title={r.authorName ? `נרשם ע"י ${r.authorName}` : undefined}>
                    {weekdayName(r.occurredOn)} {shortDate(r.occurredOn)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="small weekly-all-settled">
          <CheckMark size={16} /> אף צוער לא צריך לקבל עונש {afterWeekly ? 'מאז השבועי הקודם' : 'בשבוע האחרון'}.
        </p>
      )}
    </div>
  );
}
