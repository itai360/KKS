// A training track's plan approval (server/src/plans.ts - trackPlanDocument): as a week's (PlansPage.tsx), a
// document the commander presents to the commander above them - the track's activities in the schedule, its
// tasks across the course's weeks, goals, achievements, emphases, risks and what is asked of them. It starts as
// a draft written from the course's data; any part can be rewritten, the approval is recorded, and it prints.

import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { shortDate } from '@shared/dates';
import type { PlanSectionKey, TrackPlanDocument } from '@shared/types';
import { DocPager, ShareButton, useDocNav, type DocLink, WordButton } from '../components/DocNav';
import { FoldTitle, useFolds, wholeForWord } from '../components/DocFold';
import { ApproveDialog, EditButton, EditDialog, EmphasesDialog, EmphasesTable, KIND_LABELS, planAreas, Prep, StatusSteps, whenOf as when, Wording } from '../components/PlanParts';
import { Icon } from '../components/Icon';
import { SectionRail, type RailItem } from '../components/SectionRail';
import { TrackPreviousDebriefs } from '../components/PreviousDebriefs';
import { useToast } from '../components/Toasts';
import { Loading, PageError } from '../components/ui';
import { api } from '../lib/api';
import { todayKey } from '../lib/format';
import { haptic } from '../lib/haptics';
import { emitLocalChange } from '../lib/realtime';
import { useSession } from '../lib/session';
import { usePageTitle } from '../lib/title';
import { useApi } from '../lib/useApi';

const SECTION_TITLES: Record<PlanSectionKey, string> = {
  goals: 'מטרות הציר',
  achievements: 'הישגים נדרשים',
  emphases: 'דגשים',
  requests: 'בקשות מהמפקד הממונה',
};

const TOPICS = ['plans', 'weeks', 'events', 'tasks', 'users', 'cadets', 'debriefs', 'settings'];

