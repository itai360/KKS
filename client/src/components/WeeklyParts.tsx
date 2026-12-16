// Two parts of the weekly (pages/WeeklyPage.tsx) that read what the course already has:
// - the week's schedule by its main blocks and goals - as the week's plan has them (server/src/plans.ts), and
// - enforcing the procedures: the cadets reported for not keeping one since the weekly before, and which.

import { Link } from 'react-router';
import { shortDate, weekdayName } from '@shared/dates';
import { byHe } from '@shared/sort';
import { PROCEDURE_KINDS, PROCEDURE_LABELS, byCadet, kindCounts, type ProcedureCadet, type ProcedureOverview } from '@shared/procedures';
import type { PlanEvent, WeekPunishment, WeekPunishments } from '@shared/types';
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

/** how heavy a row is: a committee, a discipline note, a punishment, nothing */
const severity = (r: WeekPunishment) => (r.committee ? 3 : r.note ? 2 : r.punishment && !r.none ? 1 : 0);

/**
 * What punishments are due in the time given, in short: a row for each punishment the enforcement ladder gives -
 * the discipline notes and committees first - with the cadets who are to get it. Records the ladder gives no
 * punishment for (a threshold week, a case without a step) are left out.
 */
export function PunishmentsTable({ data, error, afterWeekly }: { data: WeekPunishments | null; error: string | null; afterWeekly: boolean }) {
  if (!data) return error ? <p className="small muted">לא הצלחנו לקרוא את העונשים: {error}</p> : <div className="skeleton" style={{ height: 60 }} aria-busy="true" />;
  const due = data.rows.filter((r) => severity(r) > 0);
  const byStep = new Map<string, { punishment: string; sev: number; cadets: Map<number, { id: number; name: string; n: number }> }>();
  for (const r of due) {
    const g = byStep.get(r.punishment) ?? { punishment: r.punishment, sev: 0, cadets: new Map() };
    g.sev = Math.max(g.sev, severity(r));
    const c = g.cadets.get(r.cadetId) ?? { id: r.cadetId, name: r.cadetName, n: 0 };
    c.n++;
    g.cadets.set(r.cadetId, c);
    byStep.set(r.punishment, g);
  }
  const rows = [...byStep.values()].sort((a, b) => b.sev - a.sev || b.cadets.size - a.cadets.size || byHe(a.punishment, b.punishment));
  const notes = due.filter((r) => r.note).length;
  return (
    <div className="wpun">
      <div className="wpun-head">
        <h3 className="wpun-title">עונשים לביצוע</h3>
        {notes > 0 && (
          <span className="wpun-sum">
            <b className="wpun-red">{notes}</b> הערות משמעת
          </span>
        )}
      </div>
      {rows.length ? (
        <table className="wpun-table">
          <tbody>
            {rows.map((g) => (
              <tr key={g.punishment}>
                <td className="wpun-pun">
                  <span className={`wpun-step${g.sev >= 2 ? ' is-red' : ''}`}>{g.punishment}</span>
                </td>
                <td className="wpun-who-list">
                  {[...g.cadets.values()]
                    .sort((a, b) => byHe(a.name, b.name))
                    .map((c, i) => (
                      <span key={c.id}>
                        {i > 0 && ', '}
                        <Link to={`/cadets/${c.id}`}>{c.name}</Link>
                        {c.n > 1 && <b className="wpun-times"> ×{c.n}</b>}
                      </span>
                    ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="small weekly-all-settled">
          <CheckMark size={16} /> אין עונשים לביצוע {afterWeekly ? 'מאז השבועי הקודם' : 'בשבוע האחרון'}.
        </p>
      )}
    </div>
  );
}
