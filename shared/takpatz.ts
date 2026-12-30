// The team commander's takpatz (תקפ"צ): each cadet's personal goals, notes and ideas, the experiences
// planned for them week by week (the main plan and a second plan beside it), the tracking of each
// experience from its handing down to its feedback, the team's planning by halves and the mapping into
// thirds after the ODT. The course's own spreadsheet is the model: its five sheets, their names and
// colors, are what the export writes (server/src/takpatzXlsx.ts).

/** the nine weeks of the plan, by the course's numbering, with their titles in the spreadsheet (the last is the
 * course's 8th and 9th: "שבוע 8-9 מסכמים") */
export const TAKPATZ_WEEKS: readonly { n: number; title: string; label?: string }[] = [
  { n: 0, title: 'סף' },
  { n: 1, title: 'לבנת היסוד' },
  { n: 2, title: 'המקצוע הצבאי' },
  { n: 3, title: 'שטח' },
  { n: 4, title: 'פרט' },
  { n: 5, title: 'מנהיגות' },
  { n: 6, title: 'זהות' },
  { n: 7, title: 'סד"ח' },
  { n: 8, title: 'מסכמים', label: '8-9' },
];

/** a week as the spreadsheet names it: "שבוע 3", "שבוע 8-9" */
export const weekName = (n: number): string => `שבוע ${TAKPATZ_WEEKS.find((w) => w.n === n)?.label ?? n}`;
export const FIRST_WEEK = TAKPATZ_WEEKS[0].n;
export const LAST_WEEK = TAKPATZ_WEEKS[TAKPATZ_WEEKS.length - 1].n;

/** the kinds of experience, in the spreadsheet's order */
export const TAKPATZ_CATEGORIES = ['broad_company', 'broad_team', 'command_team', 'instruct_team', 'instruct_company'] as const;
export type TakpatzCategory = (typeof TAKPATZ_CATEGORIES)[number];

export interface CategoryInfo {
  label: string;
  /** the spreadsheet's three shades of it: the block's title, an experience, the row under it */
  dark: string;
  mid: string;
  light: string;
}

export const CATEGORY_INFO: Record<TakpatzCategory, CategoryInfo> = {
  broad_company: { label: 'רוחב פלוגתי', dark: '#6AA84F', mid: '#B6D7A8', light: '#D9EAD3' },
  broad_team: { label: 'רוחב צוותי', dark: '#76A5AF', mid: '#A2C4C9', light: '#D0E0E3' },
  command_team: { label: 'פיקודי - צוות', dark: '#6D9EEB', mid: '#A4C2F4', light: '#C9DAF8' },
  instruct_team: { label: 'הדרכתי - צוות', dark: '#8E7CC3', mid: '#B4A7D6', light: '#D9D2E9' },
  instruct_company: { label: 'הדרכתי - פלוגתי', dark: '#B55B87', mid: '#D5A6BD', light: '#EAD1DC' },
};

/** a catalog entry is an experience of one of the kinds - or a role a broad company experience can take */
export const CATALOG_KINDS = [...TAKPATZ_CATEGORIES, 'role'] as const;
export type CatalogKind = (typeof CATALOG_KINDS)[number];
export const ROLE_KIND_LABEL = 'תפקידים';

export const TAKPATZ_HALVES = [1, 2] as const;
export type TakpatzHalf = (typeof TAKPATZ_HALVES)[number];
export const HALF_LABELS: Record<TakpatzHalf, string> = { 1: "חציון א'", 2: "חציון ב'" };
/** the weeks of each half: the first from לבנת היסוד to פרט, the second from מנהיגות to the end - the threshold
 * week (סף) is in neither */
export const HALF_WEEKS: Record<TakpatzHalf, [from: number, to: number]> = { 1: [1, 4], 2: [5, 8] };
export const halfOfWeek = (n: number): TakpatzHalf | null => (n >= HALF_WEEKS[2][0] ? 2 : n >= HALF_WEEKS[1][0] ? 1 : null);

