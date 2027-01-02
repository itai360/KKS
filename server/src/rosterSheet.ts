// The branch's שבצ״ק table in Google (טבלת השבצ״ק), kept up to date by itself: each cadet's "סטטוס" there follows the
// absences here. The commander links it once (the "שבצ״ק" window), and it is written with the Google account connected
// for the course's sheets (gradeSheet.ts).
//
// It is someone else's table, of other courses too. So: only the tabs of this course's cadets are touched, and there
// only the cadets' status - and that is what the app says. An absence here is written ("הצ״ח, עד 8.1"); a cadet who is
// not away gets "בבית" or "נוכח", as the others in the tab have. What a person wrote for them instead ("גימלים") may be an
// absence nobody added here: it is first kept for the commander, and written over only the next time round. The counts of
// the tab in the table's summary follow.
//
// The table is of the day its title names ("שבת 2.1"), and stays as it was once that day is over; one that names no day
// is of today. It is looked at once a minute while anyone has the app open, and right after an absence is added or
// taken away. Google is waited for beside the requests, and what came of it is kept with the next one (cloud.ts).

import { addDays, localDateKey } from '../../shared/dates';
import { dayInTitle, isHere, isOver, rosterText, sameText, weekendOf, type RosterDiffer, type RosterSheetStatus } from '../../shared/rosterSheet';
import { searchKey } from '../../shared/search';
import type { AbsenceKind } from '../../shared/absences';
import { badRequest, clock, nowIso, tz } from './core';
import { currentSlot, db, homeDb } from './db';
import { staysForWeekend } from './exitHours';
import { driveAvailable } from './googleDrive';
import { asSheetAccount, fileIdOf, GSHEET, quoted, sheetAccount, SheetError } from './gradeSheet';
import { changed } from './journal';
import { colName } from './xlsxPatch';

const TIMEOUT_MS = 20_000;
/** a failure now and then is not worth a word: said after a few in a row */
const FAILURES = 3;
const LIST = 80;

interface SheetRow {
  url: string;
  file_id: string;
  file_name: string;
  day: string;
  updated_at: string | null;
  error: string;
  info: string;
}
type Info = Pick<RosterSheetStatus, 'differs' | 'noRow' | 'unknown'>;
const NO_INFO: Info = { differs: [], noRow: [], unknown: [] };

const row = () => db().get<SheetRow>('SELECT * FROM roster_sheet WHERE id = 1');
function infoOf(r: SheetRow | undefined): Info {
  try {
    if (r?.info) return JSON.parse(r.info) as Info;
  } catch {
    /* not read yet */
  }
  return NO_INFO;
}
/** the current course's table only */
const here = () => !currentSlot() && db() === homeDb();
const todayHere = () => localDateKey(clock.now(), tz());

// ---------------- what should stand in it ----------------

interface PlanCadet {
  id: number;
  name: string;
  /** the status to write: null - not away */
  text: string | null;
  /** every status the app had for them there */
  own: string[];
}
interface Plan {
  fileId: string;
  today: string;
  /** the day the table was of when last read */
  day: string;
  cadets: PlanCadet[];
  /** what people wrote that is kept already, and may be written over */
  noted: RosterDiffer[];
}

/** each active cadet's status on the table's day - and what the app writes is kept as its own */
function planNow(): Plan | null {
  const r = row();
  if (!here() || !r?.file_id || !sheetAccount().connected) return null;
  const today = todayHere();
  const day = r.day || today;
  const absences = db().all<{ cadet_id: number; start_date: string; end_date: string; kind: AbsenceKind | null; note: string }>(
    'SELECT cadet_id, start_date, end_date, kind, note FROM cadet_absences WHERE start_date <= ? AND end_date >= ? ORDER BY start_date, id',
    day,
    day,
  );
  const own = new Map<number, string[]>();
  for (const t of db().all<{ cadet_id: number; text: string }>('SELECT cadet_id, text FROM roster_sheet_texts')) own.set(t.cadet_id, [...(own.get(t.cadet_id) ?? []), t.text]);
  const cadets = db()
    .all<{ id: number; name: string }>("SELECT id, trim(first_name || ' ' || last_name) AS name FROM cadets WHERE status = 'active' ORDER BY last_name, first_name")
    .map((c): PlanCadet => {
      const text = rosterText(
        absences.filter((a) => a.cadet_id === c.id).map((a) => ({ kind: a.kind, note: a.note, startDate: a.start_date, endDate: a.end_date })),
        day,
      );
      const had = own.get(c.id) ?? [];
      if (text && !had.includes(text)) db().run('INSERT INTO roster_sheet_texts(cadet_id, text) VALUES (?, ?)', c.id, text);
      return { ...c, text, own: had };
    });
  return { fileId: r.file_id, today, day: r.day, cadets, noted: infoOf(r).differs.filter((d) => d.on) };
}

