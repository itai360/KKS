// Grades (ציונים): every grade of every cadet on one screen - the fitness tests, the exams and the course's other
// grades. On top, a tile for each test: its average, how many are in, and how the grades spread; a tap sorts
// the table by it. Under them the table: a cadet a row, a test a column, each grade tinted by its band, a
// column sorted by a tap on its head. The columns are the course's grade sheet's, in its order and by its
// names (פ"א מפ, כש"ג פתיחה... ציון סופי) - those with no grades yet too - then anything graded that it has
// not; the export is that sheet again, team by team, to fill in and upload back - and a sheet in Google the
// commander linked is read live (components/GradeLive.tsx): what is typed into it appears here by itself. "פירוט" opens each test into
// its own fields (the run and its score, push-ups and their score; the first and the second date). A cadet's
// name opens their evaluation file.

import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { EVALUATION_FIELDS, EXAM_REPS_FIELDS, EXAM_TESTS, EXAM_TEXT_FIELDS, GRADE_SHEET_IDENTITY, isSummaryColumn, testOf } from '@shared/evaluation';
import { matchesSearch } from '@shared/search';
import { byTeamAndName } from '@shared/sort';
import type { EvaluationExams, ExamTest, GradesBoard } from '@shared/types';
import { ExamSheet } from '../components/ExamSheet';
import { GradeLiveBar, useGradeLive } from '../components/GradeLive';
import { GradesImport } from '../components/GradesImport';
import { Icon } from '../components/Icon';
import { Empty, ErrorBox, Loading, PageHead, Seg } from '../components/ui';
import { useSession } from '../lib/session';
import { saveSheet } from '../lib/sheet';
import { fmtDate } from '../lib/format';
import { useApi } from '../lib/useApi';

type Row = GradesBoard['rows'][number];
type Group = { key: string; label: string };