/** the two plans: the main one, and a second one beside it (the spreadsheet's "Sheet8") */
export const TAKPATZ_BOARDS = ['main', 'alt'] as const;
export type TakpatzBoard = (typeof TAKPATZ_BOARDS)[number];
export const BOARD_LABELS: Record<TakpatzBoard, string> = { main: 'תכנון ראשי', alt: 'תכנון נוסף' };
/** the sheets' names in the spreadsheet, kept as they are */
export const BOARD_SHEET_NAMES: Record<TakpatzBoard, string> = { main: 'תקפצ א', alt: 'Sheet8' };

/** the tracking's stages, by the spreadsheet's names */
export const TRACK_STAGES = [
  { key: 'download', label: 'הורדת התנסות' },
  { key: 'at', label: 'א.ת' },
  { key: 'exec', label: 'ביצוע' },
  { key: 'write', label: 'כתיבת משוב' },
  { key: 'deliver', label: 'העברת משוב' },
] as const;
export type StageKey = (typeof TRACK_STAGES)[number]['key'];
export const STAGE_KEYS = TRACK_STAGES.map((s) => s.key) as StageKey[];

export const STAGE_STATUSES = ['done', 'set', 'unset'] as const;
export type StageStatus = (typeof STAGE_STATUSES)[number];
/** the spreadsheet's list: done, set (a time is fixed), not set */
export const STATUS_LABELS: Record<StageStatus, string> = { done: 'בוצע', set: 'נקבע', unset: 'לא נקבע' };

/** the three thirds the takpatz began with - their keys stay the keys of those options (THIRD_OPTIONS below) */
export const THIRDS = ['upper', 'middle', 'lower'] as const;
export const THIRD_LABELS: Record<(typeof THIRDS)[number], string> = { upper: 'עליון', middle: 'אמצע', lower: 'תחתון' };
/** a third is one of the course's options for the column (TakpatzOption): its key */
export type Third = string;

// ---------------- the columns with options of their own (the thirds) ----------------
// "שליש" and "שליש עדכני" are picked from a list the commander keeps - its words, its colors, its order - with no
// change of code. An option marked "unset" ("טרם נקבע") is a choice that is not yet a mapping.

export interface TakpatzOption {
  key: string;
  label: string;
  /** "#D9EAD3" - a light shade, as the spreadsheet's */
  color: string;
  unset: boolean;
}

export const DEFAULT_THIRD_OPTIONS: TakpatzOption[] = [
  { key: 'upper', label: 'עליון', color: '#D9EAD3', unset: false },
  { key: 'upper_middle', label: 'אמצעי עליון', color: '#D0E0E3', unset: false },
  { key: 'middle', label: 'אמצע', color: '#FFF2CC', unset: false },
  { key: 'lower_middle', label: 'אמצעי תחתון', color: '#FCE5CD', unset: false },
  { key: 'lower', label: 'תחתון', color: '#F4CCCC', unset: false },
  { key: 'pending', label: 'טרם נקבע', color: '#EFEFEF', unset: true },
];

/** the shades an option can take: the spreadsheet's light ones */
export const OPTION_COLORS = ['#D9EAD3', '#D0E0E3', '#C9DAF8', '#D9D2E9', '#EAD1DC', '#FFF2CC', '#FCE5CD', '#F4CCCC', '#EA9999', '#B6D7A8', '#A4C2F4', '#EFEFEF'] as const;