// ---------------- the table ----------------

interface Outcome {
  fileId: string;
  name?: string;
  day?: string;
  written?: number;
  info?: Info;
  /** not all of it yet: to be looked at again at once */
  again?: boolean;
  error?: string;
}

type Cells = string[][];
const NAME = ['שם מלא', 'שם', 'שם הצוער', 'שם ומשפחה'];
const FIRST = ['שם פרטי'];
const LAST = ['שם משפחה'];
const STATUS = ['סטטוס', 'מצב', 'שבצ״ק', 'סטאטוס'];
const GROUP = ['קבוצה', 'צוות', 'שיוך'];
const COUNT = ['כמות', 'מספר', 'סהכ'];
const colOf = (cells: string[], names: string[]) => cells.findIndex((c) => names.some((n) => searchKey(c) === searchKey(n)));

interface TabRow {
  /** in the tab, from 1 */
  line: number;
  name: string;
  group: string;
  status: string;
  cadet: PlanCadet | null;
}
interface Tab {
  title: string;
  /** what stands above the headers */
  above: string;
  statusCol: number;
  rows: TabRow[];
}

/** a cadet by the name in the table: the same one, or the same with a middle name more or less - never a guess between two */
function finder(cadets: PlanCadet[]): (name: string) => PlanCadet | null {
  const words = (s: string) => searchKey(s.replace(/\([^)]*\)/g, ' ')).split(' ').filter(Boolean);
  const all = cadets.map((cadet) => ({ cadet, words: words(cadet.name) }));
  const within = (a: string[], b: string[]) => a.length > 1 && a.every((w) => b.includes(w));
  return (name) => {
    const w = words(name);
    const exact = all.filter((c) => c.words.length === w.length && within(w, c.words));
    const near = exact.length ? exact : all.filter((c) => within(w, c.words) || within(c.words, w));
    return near.length === 1 ? near[0].cadet : null;
  };
}

/** a tab with a list of people and their status - whoever's */
function tabOf(title: string, cells: Cells, find: (name: string) => PlanCadet | null): Tab | null {
  const at = cells.slice(0, 15).findIndex((r) => colOf(r, STATUS) >= 0 && (colOf(r, NAME) >= 0 || (colOf(r, FIRST) >= 0 && colOf(r, LAST) >= 0)));
  if (at < 0) return null;
  const head = cells[at];
  const [full, first, last, status, group] = [NAME, FIRST, LAST, STATUS, GROUP].map((n) => colOf(head, n));
  const rows = cells.slice(at + 1).flatMap((r, i): TabRow[] => {
    const get = (c: number) => (c >= 0 ? (r[c] ?? '').trim() : '');
    const name = (first >= 0 && last >= 0 ? `${get(first)} ${get(last)}` : get(full)).replace(/\s+/g, ' ').trim();
    return name ? [{ line: at + 2 + i, name, group: get(group), status: get(status), cadet: find(name) }] : [];
  });
  // a cadet in two rows: neither is surely theirs
  for (const r of rows) if (r.cadet && rows.some((x) => x !== r && x.cadet?.id === r.cadet!.id)) r.cadet = null;
  return { title, above: cells.slice(0, at).flat().join(' '), statusCol: status, rows };
}

/** the course's own tabs: most of the people in them are its cadets (one of the same name elsewhere is not) */
const isOurs = (t: Tab) => t.rows.filter((r) => r.cadet).length * 2 >= t.rows.length && t.rows.some((r) => r.cadet);

/** how those not away are told in the tab: as most of them are - in an empty one, by whether the company is at home */
async function hereWord(tab: Tab, day: string): Promise<string> {
  const count = (w: RegExp) => tab.rows.filter((r) => r.cadet && w.test(r.status)).length;
  const [home, present] = [count(/^בבית$/), count(/^נוכח(ת)?$/)];
  if (home || present) return home >= present ? 'בבית' : 'נוכח';
  const friday = weekendOf(day);
  return friday && !(await staysForWeekend(friday)) ? 'בבית' : 'נוכח';
}

