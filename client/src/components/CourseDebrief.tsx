// The course's debrief by subject (תחקור קורס) - logistics first: one document of what came up on it through
// the course - the events the debriefs told of, the points raised for the weekly, the lessons - by week and
// date, or by training track (ציר). Made to pass on to the staff officers (גורמי מטה): as Word / Google Docs,
// or printed.

import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { COURSE_DEBRIEF_SUBJECT_LABELS, ENTRY_TYPE_LABELS, ENTRY_TYPES, type CourseDebriefDoc, type CourseDebriefEntry, type CourseDebriefEntryType, type CourseDebriefSubject } from '@shared/courseDebrief';
import { shortDate } from '@shared/dates';
import { WordButton } from './DocNav';
import { Icon } from './Icon';
import { Empty, ErrorBox, Loading, Seg } from './ui';
import { useSession } from '../lib/session';
import { useApi } from '../lib/useApi';
import { GAP } from '../lib/format';

type GroupBy = 'week' | 'track';
const NO_TRACK = 'ללא ציר';

interface Group {
  key: string;
  title: string;
  sub: string;
  entries: CourseDebriefEntry[];
}

export function CourseDebrief() {
  const { settings } = useSession();
  const [subject, setSubject] = useState<CourseDebriefSubject>('logistics');
  const [by, setBy] = useState<GroupBy>('week');
  const [types, setTypes] = useState<CourseDebriefEntryType[]>([...ENTRY_TYPES]);
  const { data, error, loading } = useApi<CourseDebriefDoc>(`/api/course-debrief/${subject}`, ['debriefs', 'weekly', 'weeks', 'tasks', 'settings']);
  const label = COURSE_DEBRIEF_SUBJECT_LABELS[subject];
  const title = `תחקור קורס - ${label}`;

  const shown = useMemo(() => (data?.entries ?? []).filter((e) => types.includes(e.type)), [data, types]);
  const weekName = useMemo(() => new Map((data?.weeks ?? []).map((w) => [w.id, w])), [data]);

  const groups = useMemo((): Group[] => {
    if (!data) return [];
    if (by === 'week') {
      const out: Group[] = data.weeks.map((w) => ({ key: `w${w.id}`, title: w.name, sub: `${shortDate(w.startDate)} - ${shortDate(w.endDate)}`, entries: shown.filter((e) => e.weekId === w.id) }));
      const outside = shown.filter((e) => e.weekId === null || !weekName.has(e.weekId));
      if (outside.length) out.push({ key: 'w-', title: 'מחוץ לשבועות הקורס', sub: '', entries: outside });
      return out.filter((g) => g.entries.length);
    }
    const names = [...new Set(shown.map((e) => e.trackName ?? NO_TRACK))].sort((a, b) => Number(a === NO_TRACK) - Number(b === NO_TRACK) || a.localeCompare(b, 'he'));
    return names.map((n) => ({ key: `t${n}`, title: n === NO_TRACK ? 'כללי - ללא ציר' : `ציר ${n}`, sub: '', entries: shown.filter((e) => (e.trackName ?? NO_TRACK) === n) }));
  }, [data, by, shown, weekName]);

  const counts = Object.fromEntries(ENTRY_TYPES.map((t) => [t, (data?.entries ?? []).filter((e) => e.type === t).length])) as Record<CourseDebriefEntryType, number>;
  const first = shown[0]?.date;
  const last = shown[shown.length - 1]?.date;
  const toggle = (t: CourseDebriefEntryType) => setTypes((l) => (l.includes(t) ? (l.length > 1 ? l.filter((x) => x !== t) : l) : ENTRY_TYPES.filter((x) => x === t || l.includes(x))));

  return (
    <div className="col gap-12 course-debrief">
      <div className="doc-toolbar no-print row wrap gap-8">
        <Seg value={subject} onChange={setSubject} options={[{ value: 'logistics', label: 'לוגיסטיקה' }]} />
        <Seg
          value={by}
          onChange={setBy}
          options={[
            { value: 'week', label: 'לפי שבועות' },
            { value: 'track', label: 'לפי צירים' },
          ]}
        />
        <div className="row wrap gap-6" role="group" aria-label="מה במסמך">
          {ENTRY_TYPES.map((t) => (
            <button key={t} type="button" className={`chip${types.includes(t) ? ' on' : ''}`} aria-pressed={types.includes(t)} onClick={() => toggle(t)}>
              {ENTRY_TYPE_LABELS[t]} <span className="n">{counts[t]}</span>
            </button>
          ))}
        </div>
        <span className="grow" />
        <WordButton title={title} target=".course-doc" />
        <button className="btn btn-primary" onClick={() => window.print()}>
          <Icon name="print" /> הדפסה / PDF
        </button>
      </div>

      <ErrorBox error={error} />
      {loading && !data ? (
        <Loading rows={4} />
      ) : (
        <article className="doc course-doc" aria-label={title}>
          <header className="doc-head">
            <div className="doc-kicker">{settings.courseName}</div>
            <h1>תחקור קורס</h1>
            <div className="doc-title">{label} - לטובת העברה לגורמי מטה</div>
            <table className="doc-meta">
              <tbody>
                <tr>
                  <th>תקופה</th>
                  <td>{first && last ? `${shortDate(first)} - ${shortDate(last)}` : '-'}</td>
                  <th>סידור</th>
                  <td>{by === 'week' ? 'לפי שבועות ותאריכים' : 'לפי צירים ותאריכים'}</td>
                </tr>
                <tr>
                  <th>במסמך</th>
                  <td colSpan={3}>
                    {ENTRY_TYPES.filter((t) => types.includes(t))
                      .map((t) => `${ENTRY_TYPE_LABELS[t]}: ${shown.filter((e) => e.type === t).length}`)
                      .join(GAP)}
                  </td>
                </tr>
              </tbody>
            </table>
          </header>

          {!groups.length ? (
            <Empty icon="lightbulb" title={`לא נמצא עדיין מה שנוגע ל${label}`} text="המסמך נאסף מהתחקירים (ממצאים, לקחים ושאלת הלוגיסטיקה בתחקיר מופע), מהנקודות לשבועי ומלקחי השבוע - כל מה שמדבר על ציוד, הסעות, מזון ומים, לינה, תחמושת וכדומה." />
          ) : (
            groups.map((g) => (
              <section key={g.key}>
                <h2>
                  {g.title}
                  {g.sub && <span className="muted small">{GAP}{g.sub}</span>}
                </h2>
                {ENTRY_TYPES.filter((t) => types.includes(t)).map((t) => {
                  const list = g.entries.filter((e) => e.type === t);
                  if (!list.length) return null;
                  return (
                    <div key={t}>
                      <h3>{ENTRY_TYPE_LABELS[t]}</h3>
                      <table className="doc-table course-doc-table">
                        <thead>
                          <tr>
                            <th>תאריך</th>
                            <th>{by === 'week' ? 'ציר' : 'שבוע'}</th>
                            <th>מה</th>
                            <th>מקור</th>
                          </tr>
                        </thead>
                        <tbody>
                          {list.map((e) => (
                            <tr key={e.key}>
                              <td className="doc-when">{shortDate(e.date)}</td>
                              <td>{by === 'week' ? (e.trackName ?? '-') : (e.weekId !== null ? (weekName.get(e.weekId)?.name ?? '-') : '-')}</td>
                              <td>
                                {e.text}
                                {e.detail && <div className="small muted">{e.detail}</div>}
                              </td>
                              <td className="small">{e.link ? <Link to={e.link}>{e.source}</Link> : e.source}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                })}
              </section>
            ))
          )}
        </article>
      )}
    </div>
  );
}