const flatWords = (s: string) => s.replace(/["'״׳]/g, '').replace(/\s+/g, ' ').trim();

/** the option a cell's words name - by its label; the middle's older word ("אמצעי") too */
export function optionByLabel(options: readonly TakpatzOption[], text: string): string | null {
  const t = flatWords(text);
  if (!t) return null;
  const hit = options.find((o) => flatWords(o.label) === t);
  if (hit) return hit.key;
  return t === 'אמצעי' && options.some((o) => o.key === 'middle') ? 'middle' : null;
}

/** a third is a mapping when it is an option that is not "not yet" */
export const isMapped = (options: readonly TakpatzOption[], key: string | null) => !!key && options.some((o) => o.key === key && !o.unset);

export interface TakpatzCatalogItem {
  id: number;
  half: TakpatzHalf;
  kind: CatalogKind;
  name: string;
  sort: number;
  /** the week of the plan the experience is in ("ממ"ש שטח" - week 4): a cadet placed in it is planned in that week */
  week: number | null;
  /** an experience of a few weeks ("מ"כ ניווטים"): its last week (null - the one week) */
  weekTo: number | null;
}

export interface TakpatzCadet {
  id: number;
  name: string;
  goals: [string, string, string];
  notes: string;
  ideas: string;
  /** the first mapping into thirds (the spreadsheet's "שליש") */
  firstThird: Third | null;
  /** the third now (the spreadsheet's "שליש עדכני") - after the ODT, with the rank */
  third: Third | null;
  rank: number | null;
  thirdUpdatedAt: string | null;
  thirdUpdatedByName: string | null;
  updatedAt: string | null;
  updatedByName: string | null;
}

export interface TakpatzPlacement {
  id: number;
  cadetId: number;
  board: TakpatzBoard;
  category: TakpatzCategory;
  catalogId: number | null;
  label: string;
  /** null for both: not in a week yet - kept beside the weeks, as long as `span` */
  weekFrom: number | null;
  weekTo: number | null;
  span: number;
  notes: string;
  /** an option among others, planned, or final */
  status: PlacementStatus;
  /** its place among the candidates of its experience */
  slotSort: number;
  updatedAt: string;
  updatedByName: string | null;
}

export interface TakpatzStage {
  status: StageStatus | null;
  date: string | null;
  note: string;
}
export type TakpatzStages = Record<StageKey, TakpatzStage>;

export interface TakpatzTrackRow {
  /** "p<placement>" for an experience of the main plan, "t<row>" for one tracked on its own */
  key: string;
  trackingId: number | null;
  placementId: number | null;
  /** an experience of the experiences screen this row is shown for (the company commander's page): its marks are
   * saved by it - to its placement's row in the takpatz, or one kept for it */
  experienceId?: number;
  cadetId: number;
  cadetName: string;
  label: string;
  category: TakpatzCategory | null;
  weekFrom: number | null;
  weekTo: number | null;
  stages: TakpatzStages;
  updatedAt: string | null;
}

/** a company role's row (ס' מ"פ, קב"ט) with its team, on the company commander's page */
export interface TakpatzCompanyRow extends TakpatzTrackRow {
  teamId: number;
  teamName: string;
}

export interface TakpatzMetrics {
  cadets: number;
  /** experiences in the main plan (in a week or beside the weeks) */
  planned: number;
  unscheduled: number;
  executed: number;
  feedbackToWrite: number;
  feedbackToDeliver: number;
  withGoals: number;
  mapped: number;
  withoutExperience: number;
}

export interface TakpatzHistoryItem {
  at: string;
  who: string | null;
  text: string;
}

export interface TakpatzWeek {
  n: number;
  title: string;
  /** "8-9" for the last, the course's 8th and 9th */
  label: string;
  /** the course week with this number, where there is one */
  startDate: string | null;
  endDate: string | null;
}

/** a team's takpatz kept in a spreadsheet in Google: read from it, not changed here (server/src/takpatzSync.ts) */
export interface TakpatzSource {
  link: string;
  /** when the file's takpatz was last applied */
  syncedAt: string | null;
  /** why the last read failed - the takpatz stays as it was */
  error: string;
  /** names in the file of no cadet of the team */
  missing: string[];
}

export interface TakpatzTeamView {
  team: { id: number; name: string; commanderId: number | null; commanderName: string | null };
  courseName: string;
  weeks: TakpatzWeek[];
  catalog: TakpatzCatalogItem[];
  cadets: TakpatzCadet[];
  placements: TakpatzPlacement[];
  tracking: TakpatzTrackRow[];
  metrics: TakpatzMetrics;
  history: TakpatzHistoryItem[];
  updatedAt: string | null;
  canManageCatalog: boolean;
  /** the options of "שליש" and "שליש עדכני", in their order */
  thirdOptions: TakpatzOption[];
  /** the team's notes on the experiences of the catalog, by its id */
  slotNotes: Record<number, string>;
  /** saving to Google Drive is set up on the server */
  driveAvailable: boolean;
  /** kept in a spreadsheet in Google, and read from it */
  source: TakpatzSource | null;
}

export interface TakpatzTeamSummary {
  id: number;
  name: string;
  commanderName: string | null;
  metrics: TakpatzMetrics;
  updatedAt: string | null;
}

export interface TakpatzOverview {
  /** the commander sees every team, a team commander their own, anyone else none */
  scope: 'all' | 'team' | 'none';
  teams: TakpatzTeamSummary[];
}

export const emptyStages = (): TakpatzStages => Object.fromEntries(STAGE_KEYS.map((k) => [k, { status: null, date: null, note: '' }])) as unknown as TakpatzStages;

/** the weeks a placement takes, or none beside the weeks */
export const placementWeeks = (p: Pick<TakpatzPlacement, 'weekFrom' | 'weekTo'>): number[] =>
  p.weekFrom === null || p.weekTo === null ? [] : Array.from({ length: p.weekTo - p.weekFrom + 1 }, (_, i) => p.weekFrom! + i);

export const weekRange = (from: number | null, to: number | null): string =>
  from === null || to === null ? 'מחוץ לשבועות' : from === to ? weekName(from) : `שבועות ${from}-${TAKPATZ_WEEKS.find((w) => w.n === to)?.label ?? to}`;

/** two experiences of a cadet in one plan that share a week: one cell of the sheet cannot hold both */
export function overlapping<T extends Pick<TakpatzPlacement, 'id' | 'cadetId' | 'board' | 'weekFrom' | 'weekTo'>>(list: T[], p: Pick<TakpatzPlacement, 'cadetId' | 'board' | 'weekFrom' | 'weekTo'> & { id?: number }): T | undefined {
  if (p.weekFrom === null || p.weekTo === null) return undefined;
  return list.find((o) => o.id !== p.id && o.cadetId === p.cadetId && o.board === p.board && o.weekFrom !== null && o.weekTo !== null && o.weekFrom <= p.weekTo! && p.weekFrom! <= o.weekTo);
}

/** the team's numbers, from the cadets, the main plan and the tracking (a third is a mapping unless "not yet") */
export function takpatzMetrics(
  cadets: Pick<TakpatzCadet, 'id' | 'goals' | 'third'>[],
  placements: Pick<TakpatzPlacement, 'cadetId' | 'board' | 'weekFrom'>[],
  tracking: Pick<TakpatzTrackRow, 'stages'>[],
  options: readonly TakpatzOption[] = DEFAULT_THIRD_OPTIONS,
): TakpatzMetrics {
  const main = placements.filter((p) => p.board === 'main');
  const withPlacement = new Set(main.map((p) => p.cadetId));
  const done = (r: Pick<TakpatzTrackRow, 'stages'>, k: StageKey) => r.stages[k].status === 'done';
  return {
    cadets: cadets.length,
    planned: main.length,
    unscheduled: main.filter((p) => p.weekFrom === null).length,
    executed: tracking.filter((r) => done(r, 'exec')).length,
    feedbackToWrite: tracking.filter((r) => done(r, 'exec') && !done(r, 'write')).length,
    feedbackToDeliver: tracking.filter((r) => done(r, 'write') && !done(r, 'deliver')).length,
    withGoals: cadets.filter((c) => c.goals.some((g) => g.trim())).length,
    mapped: cadets.filter((c) => isMapped(options, c.third)).length,
    withoutExperience: cadets.filter((c) => !withPlacement.has(c.id)).length,
  };
}

/** the file's name: "תקפ״צ - <team> - <course>.xlsx" */
export const takpatzFileName = (team: string, course: string) => `תקפ״צ - ${team} - ${course}`;

// ---------------- the planning board: experiences as slots, cadets placed in them ----------------
// Each experience of the catalog is a slot on the board ("תכנון התנסויות צוותיות"): cadets are placed in it as
// candidates - an option, a planned placement, the final one - in an order. A placement is one record: the same
// one the weekly plan shows in the experience's week, so a change in either is a change in both.

export const PLACEMENT_STATUSES = ['option', 'planned', 'final'] as const;
export type PlacementStatus = (typeof PLACEMENT_STATUSES)[number];
export const STATUS_NAMES: Record<PlacementStatus, string> = { option: 'אופציה', planned: 'שיבוץ מתוכנן', final: 'שיבוץ סופי' };

/** the category a slot's placements take: its own kind - a role is a broad company experience */
export const slotCategory = (kind: CatalogKind): TakpatzCategory => (kind === 'role' ? 'broad_company' : kind);

/** the weeks' words in an experience's name: "ממ"ש שטח" - week 4, "ממ"ש סיום" - the last */
const WEEK_WORDS: [RegExp, number][] = [
  [/סף/, 0],
  [/היסוד/, 1],
  [/המקצוע/, 2],
  [/שטח/, 3],
  [/פרט/, 4],
  [/מנהיגות/, 5],
  [/זהות/, 6],
  [/סדח/, 7],
  [/סיום|מסכמים/, 8],
];

/** the roles that last a whole half (ס' מ"פ, קל"ג, קה"ד, קחו"ם, the officers of a field) - every other
 * experience is a week's, or a few weeks' */
const HALF_ROLES: RegExp[] = [/^ס ?מפ(?: |$)/, /^קלג(?: |$)/, /^קהד(?: |$)/, /^קחום(?: |$)/, /^קבט(?: |$)/, /^קאח(?: |$)/, /^(?:ק|קצין) ?(?:שטח|ניווטים|ניווט|פרט|אקדמיה|סקמ)(?: |$)/, /^(?:ק |קצין )?תרגיל סוף(?: |$)/];
export function isHalfRole(name: string): boolean {
  const n = flatWords(name).replace(/\./g, ' ').replace(/\s+/g, ' ').trim();
  return HALF_ROLES.some((re) => re.test(n));
}

/** a slot of a whole half: a role that lasts one - and any role in the list of the half's broad ones ("רוחב חציון ב'"),
 * by whatever name it was added */
export const isHalfSlot = (slot: { kind?: CatalogKind; name: string; week: number | null }): boolean => isHalfRole(slot.name) || (slot.kind === 'role' && slot.week === null);

/** the weeks a cadet placed in a slot is planned in: a half role - its whole half; another - the week its name says */
export function slotWeeks(slot: { half: number; kind?: CatalogKind; name: string; week: number | null; weekTo?: number | null }): [number | null, number | null] {
  if (isHalfSlot(slot)) return HALF_WEEKS[slot.half === 2 ? 2 : 1];
  return [slot.week, slot.week === null ? null : Math.max(slot.week, slot.weekTo ?? slot.week)];
}

/** a half role moved to a week: all of that week's half (the threshold week - the first half) */
export function halfSpan(week: number): [number, number] {
  return HALF_WEEKS[halfOfWeek(week) ?? 1];
}

/** a week's own words, from its name on the weeks screen: "שבוע 3 - שטח" → "שטח" (none when it is only a number) */
export function weekTitleOf(name: string): string {
  return name.replace(/^\s*שבוע\s*\d+(?:\s*-\s*\d+)?\s*[-–:,·|]?\s*/, '').trim();
}

const titleWords = (title: string) =>
  flatWords(title)
    .split(' ')
    .filter((w) => w.length >= 3 && w !== 'שבוע');

/** the week a command experience's name says (the commanding of a week: "ממ"ש שטח", "מ"כ שטח") - none for others.
 * The weeks' titles are the course's own (the weeks screen) when given; the usual titles otherwise */
export function weekOfSlot(kind: CatalogKind, name: string, weeks: readonly { n: number; title: string }[] = TAKPATZ_WEEKS): number | null {
  if (kind !== 'command_team') return null;
  const words = flatWords(name).split(' ');
  const hit = weeks.find((w) => titleWords(w.title).some((t) => words.includes(t) || words.includes(t.replace(/^ה/, '')) || words.includes(`ה${t}`)));
  if (hit) return hit.n;
  const n = flatWords(name);
  return WEEK_WORDS.find(([re]) => re.test(n))?.[1] ?? null;
}

/** the placements that share a week with another of the same cadet in the same plan - worth a look, not an error */
export function weekClashes(list: readonly Pick<TakpatzPlacement, 'id' | 'cadetId' | 'board' | 'weekFrom' | 'weekTo'>[]): Set<number> {
  const out = new Set<number>();
  const dated = list.filter((p) => p.weekFrom !== null && p.weekTo !== null);
  dated.forEach((a, i) => {
    for (const b of dated.slice(i + 1))
      if (a.cadetId === b.cadetId && a.board === b.board && a.weekFrom! <= b.weekTo! && b.weekFrom! <= a.weekTo!) {
        out.add(a.id);
        out.add(b.id);
      }
  });
  return out;
}