const json = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

async function update(plan: Plan): Promise<Outcome> {
  const api = `https://sheets.googleapis.com/v4/spreadsheets/${plan.fileId}`;
  const m = (await (await asSheetAccount(`https://www.googleapis.com/drive/v3/files/${plan.fileId}?fields=id,name,mimeType,capabilities(canEdit)&supportsAllDrives=true`)).json()) as {
    name: string;
    mimeType: string;
    capabilities?: { canEdit?: boolean };
  };
  if (m.mimeType !== GSHEET) throw new SheetError('הקובץ בקישור אינו Google Sheets. קובץ אקסל פותחים ב-Google Sheets, שומרים כגיליון Google ומדביקים את הקישור החדש');
  if (m.capabilities?.canEdit === false) throw new SheetError(`לחשבון ${sheetAccount().email || 'המחובר'} אין הרשאת עריכה לטבלה`);

  const { sheets = [] } = (await (await asSheetAccount(`${api}?fields=sheets.properties(sheetId,title)`)).json()) as { sheets?: { properties: { sheetId: number; title: string } }[] };
  const q = new URLSearchParams({ valueRenderOption: 'FORMULA' });
  // a tab's name alone: all that is in it
  for (const s of sheets) q.append('ranges', quoted(s.properties.title));
  const { valueRanges = [] } = (await (await asSheetAccount(`${api}/values:batchGet?${q}`)).json()) as { valueRanges?: { values?: unknown[][] }[] };
  const cells = sheets.map((_, i): Cells => (valueRanges[i]?.values ?? []).map((r) => r.map((c) => String(c ?? ''))));

  const find = finder(plan.cadets);
  const ours = sheets.flatMap((s, i) => tabOf(s.properties.title, cells[i], find) ?? []).filter(isOurs);
  if (!ours.length) throw new SheetError('לא נמצאה בטבלה לשונית עם הצוערים של הקורס (צריך עמודה של שם מלא ועמודת "סטטוס")');

  // the day it is of: the later one, when a copy for the next weekend was renamed in one place only
  const day = [m.name, ...ours.map((t) => t.above)].map((t) => dayInTitle(t, plan.today)).sort().at(-1)!;
  const out: Outcome = { fileId: plan.fileId, name: m.name, day };
  if (day && day < plan.today) return { ...out, info: NO_INFO };
  // what should stand in it was made for another day: made again for this one
  if (day !== plan.day) return { ...out, again: true };

  const on = day || plan.today;
  const info: Info = { differs: [], noRow: [], unknown: [] };
  const data: { range: string; values: string[][] }[] = [];
  const found: RosterDiffer[] = [];
  for (const tab of ours) {
    const word = await hereWord(tab, on);
    for (const r of tab.rows) {
      if (!r.cadet) {
        if (searchKey(r.group) !== searchKey('סגל')) info.unknown.push(r.name);
        continue;
      }
      const { id, name, text, own } = r.cadet;
      const noted = () => plan.noted.some((d) => d.cadetId === id && sameText(d.text, r.status));
      const next = text ?? (isHere(r.status) ? r.status : word);
      if (text === null && next !== r.status && r.status && !isOver(r.status, on) && !own.some((t) => sameText(t, r.status)) && !noted()) {
        found.push({ cadetId: id, name, text: r.status, on });
      } else if (!sameText(next, r.status)) {
        data.push({ range: `${quoted(tab.title)}!${colName(tab.statusCol)}${r.line}`, values: [[next]] });
        r.status = next;
      }
    }
  }
  const there = new Set(ours.flatMap((t) => t.rows.flatMap((r) => r.cadet?.id ?? [])));
  info.noRow = plan.cadets.filter((c) => !there.has(c.id)).map((c) => c.name);
  // with what was found before - until the absence is added here, or the table is of the next weekend
  const open = new Set(plan.cadets.filter((c) => c.text === null && there.has(c.id)).map((c) => c.id));
  for (const d of [...found, ...plan.noted, ...(seen.fileId === plan.fileId ? seen.differs : [])])
    if (open.has(d.cadetId) && d.on > addDays(on, -7) && !info.differs.some((x) => x.cadetId === d.cadetId)) info.differs.push(d);
  // as they are: a detail that starts with "=" is no formula
  if (data.length) await asSheetAccount(`${api}/values:batchUpdate`, json({ valueInputOption: 'RAW', data }));

  const requests = sheets.flatMap((s, i) => summary(s.properties.sheetId, cells[i], ours));
  if (requests.length) await asSheetAccount(`${api}:batchUpdate`, json({ requests }));
  return { ...out, written: data.length, info, again: found.length > 0 };
}