interface Col {
  key: string;
  group: string;
  label: string;
  /** on its tile, out of the table's groups */
  full?: string;
  /** what it sorts by, and what the averages count */
  value: (r: Row) => number | null;
  /** as shown, where it is not the number itself (a run time) */
  text?: (r: Row) => string | null;
  /** a score of 0-100: tinted by its band, and in the averages */
  score: boolean;
  /** the second date: a small mark beside the grade */
  mark?: (r: Row) => string | null;
  /** more about the grade, on hover */
  hint?: (r: Row) => string | null;
  /** sums the others up (ציון סופי): not counted again in the cadet's average */
  summary?: boolean;
  /** a square of "מעקב על צוערים" (פ"א מפ): marked there or not - not a grade */
  check?: boolean;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const fmt = (n: number | null) => (n === null ? '' : Number.isInteger(n) ? String(n) : n.toFixed(1));
const avg = (list: (number | null)[]) => {
  const xs = list.filter((x): x is number => x !== null);
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
};
/** a field's own name within its test: "כושר גופני אמצע - ציון ריצה" is "ציון ריצה" */
const fieldLabel = (f: keyof EvaluationExams) => EVALUATION_FIELDS[f].label.split(' - ').slice(1).join(' - ') || EVALUATION_FIELDS[f].label;

/** the bands a grade is tinted by */
const BANDS = [
  { key: 'low', label: 'מתחת ל-60', test: (n: number) => n < 60 },
  { key: 'mid', label: '60-74', test: (n: number) => n >= 60 && n < 75 },
  { key: 'ok', label: '75-89', test: (n: number) => n >= 75 && n < 90 },
  { key: 'high', label: '90 ומעלה', test: (n: number) => n >= 90 },
] as const;
const bandOf = (n: number | null) => (n === null ? null : BANDS.find((b) => b.test(n))!.key);

/** a test's one column: a fitness test's total (its run and push-ups on hover), an exam's grade that counts -
 *  the second date's, marked, over the first */
function mainColumn(t: ExamTest, group: string, label?: string): Col {
  const test = EXAM_TESTS[t];
  if (test.kind === 'fitness') {
    const [run, runScore, push, pushScore, total] = test.fields;
    const hint = (r: Row) => {
      const e = r.exams;
      const parts = [e[run] !== null ? `ריצה ${e[run]}${e[runScore] !== null ? ` (${e[runScore]})` : ''}` : null, e[push] !== null ? `שכ"ס ${e[push]}${e[pushScore] !== null ? ` (${e[pushScore]})` : ''}` : null].filter(Boolean);
      return parts.length ? parts.join(' · ') : null;
    };
    return { key: t, group, label: label ?? test.label.replace('כושר גופני ', 'כש"ג '), full: label ?? test.label, value: (r) => num(r.exams[total]), score: true, hint };
  }
  const [a, b] = test.fields;
  return {
    key: t,
    group,
    label: label ?? test.label.replace('מבחן ', ''),
    full: label ?? test.label,
    value: (r) => num(r.exams[b]) ?? num(r.exams[a]),
    score: true,
    mark: (r) => (num(r.exams[b]) !== null ? 'ב׳' : null),
    hint: (r) => (num(r.exams[b]) !== null ? `מועד א׳: ${r.exams[a] ?? 'לא נבחן'} · מועד ב׳: ${r.exams[b]}` : null),
  };
}

/** the columns: the grade sheet's, then a test a column (its main grade) - or, in detail, each test's fields */
function columnsOf(board: GradesBoard, detail: boolean): { groups: (Group & { span: number })[]; cols: Col[] } {
  // the course's grade sheet, in its order and by its names - each test once, its main grade
  const sheet: Col[] = [];
  const inSheet = new Set<string>();
  if (!detail) {
    for (const c of board.layout) {
      const t = c.target;
      const summary = isSummaryColumn(c.header);
      if (t?.startsWith('item:')) {
        const id = Number(t.slice(5));
        sheet.push({ key: t, group: 'sheet', label: c.header, value: (r) => num(r.grades[id]), score: true, summary });
      } else if (t) {
        const field = t as keyof EvaluationExams;
        const test = testOf(field);
        const fields = EXAM_TESTS[test].fields as readonly (keyof EvaluationExams)[];
        // the test's own grade (the total, the first date's) stands for the test; another of its fields, for itself
        const main = EXAM_TESTS[test].kind === 'fitness' ? fields[4] === field : fields[0] === field;
        if (main && !inSheet.has(test)) {
          inSheet.add(test);
          sheet.push({ ...mainColumn(test, 'sheet', c.header), summary });
        } else if (!main) sheet.push({ key: field, group: 'sheet', label: c.header, value: (r) => num(r.exams[field]), score: !EXAM_REPS_FIELDS.includes(field), summary });
      } else if (c.check) {
        // marked in "מעקב על צוערים" - marked here
        const key = c.check;
        sheet.push({
          key: `check:${key}`,
          group: 'sheet',
          label: c.header,
          value: (r) => (r.checks[key] ? 1 : null),
          text: (r) => (r.checks[key] ? 'V' : null),
          score: false,
          check: true,
          hint: (r) => (r.checks[key] ? `סומן במעקב על צוערים ב-${fmtDate(r.checks[key].at)}${r.checks[key].byName ? ` · ${r.checks[key].byName}` : ''}` : null),
        });
      } else sheet.push({ key: `sheet:${c.header}`, group: 'sheet', label: c.header, value: () => null, score: true, summary });
      if (t) inSheet.add(t);
    }
  }
  const cols: Col[] = [];
  for (const t of board.tests) {
    if (inSheet.has(t)) continue;
    const test = EXAM_TESTS[t];
    const group = detail ? t : test.kind;
    if (test.kind === 'fitness') {
      if (detail) {
        for (const f of test.fields) {
          const text = EXAM_TEXT_FIELDS.includes(f);
          cols.push({
            key: f,
            group,
            label: fieldLabel(f).replace(' (חזרות)', ''),
            value: (r) => num(r.exams[f]),
            text: text ? (r) => (r.exams[f] === null ? null : String(r.exams[f])) : undefined,
            score: !text && !EXAM_REPS_FIELDS.includes(f),
          });
        }
      } else cols.push(mainColumn(t, group));
    } else {
      const [a, b] = test.fields;
      if (detail) {
        cols.push({ key: a, group, label: 'מועד א׳', value: (r) => num(r.exams[a]), score: true });
        cols.push({ key: b, group, label: 'מועד ב׳', value: (r) => num(r.exams[b]), score: true });
      } else cols.push(mainColumn(t, group));
    }
  }
  // one test a column: the fitness tests together, then the exams - each group once
  if (!detail) cols.sort((a, b) => Number(a.group !== 'fitness') - Number(b.group !== 'fitness'));
  for (const it of board.items) if (!inSheet.has(`item:${it.id}`)) cols.push({ key: `item:${it.id}`, group: 'items', label: it.name, value: (r) => num(r.grades[it.id]), score: true, summary: isSummaryColumn(it.name) });
  cols.unshift(...sheet);

  const names: Record<string, string> = { sheet: 'גליון הציונים', fitness: 'כושר גופני', exam: 'מבחנים', items: 'ציונים נוספים' };
  const groups: (Group & { span: number })[] = [];
  for (const c of cols) {
    const last = groups[groups.length - 1];
    if (last?.key === c.group) last.span++;
    else groups.push({ key: c.group, label: names[c.group] ?? EXAM_TESTS[c.group as keyof typeof EXAM_TESTS]?.label ?? c.group, span: 1 });
  }
  return { groups, cols };
}

type Sort = { key: string; dir: 1 | -1 } | null;

export function GradesPage() {
  const { can } = useSession();
  const board = useApi<GradesBoard>('/api/grades', ['cadets']);
  const checkedAt = useGradeLive(board.data?.live, board.reload);
  const [params, setParams] = useSearchParams();
  const team = params.get('team') ?? '';
  const detail = params.get('view') === 'detail';
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>(null);
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  const data = board.data;
  const { groups, cols } = useMemo(() => (data ? columnsOf(data, detail) : { groups: [], cols: [] }), [data, detail]);
  // the tiles and the cadet's average go by each test's main grade, whatever the table shows - a tile for a
  // column with grades in it, an average of the grades (not of a column that sums them up)
  const mains = useMemo(() => (data ? columnsOf(data, false).cols : []), [data]);
  const tiles = useMemo(() => mains.filter((c) => !c.check && data?.rows.some((r) => c.value(r) !== null)), [mains, data]);
  const average = (r: Row) => avg(mains.filter((c) => !c.summary && !c.check).map((c) => c.value(r)));

  const teams = useMemo(() => {
    const m = new Map<number, string>();
    for (const r of data?.rows ?? []) if (r.teamId !== null) m.set(r.teamId, r.teamName ?? '');
    return [...m].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'he', { numeric: true }));
  }, [data]);

  const inTeam = (data?.rows ?? []).filter((r) => !team || String(r.teamId ?? '') === team);
  const rows = useMemo(() => {
    const list = inTeam.filter((r) => matchesSearch(q, r.fullName, r.personalNumber));
    const byName = (a: Row, b: Row) => byTeamAndName({ team: a.teamName, last: a.fullName, first: '' }, { team: b.teamName, last: b.fullName, first: '' });
    if (!sort) return list.sort(byName);
    const get = sort.key === 'avg' ? average : ([...cols, ...mains].find((c) => c.key === sort.key)?.value ?? (() => null));
    // no grade: always last, whichever way
    return list.sort((a, b) => {
      const x = get(a);
      const y = get(b);
      if (x === null || y === null) return x === y ? byName(a, b) : x === null ? 1 : -1;
      return (x - y) * sort.dir || byName(a, b);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inTeam, q, sort, cols, mains]);

  const sortBy = (key: string) => setSort((s) => (s?.key !== key ? { key, dir: -1 } : s.dir === -1 ? { key, dir: 1 } : null));
  const ariaSort = (key: string) => (sort?.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined);
  const sortIcon = (key: string) => (sort?.key === key ? <Icon name="chevronDown" size={13} className={sort.dir === 1 ? 'is-up' : undefined} /> : null);

  // the grade sheet's own format, to fill in and upload back: team by team under its title, a cadet's number in
  // the team, the personal number and the names apart, then the columns as on the screen
  const exportSheet = () => {
    const out: (string | number)[][] = [];
    let teamOf: string | null | undefined;
    let n = 0;
    const byName = (a: Row, b: Row) => byTeamAndName({ team: a.teamName, last: a.lastName, first: a.firstName }, { team: b.teamName, last: b.lastName, first: b.firstName });
    for (const r of [...rows].sort(byName)) {
      if (r.teamName !== teamOf) {
        teamOf = r.teamName;
        n = 0;
        out.push([r.teamName ?? 'ללא צוות']);
      }
      out.push([++n, r.personalNumber, r.firstName, r.lastName, ...cols.map((c) => (c.text ? (c.text(r) ?? '') : (c.value(r) ?? '')))]);
    }
    void saveSheet('ציונים', [...GRADE_SHEET_IDENTITY, ...cols.map((c) => (detail && groups.length ? `${groups.find((g) => g.key === c.group)?.label} - ${c.label}` : c.label))], out);
  };

  return (
    <div className="page grades-page">
      <PageHead
        title="ציונים"
        sub="כל הציונים של הצוערים במקום אחד - כושר גופני, מבחנים וציונים נוספים. לחיצה על שם פותחת את תיק ההערכה."
        actions={
          <>
            {data?.canEnter && (
              <button className="btn btn-primary" onClick={() => set('sheet', '1')}>
                <Icon name="edit" /> הזנת ציונים
              </button>
            )}
            {can('imports') && (
              <button className="btn" onClick={() => set('import', '1')} title="גליון ציונים או מבחן כושר (אקסל / Google Sheets) - לתיקי ההערכה של כל הצוערים">
                <Icon name="upload" /> ייבוא ציונים
              </button>
            )}
            <button className="btn" disabled={!rows.length} onClick={exportSheet} title="ייצוא הטבלה המסוננת - נפתח ב-Google Sheets ובאקסל">
              <Icon name="download" /> Sheets / אקסל
            </button>
          </>
        }
      />
      {params.get('sheet') === '1' && <ExamSheet team={team} onClose={() => set('sheet', '')} />}
      {can('imports') && params.get('import') === '1' && <GradesImport onClose={() => set('import', '')} />}

      {data?.live && <GradeLiveBar live={data.live} checkedAt={checkedAt} reload={board.reload} />}

      <ErrorBox error={data ? null : board.error} />
      {!data ? (
        board.error ? null : <Loading rows={6} />
      ) : !data.rows.length ? (
        <Empty icon="chart" title="אין ציונים להצגה" text='כאן יופיעו הציונים של הצוערים שבאחריותך - אחרי שיוזנו בתיקי ההערכה, ב"הזנת ציונים" או בייבוא מגליון.' />
      ) : (
        <>
          {/* a tile a test: the average, how many are in, how the grades spread - a tap sorts by it */}
          {tiles.length > 0 && (
            <div className="grade-tiles" role="list" aria-label="סיכום לפי מבחן">
              {tiles.map((c) => {
                const vals = inTeam.map(c.value);
                const got = vals.filter((v): v is number => v !== null);
                const a = avg(got);
                const on = sort?.key === c.key;
                return (
                  <button key={c.key} type="button" role="listitem" className={`grade-tile${on ? ' is-on' : ''}`} onClick={() => sortBy(c.key)} aria-label={`${c.full ?? c.label}: ממוצע ${a === null ? 'אין' : fmt(Math.round(a * 10) / 10)}, ${got.length} מתוך ${vals.length} הוזנו. מיון לפי ${c.label}`}>
                    <span className="grade-tile-label">{c.full ?? c.label}</span>
                    <span className={`grade-tile-avg band-${bandOf(a) ?? 'none'}`}>{a === null ? '—' : fmt(Math.round(a * 10) / 10)}</span>
                    <span className="grade-tile-meta">
                      {got.length === vals.length ? 'כולם הוזנו' : `הוזנו ${got.length} מתוך ${vals.length}`}
                    </span>
                    <span className="grade-dist" aria-hidden="true">
                      {got.length ? (
                        BANDS.map((b) => {
                          const n = got.filter(b.test).length;
                          return n ? <i key={b.key} className={`band-${b.key}`} style={{ flexGrow: n }} title={`${b.label}: ${n}`} /> : null;
                        })
                      ) : (
                        <i className="band-none" style={{ flexGrow: 1 }} />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          <div className="grade-tools">
            {teams.length > 1 && (
              <div className="chips chips-scroll" role="group" aria-label="צוות">
                <button className={`chip${!team ? ' on' : ''}`} onClick={() => set('team', '')}>
                  כל הצוותים
                </button>
                {teams.map((t) => (
                  <button key={t.id} className={`chip${team === String(t.id) ? ' on' : ''}`} onClick={() => set('team', String(t.id))}>
                    {t.name}
                  </button>
                ))}
              </div>
            )}
            <div className="grade-tools-row">
              <input className="input grow" placeholder="חיפוש לפי שם או מספר אישי" value={q} onChange={(e) => setQ(e.target.value)} aria-label="חיפוש צוער" />
              <Seg
                value={detail ? 'detail' : 'main'}
                onChange={(v) => set('view', v === 'detail' ? 'detail' : '')}
                options={[
                  { value: 'main', label: 'ציון לכל מבחן' },
                  { value: 'detail', label: 'פירוט מלא' },
                ]}
              />
            </div>
            <div className="grade-legend tiny muted" aria-hidden="true">
              {BANDS.map((b) => (
                <span key={b.key}>
                  <i className={`band-${b.key}`} />
                  {b.label}
                </span>
              ))}
              <span className="grow" />
              <span>{rows.length === inTeam.length ? `${rows.length} צוערים` : `${rows.length} מתוך ${inTeam.length} צוערים`}</span>
            </div>
          </div>

          {!rows.length ? (
            <Empty icon="search" title="אין צוערים להצגה" text="נסו חיפוש אחר." />
          ) : (
            <div className="table-wrap grade-table-wrap">
              <table className="grade-table">
                <thead>
                  <tr className="grade-groups">
                    <th className="grade-name" rowSpan={2} aria-sort={sort ? undefined : 'ascending'}>
                      <button type="button" className="grade-sort" onClick={() => setSort(null)}>
                        צוער
                      </button>
                    </th>
                    {groups.map((g) => (
                      <th key={g.key} colSpan={g.span} scope="colgroup">
                        {g.label}
                      </th>
                    ))}
                    <th className="grade-avg-col" rowSpan={2} aria-sort={ariaSort('avg')}>
                      <button type="button" className="grade-sort" onClick={() => sortBy('avg')}>
                        ממוצע {sortIcon('avg')}
                      </button>
                    </th>
                  </tr>
                  <tr>
                    {cols.map((c, i) => (
                      <th key={c.key} aria-sort={ariaSort(c.key)} className={i > 0 && cols[i - 1].group !== c.group ? 'grade-first' : undefined}>
                        <button type="button" className="grade-sort" onClick={() => sortBy(c.key)}>
                          {c.label} {sortIcon(c.key)}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const a = average(r);
                    return (
                      <tr key={r.cadetId}>
                        <th scope="row" className="grade-name">
                          {r.canOpen ? (
                            <Link to={`/evaluations/${r.cadetId}`} className="grade-cadet">
                              {r.fullName}
                            </Link>
                          ) : (
                            <span className="grade-cadet">{r.fullName}</span>
                          )}
                          <span className="grade-team">
                            {r.teamName ?? 'ללא צוות'}
                            {r.personalNumber && <span className="mono"> · {r.personalNumber}</span>}
                          </span>
                        </th>
                        {cols.map((c, i) => {
                          const v = c.value(r);
                          const text = c.text ? c.text(r) : v === null ? null : fmt(v);
                          const mark = c.mark?.(r);
                          return (
                            <td key={c.key} className={`${i > 0 && cols[i - 1].group !== c.group ? 'grade-first' : ''}`} title={c.hint?.(r) ?? undefined}>
                              {c.check ? (
                                text === null ? (
                                  <span className="grade-none" aria-label="לא סומן">
                                    —
                                  </span>
                                ) : (
                                  <span className="grade-cell band-high grade-check" aria-label="סומן">
                                    <Icon name="check" size={14} />
                                  </span>
                                )
                              ) : text === null ? (
                                <span className="grade-none" aria-label="לא הוזן">
                                  —
                                </span>
                              ) : (
                                <span className={`grade-cell${c.score ? ` band-${bandOf(v)}` : ''}`}>
                                  {text}
                                  {mark && <sup className="grade-mark">{mark}</sup>}
                                </span>
                              )}
                            </td>
                          );
                        })}
                        <td className="grade-avg-col">{a === null ? <span className="grade-none">—</span> : <span className={`grade-cell is-avg band-${bandOf(a)}`}>{fmt(Math.round(a * 10) / 10)}</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row" className="grade-name">
                      ממוצע
                    </th>
                    {cols.map((c, i) => {
                      const a = c.score ? avg(rows.map(c.value)) : null;
                      return (
                        <td key={c.key} className={i > 0 && cols[i - 1].group !== c.group ? 'grade-first' : undefined}>
                          {c.check ? `${rows.filter((r) => c.value(r) !== null).length}/${rows.length}` : a === null ? '' : fmt(Math.round(a * 10) / 10)}
                        </td>
                      );
                    })}
                    <td className="grade-avg-col">{fmt((() => { const a = avg(rows.map(average)); return a === null ? null : Math.round(a * 10) / 10; })())}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