export function TrackPlanPage() {
  const { trackId } = useParams();
  const toast = useToast();
  const { settings, tracks, viewing, isCommander } = useSession();
  const { data: doc, error, status, loading, setData } = useApi<TrackPlanDocument>(`/api/plans/tracks/${trackId}`, TOPICS);
  const [editing, setEditing] = useState<PlanSectionKey | 'bluf' | null>(null);
  const [approving, setApproving] = useState(false);
  const folds = useFolds();
  // the approval just recorded: its line at the foot of the document comes in, stamped
  const [justApproved, setJustApproved] = useState(false);
  useEffect(() => {
    if (!justApproved) return;
    document.querySelector('.plan-approval')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
    const t = setTimeout(() => setJustApproved(false), 2200);
    return () => clearTimeout(t);
  }, [justApproved]);
  usePageTitle(doc ? `אישור תוכנית - ציר ${doc.track.name}` : 'אישור תוכנית לציר');
  // the track before and after, in the order of the tracks' list: by name, the arrows, a swipe on a phone
  const page = useRef<HTMLDivElement>(null);
  const at = tracks.findIndex((x) => x.id === Number(trackId));
  const link = (i: number): DocLink | null => {
    const x = tracks[i];
    return x ? { to: `/plans/tracks/${x.id}`, label: `ציר ${x.name}`, api: `/api/plans/tracks/${x.id}` } : null;
  };
  const prev = at > 0 ? link(at - 1) : null;
  const next = at >= 0 ? link(at + 1) : null;
  useDocNav({ prev, next, swipe: page });

  if (loading && !doc)
    return (
      <div className="page" ref={page}>
        <Loading rows={7} />
      </div>
    );
  if (!doc)
    return (
      <div className="page" ref={page}>
        <PageError error={error} status={status} what="הציר" back="/plans?view=tracks" backLabel="לאישור תוכניות" />
      </div>
    );

  const t = doc.track;
  const canEdit = !viewing;
  // an emphasis by its area - the course's areas, as a task's "תחום"
  const areas = planAreas(settings.domains);
  const title = `אישור תוכנית - ציר ${t.name}`;
  const today = todayKey();
  const ahead = doc.events.filter((e) => e.endDate >= today).length;

  const save = async (body: Record<string, unknown>, done?: string) => {
    const d = await api.patch<TrackPlanDocument>(`/api/plans/tracks/${t.id}`, body);
    setData(d);
    emitLocalChange('plans');
    if (done) toast({ title: done, tone: 'green' });
  };
  const saveSection = (k: PlanSectionKey | 'bluf') => async (value: string | null) => {
    if (k === 'bluf') return save({ bluf: value === null ? null : value.trim() });
    const items = value === null ? null : value.split('\n').map((l) => l.replace(/^\s*(?:[-*•·]|\d+[.)])\s*/, '').trim()).filter(Boolean);
    return save({ [k]: items });
  };
  const setStatus = (s: 'draft' | 'ready', done: string) => void save({ status: s }, done).catch((e: Error) => toast({ title: e.message, tone: 'red' }));

  const section = (k: PlanSectionKey, n: number, ordered = true) => {
    const s = doc.sections[k];
    const List = ordered ? 'ol' : 'ul';
    return (
      <section id={`plan-${k}`} className={folds.cls(`plan-${k}`)}>
        <div className="plan-h2">
          <FoldTitle folds={folds} id={`plan-${k}`}>
            {n}. {SECTION_TITLES[k]}
          </FoldTitle>
          <Wording edited={s.edited} />
          {canEdit && <EditButton label={SECTION_TITLES[k]} onClick={() => setEditing(k)} />}
        </div>
        {s.items.length ? (
          <List className="doc-list">
            {s.items.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </List>
        ) : (
          <p className="muted">אין סעיפים.</p>
        )}
      </section>
    );
  };

  const hasLessons = doc.lessons.length > 0;
  const parts: RailItem[] = [
    ['plan-bluf', 'השורה התחתונה'],
    ['plan-events', 'הפעילויות'],
    ['plan-weeks', 'לאורך הקורס'],
    ['plan-goals', 'מטרות'],
    ['plan-achievements', 'הישגים'],
    ['plan-emphases', 'דגשים'],
    ['plan-risks', 'סיכונים'],
    ['plan-picture', 'תמונת מצב'],
    ...(hasLessons ? [['plan-lessons', 'לקחים']] : []),
    ['plan-requests', 'בקשות'],
  ].map(([id, label], i) => ({ id, label, n: i + 1 }));

  return (
    <div className="page doc-page" ref={page}>
      <div className="doc-toolbar no-print">
        <DocPager prev={prev} next={next} noun="מסמכי אישור התוכנית לצירים" position={at >= 0 ? `${at + 1} מתוך ${tracks.length}` : undefined} />
        <StatusSteps status={doc.status} />
        {doc.changes.length > 0 && <span className="badge t-yellow">השתנה מאז האישור</span>}
        <span className="grow" />
        {canEdit && doc.status === 'draft' && (
          <button className="btn" onClick={() => setStatus('ready', 'המסמך מסומן כמוכן להצגה')}>
            <Icon name="check" /> מוכן להצגה
          </button>
        )}
        {canEdit && doc.status === 'ready' && (
          <button className="btn btn-ghost" onClick={() => setStatus('draft', 'המסמך חזר לטיוטה')}>
            חזרה לטיוטה
          </button>
        )}
        {/* approving - and taking an approval back - is the commander's */}
        {canEdit && isCommander && doc.status === 'approved' && (
          <button className="btn btn-ghost" onClick={() => setStatus('ready', 'האישור בוטל')}>
            ביטול האישור
          </button>
        )}
        {canEdit && isCommander && (
          <button className="btn" onClick={() => setApproving(true)}>
            <Icon name="shield" /> {doc.status === 'approved' ? 'עדכון האישור' : 'רישום אישור'}
          </button>
        )}
        <ShareButton title={title} />
        <WordButton title={title} {...wholeForWord} />
        <button className="btn btn-primary" onClick={() => window.print()}>
          <Icon name="print" /> הדפסה / PDF
        </button>
      </div>

      <div className="prev-debrief-row">
        <TrackPreviousDebriefs trackId={t.id} />
      </div>
      <SectionRail label="חלקי המסמך" items={parts} onGo={folds.open} />
      <article className="doc plan-doc" aria-label={title}>
        <header className="doc-head">
          <div className="doc-kicker">{settings.courseName}</div>
          <h1 data-bar-title={`אישור תוכנית - ציר ${t.name}`}>אישור תוכנית</h1>
          <div className="doc-title">ציר {t.name}</div>
          <table className="doc-meta">
            <tbody>
              <tr>
                <th>אחראי הציר</th>
                <td>{t.leadName ?? '-'}</td>
                <th>פעילויות בלו"ז</th>
                <td>
                  {doc.events.length ? `${doc.events.length}` : 'אין עדיין'}
                  {doc.events.length > 0 && ahead < doc.events.length && (ahead ? ` (${ahead} לפנינו)` : ' (כולן עברו)')}
                </td>
              </tr>
              <tr>
                <th>מוכנות</th>
                <td>{t.totalTasks ? `${t.readiness}% (${t.doneTasks}/${t.totalTasks} משימות)` : 'אין משימות הכנה'}</td>
                <th>באיחור</th>
                <td>{t.overdueTasks ? `${t.overdueTasks} משימות` : 'אין'}</td>
              </tr>
            </tbody>
          </table>
        </header>

        {doc.changes.length > 0 && (
          <div className="plan-changes" role="note">
            <b>השתנה מאז האישור ב-{doc.approval ? shortDate(doc.approval.on) : ''}:</b>
            <ul>
              {doc.changes.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          </div>
        )}

        <section id="plan-bluf" className={folds.cls('plan-bluf')}>
          <div className="plan-h2">
            <FoldTitle folds={folds} id="plan-bluf">1. השורה התחתונה</FoldTitle>
            <Wording edited={doc.bluf.edited} />
            {canEdit && <EditButton label="השורה התחתונה" onClick={() => setEditing('bluf')} />}
          </div>
          <p className="plan-bluf">{doc.bluf.text}</p>
        </section>

        <section id="plan-events" className={folds.cls('plan-events')}>
          <FoldTitle folds={folds} id="plan-events">2. הפעילויות של הציר בלו"ז</FoldTitle>
          {doc.events.length ? (
            <table className="doc-table plan-events">
              <thead>
                <tr>
                  <th style={{ width: 120 }}>מתי</th>
                  <th>פעילות</th>
                  <th style={{ width: '18%' }}>מקום</th>
                  <th style={{ width: '16%' }}>אחראי</th>
                  <th style={{ width: 110 }}>הכנות</th>
                </tr>
              </thead>
              <tbody>
                {doc.events.map((e) => (
                  <tr key={e.key} className={e.endDate < today ? 'is-past' : undefined}>
                    <td className="mono">
                      {when(e)}
                      {e.startTime && e.endDate === e.date && (
                        <div className="tiny muted">
                          {e.startTime}
                          {e.endTime ? `-${e.endTime}` : ''}
                        </div>
                      )}
                    </td>
                    <td>
                      {e.title} <span className={`plan-kind k-${e.kind}`}>{KIND_LABELS[e.kind]}</span>
                      {e.night && <span className="plan-kind k-night">לילה</span>}
                    </td>
                    <td>{e.location || '-'}</td>
                    <td>{e.ownerName ?? '-'}</td>
                    <td>
                      <Prep e={e} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">
              אין עדיין פעילויות בלו"ז ששמן כולל {[t.name, ...t.keywords].map((w) => `"${w}"`).join(' או ')}. <Link className="no-print" to="/schedule">ללו"ז</Link>
            </p>
          )}
        </section>

        <section id="plan-weeks" className={folds.cls('plan-weeks')}>
          <FoldTitle folds={folds} id="plan-weeks">3. הציר לאורך הקורס</FoldTitle>
          {doc.byWeek.length ? (
            <table className="doc-table plan-track-weeks">
              <thead>
                <tr>
                  <th>שבוע</th>
                  <th style={{ width: 110 }}>משימות</th>
                  <th style={{ width: '34%' }}>מוכנות</th>
                </tr>
              </thead>
              <tbody>
                {doc.byWeek.map((w) => (
                  <tr key={w.weekId ?? w.name}>
                    <td>
                      {w.number !== null && <span className="mono">{w.number}. </span>}
                      {w.name}
                      {w.startDate && <span className="tiny muted mono"> · {shortDate(w.startDate)}</span>}
                    </td>
                    <td className="mono">
                      {w.done}/{w.total}
                    </td>
                    <td>
                      <span className="plan-prep" title={`${w.done} מתוך ${w.total} משימות`}>
                        <span className="bar" aria-hidden="true">
                          <span style={{ width: `${w.readiness}%` }} className={w.readiness === 100 ? 'ok' : w.readiness < 50 ? 'low' : ''} />
                        </span>
                        <span className="mono small">{w.readiness}%</span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">
              אין עדיין משימות בציר. <Link className="no-print" to={`/tracks/${t.id}`}>לציר</Link>
            </p>
          )}
          {t.goals && (
            <>
              <h3>מטרות הציר כפי שהוגדרו</h3>
              <p style={{ whiteSpace: 'pre-wrap' }}>{t.goals}</p>
            </>
          )}
        </section>

        {section('goals', 4)}
        {section('achievements', 5)}
        <section id="plan-emphases" className={folds.cls('plan-emphases')}>
          <div className="plan-h2">
            <FoldTitle folds={folds} id="plan-emphases">
              6. {SECTION_TITLES.emphases}
            </FoldTitle>
            <Wording edited={doc.sections.emphases.edited} />
            {canEdit && <EditButton label={SECTION_TITLES.emphases} onClick={() => setEditing('emphases')} />}
          </div>
          {doc.sections.emphases.items.length ? <EmphasesTable items={doc.sections.emphases.items} areas={areas} /> : <p className="muted">אין דגשים.</p>}
        </section>

        <section id="plan-risks" className={folds.cls('plan-risks')}>
          <FoldTitle folds={folds} id="plan-risks">7. סיכונים ומענה</FoldTitle>
          {doc.risks.length ? (
            <table className="doc-table plan-risks">
              <thead>
                <tr>
                  <th>נקודה</th>
                  <th style={{ width: '42%' }}>מענה</th>
                </tr>
              </thead>
              <tbody>
                {doc.risks.map((r, i) => (
                  <tr key={i} className={r.level}>
                    <td>
                      <span className={`plan-level ${r.level}`}>{r.level === 'high' ? 'גבוה' : 'בינוני'}</span> {r.text}
                    </td>
                    <td>{r.answer}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">לא זוהו נקודות שדורשות מענה מיוחד.</p>
          )}
        </section>

        <section id="plan-picture" className={folds.cls('plan-picture')}>
          <FoldTitle folds={folds} id="plan-picture">8. תמונת מצב</FoldTitle>
          <div className="plan-kpis">
            <div className={t.totalTasks && t.readiness < 50 ? 'warn' : ''}>
              <b>{t.totalTasks ? `${t.readiness}%` : '-'}</b>
              <span>מוכנות הציר</span>
            </div>
            <div className={t.overdueTasks ? 'bad' : ''}>
              <b>{t.overdueTasks}</b>
              <span>משימות באיחור</span>
            </div>
            <div className={t.blockedTasks ? 'warn' : ''}>
              <b>{t.blockedTasks}</b>
              <span>משימות תקועות</span>
            </div>
            <div>
              <b>{doc.cadets.active}</b>
              <span>צוערים פעילים</span>
            </div>
            <div className={doc.cadets.watch ? 'warn' : ''}>
              <b>{doc.cadets.watch}</b>
              <span>במעקב</span>
            </div>
            <div className={doc.cadets.risk ? 'bad' : ''}>
              <b>{doc.cadets.risk}</b>
              <span>בסיכון</span>
            </div>
          </div>
          {t.nextDeadline && (
            <p className="small muted mt-8">
              המשימה הפתוחה הקרובה: עד <span className="mono">{shortDate(t.nextDeadline.slice(0, 10))}</span>
            </p>
          )}
        </section>

        {hasLessons && (
          <section id="plan-lessons" className={folds.cls('plan-lessons')}>
            <FoldTitle folds={folds} id="plan-lessons">9. לקחים לציר</FoldTitle>
            <ul className="doc-list">
              {doc.lessons.map((l, i) => (
                <li key={i}>
                  {l.body}
                  <span className="muted small">
                    {' '}
                    · {l.from}
                    {l.note && ` · ${l.note}`}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {section('requests', hasLessons ? 10 : 9)}

        <footer className="doc-foot">
          {doc.approval ? (
            <div className={`plan-approval${justApproved ? ' just-approved' : ''}`}>
              <div>
                <Icon name="check" size={16} /> <b>אושר</b> ע"י {doc.approval.by}, ב-<span className="mono">{shortDate(doc.approval.on)}</span>
              </div>
              {doc.approval.notes && (
                <div className="mt-8">
                  <b>הערות והנחיות המאשר:</b> <span style={{ whiteSpace: 'pre-wrap' }}>{doc.approval.notes}</span>
                </div>
              )}
            </div>
          ) : (
            <div className="doc-sign">
              <div>
                <span>מאשר (דרגה, שם ותפקיד)</span>
                <span className="line" />
              </div>
              <div>
                <span>תאריך וחתימה</span>
                <span className="line" />
              </div>
              <div className="span-2">
                <span>הערות והנחיות המאשר</span>
                <span className="line" />
                <span className="line" />
              </div>
            </div>
          )}
          <div className="tiny muted">
            הופק ב-{shortDate(todayKey())} ממערכת ניהול הקורס
            {doc.updatedByName && doc.updatedAt && ` · נערך לאחרונה ע"י ${doc.updatedByName}`}
          </div>
        </footer>
      </article>

      {editing === 'emphases' && (
        <EmphasesDialog items={doc.sections.emphases.items} edited={doc.sections.emphases.edited} areas={areas} onSave={(items) => save({ emphases: items })} onClose={() => setEditing(null)} />
      )}
      {editing && editing !== 'emphases' && (
        <EditDialog
          title={editing === 'bluf' ? 'השורה התחתונה' : SECTION_TITLES[editing]}
          initial={editing === 'bluf' ? doc.bluf.text : doc.sections[editing].items.join('\n')}
          edited={editing === 'bluf' ? doc.bluf.edited : doc.sections[editing].edited}
          single={editing === 'bluf'}
          hint={editing === 'bluf' ? 'כמה משפטים שמסכמים את הציר למי שיש לו שתי דקות.' : undefined}
          onSave={saveSection(editing)}
          onClose={() => setEditing(null)}
        />
      )}
      {approving && (
        <ApproveDialog<TrackPlanDocument>
          name={`ציר ${t.name}`}
          approval={doc.approval}
          url={`/api/plans/tracks/${t.id}/approve`}
          scope="של הציר"
          onClose={() => setApproving(false)}
          onDone={(d) => {
            setData(d);
            setApproving(false);
            emitLocalChange('plans');
            haptic('success');
            setJustApproved(true);
            toast({ title: 'האישור נרשם', tone: 'green' });
          }}
        />
      )}
    </div>
  );
}