/** the table's summary - a line for each status of each tab, and how many have it: our tabs' lines, as they are now */
function summary(sheetId: number, cells: Cells, ours: Tab[]): object[] {
  const at = cells.slice(0, 15).findIndex((r) => colOf(r, STATUS) > 0 && colOf(r, COUNT) >= 0 && colOf(r, NAME) < 0);
  if (at < 0) return [];
  const [status, count] = [colOf(cells[at], STATUS), colOf(cells[at], COUNT)];
  if (count !== status + 1) return [];
  const parts = ours.flatMap((tab) => {
    const lines = cells.flatMap((r, i) => (i > at && searchKey(r[0]) === searchKey(tab.title) ? [i] : []));
    const has = lines.map((i) => [(cells[i][status] ?? '').trim(), (cells[i][count] ?? '').trim()]);
    // its lines one after the other, and typed - not counted by formulas
    if (!lines.length || lines.at(-1)! - lines[0] !== lines.length - 1 || has.some(([, n]) => n.startsWith('='))) return [];
    const n = new Map<string, number>();
    for (const r of tab.rows) if (r.status) n.set(r.status, (n.get(r.status) ?? 0) + 1);
    const want = [...n].sort(([a], [b]) => a.localeCompare(b, 'he'));
    const told = (list: (string | number)[][]) => list.map((x) => `${x[0]}|${Number(x[1])}`).sort().join('\n');
    if (!want.length || told(want) === told(has)) return [];
    return [{ from: lines[0], had: lines.length, want, label: cells[lines[0]][0] }];
  });
  // from the last one up, so that a line more or less does not move the others
  return parts
    .sort((a, b) => b.from - a.from)
    .flatMap(({ from, had, want, label }) => {
      const range = (startIndex: number, endIndex: number) => ({ sheetId, dimension: 'ROWS', startIndex, endIndex });
      const write = (rows: object[], startColumnIndex: number, endColumnIndex: number) => ({
        updateCells: { range: { sheetId, startRowIndex: from, endRowIndex: from + want.length, startColumnIndex, endColumnIndex }, rows, fields: 'userEnteredValue' },
      });
      return [
        ...(want.length > had ? [{ insertDimension: { range: range(from + had, from + want.length), inheritFromBefore: true } }] : []),
        ...(want.length < had ? [{ deleteDimension: { range: range(from + want.length, from + had) } }] : []),
        write(want.map(() => ({ values: [{ userEnteredValue: { stringValue: label } }] })), 0, 1),
        write(want.map(([text, n]) => ({ values: [{ userEnteredValue: { stringValue: text } }, { userEnteredValue: { numberValue: n } }] })), status, count + 1),
      ];
    });
}

// ---------------- when ----------------

let running: Promise<void> | null = null;
let next: Plan | null = null;
let ready: Outcome | null = null;
let looked = 0;
let checkedAt: string | null = null;
let failures = 0;
/** what was written over, here too: a request that is repeated (cloud.ts) no longer finds it in the table */
let seen: { fileId: string; differs: RosterDiffer[] } = { fileId: '', differs: [] };
/** the serverless deployment (cloud.ts) keeps what came of it itself, where it can save it */
let held = false;
export const holdRosterSheet = (): void => void (held = true);

async function attempt(plan: Plan): Promise<Outcome> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new SheetError('Google לא ענה בזמן')), TIMEOUT_MS);
  });
  try {
    const x = await Promise.race([update(plan), late]);
    if (x.info) seen = { fileId: plan.fileId, differs: x.info.differs };
    return x;
  } catch (e) {
    if (!(e instanceof SheetError)) console.error('[roster sheet]', e);
    return { fileId: plan.fileId, error: e instanceof SheetError ? e.message : 'לא הצלחנו להגיע ל-Google' };
  } finally {
    clearTimeout(timer);
  }
}

function start(plan: Plan): void {
  looked = Date.now();
  running = attempt(plan)
    .then((x) => {
      ready = x;
      if (!held) keepRosterSheet();
    })
    .catch((e) => console.error('[roster sheet]', e))
    .finally(() => {
      running = null;
      // an absence changed meanwhile
      const again = next;
      next = null;
      if (again) start(again);
    });
}

/** Brings the table up to date, beside whatever is running, when it was not looked at in the last `every` ms. */
export function lookAtRosterSheet(every: number): void {
  const r = here() ? row() : undefined;
  if (!r?.file_id) return;
  // its day is over: looked at now and then, for a new name
  const wait = every && r.day && r.day < todayHere() ? every * 10 : every;
  if (wait && (running || Date.now() - looked < wait)) return;
  const plan = planNow();
  if (!plan) return;
  if (running) next = plan;
  else start(plan);
}

/** an update under way - the serverless platform keeps the instance up for it */
export const rosterSheetSettled = async (): Promise<void> => {
  while (running) await running;
};

/** what came of the last update, kept with the next request (cloud.ts saves it) */
export function keepRosterSheet(): void {
  const x = ready;
  ready = null;
  if (x && here()) keep(x);
}

function keep(x: Outcome): void {
  const r = row();
  if (!r || r.file_id !== x.fileId) return;
  if (x.error) {
    if (++failures >= FAILURES && r.error !== x.error) {
      db().run('UPDATE roster_sheet SET error = ? WHERE id = 1', x.error.slice(0, 500));
      changed('cadets');
    }
    return;
  }
  failures = 0;
  checkedAt = nowIso();
  const info = x.info
    ? JSON.stringify({ differs: x.info.differs.slice(0, LIST), noRow: x.info.noRow.slice(0, LIST), unknown: x.info.unknown.slice(0, LIST) })
    : r.info;
  const now = { file_name: (x.name ?? '').slice(0, 200), day: x.day ?? '', error: '', info, updated_at: x.written ? nowIso() : r.updated_at };
  // with the next request
  if (x.again) looked = 0;
  if ((Object.keys(now) as (keyof typeof now)[]).every((k) => now[k] === r[k])) return;
  db().run('UPDATE roster_sheet SET file_name = ?, day = ?, error = ?, info = ?, updated_at = ? WHERE id = 1', now.file_name, now.day, now.error, now.info, now.updated_at);
  changed('cadets');
}

/** the commander's "now": brought up to date before the answer, and what went wrong said at once */
export async function updateRosterSheetNow(): Promise<void> {
  await rosterSheetSettled();
  keepRosterSheet();
  // again: for the day it turned out to be of, and once what people wrote is kept
  for (let i = 0; i < 4; i++) {
    const plan = planNow();
    if (!plan) return;
    looked = Date.now();
    const x = await attempt(plan);
    if (x.error) failures = FAILURES;
    keep(x);
    if (!x.again) return;
  }
}

// ---------------- the commander's ----------------

/** the table's link ('': none, and it is left as it is) */
export function setRosterSheetLink(link: string): void {
  const t = link.trim();
  const id = t ? fileIdOf(t) : '';
  if (id === null) throw badRequest('זה לא נראה כמו קישור לטבלה ב-Google');
  db().run(
    `INSERT INTO roster_sheet(id, url, file_id) VALUES (1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET url = excluded.url, file_id = excluded.file_id, file_name = '', day = '', updated_at = NULL, error = '', info = ''`,
    t,
    id,
  );
  looked = 0;
  failures = 0;
  checkedAt = null;
  changed('cadets');
}

export function rosterSheetStatus(): RosterSheetStatus {
  const r = here() ? row() : undefined;
  return {
    url: r?.url ?? '',
    fileName: r?.file_name ?? '',
    day: r?.day ?? '',
    over: !!r?.day && r.day < todayHere(),
    ...sheetAccount(),
    available: driveAvailable(),
    updatedAt: r?.updated_at ?? null,
    checkedAt: r?.file_id ? checkedAt : null,
    error: r?.error ?? '',
    ...infoOf(r),
  };
}

/** the tests start from a clean slate */
export function resetRosterSheet(): void {
  running = next = ready = null;
  looked = failures = 0;
  checkedAt = null;
  seen = { fileId: '', differs: [] };
}
