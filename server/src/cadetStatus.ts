// Who is behind each number about the cadets (shared/cadetStatus.ts): absent, exempt, near the notes' limit, before a
// committee, in an experience... Each status is divided into its categories and read from what its own screen keeps, so
// the names in the window are the number on the line. Who sees what is as on those screens: absences, exemptions,
// experiences and the staff's tracking are the whole staff's; discipline, the standing and the committees are seen for
// the cadets whose files one may open.

import { z } from 'zod';
import { ABSENCE_KIND_LABELS, ABSENCE_KINDS, daysWord } from '../../shared/absences';
import { CADET_STATUS_KEYS, NO_TEAM_ID, type CadetStatusView, type CadetStatusGroup, type CadetStatusKey, type CadetStatusRow, type StatusLight } from '../../shared/cadetStatus';
import { committeeTo, DISCIPLINE_NOTE_LIMIT, STANDING_LABELS } from '../../shared/constants';
import { diffDays, isDateKey, localDateKey, shortDate, startOfWeek } from '../../shared/dates';
import { experienceName, type ExperienceKind, type ExperienceSpan } from '../../shared/experiences';
import { isCompanyRole } from '../../shared/observation';
import { byHe } from '../../shared/sort';
import { STAFF_CHECK_ITEMS, staffCheckItem } from '../../shared/staffChecks';
import type { UserRow } from './auth';
import { absencesBetween } from './cadetAbsences';
import { canManageCadet, disciplineOrder, disciplineWhat, listExemptions, RECORD_BASE, type RecordRow } from './cadets';
import { clock, tz } from './core';
import { db } from './db';
import { disciplineCategory } from './discipline';
import { staffChecksBoard } from './staffChecks';

/** the company commander's own talk with each cadet: theirs, not the team's */
export const COMPANY_TALK = 'company_talk';
/** an experience starting within these days is "in the coming week" */
const SOON_DAYS = 7;

const today = () => localDateKey(clock.now(), tz());

export const cadetStatusQuery = z.object({
  keys: z
    .string()
    .transform((s) => s.split(','))
    .pipe(z.array(z.enum(CADET_STATUS_KEYS)).min(1)),
  /** one team's cadets (NO_TEAM_ID: those of no team) */
  team: z.coerce.number().int().min(0).optional(),
  /** the days looked at, for what is by day: the absences (today when not given) and the discipline (this week) */
  from: z.string().refine(isDateKey).optional(),
  to: z.string().refine(isDateKey).optional(),
  /** one square of the staff's tracking */
  item: z
    .string()
    .refine((k) => !!staffCheckItem(k))
    .optional(),
});
type Query = z.output<typeof cadetStatusQuery>;

interface Who {
  id: number;
  name: string;
  team_id: number | null;
  team_name: string | null;
  team_commander_id: number | null;
  commander_name: string | null;
  active: number;
}

interface Ctx {
  actor: UserRow;
  q: Query;
  day: string;
  /** the cadets looked at, by team and name */
  cadets: Map<number, Who>;
  /** of them, those whose files the one looking may open */
  managed: Map<number, Who>;
}

/** "30.9", "30.9-2.10" */
const days = (from: string, to: string) => (from === to ? shortDate(from) : `${shortDate(from)}-${shortDate(to)}`);
const said = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(' · ');
const notesWord = (n: number) => (n === 1 ? 'הערת משמעת אחת' : `${n} הערות משמעת`);

const row = (c: Who, id: string, detail = '', more: Partial<CadetStatusRow> = {}): CadetStatusRow => ({ id, cadetId: c.id, name: c.name, teamName: c.team_name, detail, link: `/cadets/${c.id}`, ...more });

const OTHER = 'אחר';

/** the rows by what each is under, in the order the categories come - with no order, the fullest first and "אחר" last */
function grouped(rows: { under: string; row: CadetStatusRow }[], light: (label: string) => StatusLight, order?: string[]): CadetStatusGroup[] {
  const by = new Map<string, CadetStatusRow[]>();
  for (const r of rows) by.set(r.under, [...(by.get(r.under) ?? []), r.row]);
  const at = (label: string) => (order ? order.indexOf(label) : Number(label === OTHER));
  return [...by].map(([label, list]) => ({ label, light: light(label), rows: list })).sort((a, b) => at(a.label) - at(b.label) || (order ? 0 : b.rows.length - a.rows.length || byHe(a.label, b.label)));
}

/** the cadets' order on the rows: by team, then by name */
function inOrder<T>(list: T[], cadets: Map<number, Who>, id: (x: T) => number): T[] {
  const at = new Map([...cadets.keys()].map((k, i) => [k, i]));
  return list.filter((x) => at.has(id(x))).sort((a, b) => at.get(id(a))! - at.get(id(b))!);
}

// ---------------- each status ----------------

function away({ actor, q, day, cadets }: Ctx): CadetStatusView {
  const list = absencesBetween(actor, q.from ?? day, q.to ?? q.from ?? day).filter((a) => cadets.has(a.cadetId));
  const NO_KIND = 'ללא סוג';
  const label = (k: (typeof list)[number]['kind']) => (k ? ABSENCE_KIND_LABELS[k] : NO_KIND);
  const n = new Set(list.map((a) => a.cadetId)).size;
  return {
    key: 'away',
    light: n ? 'orange' : 'green',
    value: String(n),
    n,
    groups: grouped(
      list.map((a) => ({ under: label(a.kind), row: row(cadets.get(a.cadetId)!, `a${a.id}`, said(days(a.startDate, a.endDate), daysWord(a.days), a.note)) })),
      () => 'orange',
      [...ABSENCE_KINDS.map((k) => ABSENCE_KIND_LABELS[k]), NO_KIND],
    ),
  };
}

function exempt({ actor, cadets }: Ctx): CadetStatusView {
  const list = inOrder(listExemptions(actor), cadets, (x) => x.cadetId);
  const n = new Set(list.map((x) => x.cadetId)).size;
  return {
    key: 'exempt',
    light: n ? 'yellow' : 'gray',
    value: String(n),
    n,
    groups: grouped(
      list.map((x) => ({ under: x.subject, row: row(cadets.get(x.cadetId)!, `x${x.id}`, said(x.until ? `עד ${shortDate(x.until)}` : 'עד להודעה חדשה', x.details)) })),
      () => 'yellow',
    ),
  };
}

/** the cadets' discipline notes, and the committees still to decide */
const formalNotes = ({ managed }: Ctx) =>
  db()
    .all<RecordRow>(`${RECORD_BASE} WHERE r.kind = 'discipline' AND r.formal = 1 ORDER BY r.occurred_on, r.id`)
    .filter((r) => managed.has(r.cadet_id));
const openCommittees = ({ managed }: Ctx) =>
  db()
    .all<{ id: number; cadet_id: number; kind: string; reason: string; meeting_date: string | null }>(
      'SELECT id, cadet_id, kind, reason, meeting_date FROM committees WHERE decision IS NULL ORDER BY meeting_date IS NULL, meeting_date, id',
    )
    .filter((m) => managed.has(m.cadet_id));

function standing(ctx: Ctx): CadetStatusView {
  const files = inOrder(db().all<{ cadet_id: number; standing: 'watch' | 'risk' }>("SELECT cadet_id, standing FROM evaluation_files WHERE standing <> 'ok'"), ctx.managed, (f) => f.cadet_id);
  const notes = new Map<number, number>();
  for (const r of formalNotes(ctx)) notes.set(r.cadet_id, (notes.get(r.cadet_id) ?? 0) + 1);
  const committees = new Map(openCommittees(ctx).map((m) => [m.cadet_id, m.kind]));
  const of = (s: 'watch' | 'risk') => files.filter((f) => f.standing === s);
  const [risk, watch] = [of('risk').length, of('watch').length];
  return {
    key: 'standing',
    light: risk ? 'red' : watch ? 'yellow' : 'gray',
    value: `${risk} / ${watch}`,
    n: files.length,
    groups: (['risk', 'watch'] as const)
      .map((s): CadetStatusGroup => ({
        label: STANDING_LABELS[s],
        light: s === 'risk' ? 'red' : 'yellow',
        rows: of(s).map((f) => {
          const count = notes.get(f.cadet_id);
          const committee = committees.get(f.cadet_id);
          return row(ctx.managed.get(f.cadet_id)!, `s${f.cadet_id}`, said(count ? notesWord(count) : '', committee && `ממתין ${committeeTo(committee)}`), { link: `/evaluations/${f.cadet_id}` });
        }),
      }))
      .filter((g) => g.rows.length),
  };
}

function committees(ctx: Ctx): CadetStatusView {
  const list = openCommittees(ctx);
  return {
    key: 'committees',
    light: list.length ? 'red' : 'gray',
    value: String(list.length),
    n: list.length,
    groups: grouped(
      list.map((m) => ({
        under: m.kind,
        row: row(ctx.managed.get(m.cadet_id)!, `m${m.id}`, said(m.meeting_date ? `מתכנסת ב-${shortDate(m.meeting_date)}` : 'עוד לא נקבע מועד', m.reason.trim()), { link: `/evaluations/committee/${m.id}` }),
      })),
      () => 'red',
    ),
  };
}

/** the cadets with discipline notes, by how many each has */
function notes(ctx: Ctx, key: 'notes' | 'nearLimit'): CadetStatusView {
  const least = key === 'nearLimit' ? DISCIPLINE_NOTE_LIMIT - 1 : 1;
  const by = new Map<number, RecordRow[]>();
  for (const r of formalNotes(ctx)) by.set(r.cadet_id, [...(by.get(r.cadet_id) ?? []), r]);
  const waiting = new Set(openCommittees(ctx).map((m) => m.cadet_id));
  const list = inOrder([...by].filter(([, rs]) => rs.length >= least), ctx.managed, ([id]) => id);
  const counts = [...new Set(list.map(([, rs]) => rs.length))].sort((a, b) => b - a);
  const red = (n: number) => n >= DISCIPLINE_NOTE_LIMIT - 1;
  return {
    key,
    light: list.some(([, rs]) => red(rs.length)) ? 'red' : list.length ? 'orange' : 'gray',
    value: String(key === 'notes' ? list.reduce((n, [, rs]) => n + rs.length, 0) : list.length),
    n: list.length,
    groups: counts.map((n) => ({
      label: notesWord(n),
      light: red(n) ? 'red' : 'orange',
      rows: list.filter(([, rs]) => rs.length === n).map(([id, rs]) => row(ctx.managed.get(id)!, `n${id}`, rs.map(disciplineWhat).join(', '), waiting.has(id) ? { tag: 'בוועדה' } : {})),
    })),
  };
}

/** the notes whose talk is not marked: by team, as the team's commander is the one to hold it */
function noteTalks(ctx: Ctx): CadetStatusView {
  const list = inOrder(
    formalNotes(ctx).filter((r) => !r.note_talk_at),
    ctx.managed,
    (r) => r.cadet_id,
  );
  const NO_TEAM = 'ללא צוות';
  const commanders = new Map([...ctx.managed.values()].map((c) => [c.team_name ?? NO_TEAM, c.commander_name]));
  return {
    key: 'noteTalks',
    light: list.length ? 'orange' : 'gray',
    value: String(list.length),
    n: list.length,
    groups: grouped(
      list.map((r) => {
        const c = ctx.managed.get(r.cadet_id)!;
        // the square to mark is beside the note, in the evaluation file
        return { under: c.team_name ?? NO_TEAM, row: row(c, `r${r.id}`, said(disciplineWhat(r), shortDate(r.occurred_on)), { teamName: null, link: `/evaluations/${c.id}` }) };
      }),
      () => 'orange',
      [...commanders.keys()],
    ).map((g) => ({ ...g, sub: commanders.get(g.label) ?? undefined })),
  };
}

/** the discipline written on the days asked for, by its subject */
function discipline({ q, day, managed }: Ctx): CadetStatusView {
  const all = db()
    .all<RecordRow>(`${RECORD_BASE} WHERE r.kind = 'discipline' ORDER BY r.occurred_on DESC, r.id DESC`)
    .filter((r) => managed.has(r.cadet_id));
  const order = disciplineOrder(all);
  const [from, to] = [q.from ?? startOfWeek(day), q.to ?? day];
  const list = all.filter((r) => r.occurred_on >= from && r.occurred_on <= to);
  const formal = list.filter((r) => r.formal).length;
  return {
    key: 'discipline',
    light: formal ? 'orange' : list.length ? 'yellow' : 'gray',
    value: String(list.length),
    n: list.length,
    groups: grouped(
      list.map((r) => {
        const time = order.get(r.id)?.occurrence ?? 0;
        return { under: disciplineCategory(r.offense), row: row(managed.get(r.cadet_id)!, `r${r.id}`, said(disciplineWhat(r) + (time > 1 ? ` (פעם ${time})` : ''), shortDate(r.occurred_on)), r.formal ? { tag: 'הערת משמעת' } : {}) };
      }),
      () => (formal ? 'orange' : 'yellow'),
    ),
  };
}

export interface OpenExperience {
  id: number;
  cadetId: number;
  name: string;
  start: string;
  end: string;
  mentorId: number | null;
  mentorName: string | null;
  /** ס' מ"פ and קב"ט: followed on the company commander's page, the rest on the experiences' - as those screens count them */
  company: boolean;
  phase: 'awaiting' | 'active' | 'soon' | 'later';
}

/** the experiences of the active cadets that are not closed by a feedback yet, and where each stands */
export function openExperiences(day: string): OpenExperience[] {
  return db()
    .all<{ id: number; cadet_id: number; kind: ExperienceKind; role: string; span: ExperienceSpan | null; start_date: string; end_date: string; mentor_id: number | null; mentor_name: string | null }>(
      `SELECT x.id, x.cadet_id, x.kind, x.role, x.span, x.start_date, x.end_date, x.mentor_id, u.display_name AS mentor_name
       FROM experiences x JOIN cadets c ON c.id = x.cadet_id LEFT JOIN users u ON u.id = x.mentor_id
       WHERE c.status = 'active' AND x.status = 'planned' ORDER BY x.start_date, x.id`,
    )
    .map((x) => ({
      id: x.id,
      cadetId: x.cadet_id,
      name: experienceName(x.kind, x.role, x.span),
      start: x.start_date,
      end: x.end_date,
      mentorId: x.mentor_id,
      mentorName: x.mentor_name,
      company: isCompanyRole(x.role),
      phase: day > x.end_date ? 'awaiting' : day >= x.start_date ? 'active' : diffDays(x.start_date, day) <= SOON_DAYS ? 'soon' : 'later',
    }));
}

function experiences({ actor, day, cadets, managed }: Ctx, key: 'experiences' | 'company'): CadetStatusView {
  const list = openExperiences(day).filter((x) => x.company === (key === 'company') && x.phase !== 'later' && cadets.has(x.cadetId));
  const of = (phase: OpenExperience['phase']) => list.filter((x) => x.phase === phase);
  const awaiting = of('awaiting').length;
  const groups: { phase: OpenExperience['phase']; label: string; light: StatusLight }[] = [
    { phase: 'awaiting', label: 'מחכות למשוב', light: 'orange' },
    { phase: 'active', label: 'פעילות עכשיו', light: 'blue' },
    { phase: 'soon', label: 'מתחילות בשבוע הקרוב', light: 'gray' },
  ];
  return {
    key,
    light: awaiting ? 'orange' : of('active').length ? 'blue' : 'gray',
    value: String(awaiting),
    n: awaiting + of('active').length,
    groups: groups
      .map(({ phase, label, light }) => ({
        label,
        light,
        rows: of(phase).map((x) =>
          row(cadets.get(x.cadetId)!, `e${x.id}`, said(x.name, days(x.start, x.end), x.mentorName ? `חונך: ${x.mentorName}` : 'בלי חונך'), {
            // whoever may give the feedback is taken to its form
            ...(phase === 'awaiting' && (managed.has(x.cadetId) || x.mentorId === actor.id) ? { link: `/experiences?feedback=${x.id}` } : {}),
          }),
        ),
      }))
      .filter((g) => g.rows.length),
  };
}

/** the staff's tracking: one square - who is without it and who has it; or a team's whole table, a square at a time */
function checks({ actor, q, cadets }: Ctx, key: 'talks' | 'checks'): CadetStatusView {
  const marks = new Map(staffChecksBoard(actor).teams.flatMap((t) => t.cadets.map((c) => [c.id, c.marks] as const)));
  const all = [...cadets.values()].filter((c) => marks.has(c.id));
  const has = (c: Who, item: string) => marks.get(c.id)![item];
  const item = key === 'talks' ? COMPANY_TALK : q.item;
  if (item) {
    const done = all.filter((c) => has(c, item));
    const left = all.filter((c) => !has(c, item));
    const talk = key === 'talks';
    const groups: CadetStatusGroup[] = [
      { label: talk ? 'טרם התקיימה' : 'טרם', light: 'orange', rows: left.map((c) => row(c, `c${c.id}`)) },
      {
        label: talk ? 'התקיימה' : 'בוצע',
        light: 'green',
        folded: left.length > 0,
        rows: done.map((c) => {
          const m = has(c, item)!;
          return row(c, `c${c.id}`, said(shortDate(localDateKey(new Date(m.at), tz())), m.byName, m.grade !== null && `ציון ${m.grade}`), { link: `/evaluations/${c.id}` });
        }),
      },
    ];
    return { key, light: left.length ? 'blue' : 'green', value: `${done.length}/${all.length}`, n: all.length, groups: groups.filter((g) => g.rows.length) };
  }
  const items = STAFF_CHECK_ITEMS.filter((i) => i.key !== COMPANY_TALK);
  const marked = items.reduce((n, i) => n + all.filter((c) => has(c, i.key)).length, 0);
  return {
    key,
    light: marked === items.length * all.length ? 'green' : 'blue',
    value: `${marked}/${items.length * all.length}`,
    n: all.length,
    groups: all.length
      ? items.map((i) => {
          const left = all.filter((c) => !has(c, i.key));
          return { label: i.label, light: left.length ? 'orange' : 'green', count: `${all.length - left.length}/${all.length}`, folded: true, rows: left.map((c) => row(c, `${i.key}${c.id}`)) };
        })
      : [],
  };
}

/** seen only for the cadets whose files one may open: nothing of it to whoever opens none */
const OF_FILES: CadetStatusKey[] = ['standing', 'committees', 'nearLimit', 'notes', 'noteTalks', 'discipline'];

const READ: Record<CadetStatusKey, (ctx: Ctx) => CadetStatusView> = {
  away,
  exempt,
  standing,
  committees,
  nearLimit: (ctx) => notes(ctx, 'nearLimit'),
  notes: (ctx) => notes(ctx, 'notes'),
  noteTalks,
  discipline,
  experiences: (ctx) => experiences(ctx, 'experiences'),
  company: (ctx) => experiences(ctx, 'company'),
  talks: (ctx) => checks(ctx, 'talks'),
  checks: (ctx) => checks(ctx, 'checks'),
};

export function cadetStatuses(actor: UserRow, q: Query): CadetStatusView[] {
  const everyone = db()
    .all<Who>(
      `SELECT c.id, trim(c.first_name || ' ' || c.last_name) AS name, c.team_id, t.name AS team_name, t.commander_id AS team_commander_id, u.display_name AS commander_name, c.status = 'active' AS active
       FROM cadets c LEFT JOIN teams t ON t.id = c.team_id LEFT JOIN users u ON u.id = t.commander_id
       ORDER BY t.id IS NULL, t.sort, t.name, c.last_name, c.first_name`,
    )
    .filter((c) => q.team === undefined || (c.team_id ?? NO_TEAM_ID) === q.team);
  const mapOf = (list: Who[]) => new Map(list.map((c) => [c.id, c]));
  const active = everyone.filter((c) => c.active);
  const ctx: Ctx = { actor, q, day: today(), cadets: mapOf(active), managed: mapOf(active.filter((c) => canManageCadet(actor, c))) };
  // days of the past keep whoever was absent on them, also if they left the course since
  const past: Ctx = { ...ctx, cadets: mapOf(everyone) };
  return [...new Set(q.keys)].filter((k) => !OF_FILES.includes(k) || ctx.managed.size > 0).map((k) => READ[k](k === 'away' && q.from ? past : ctx));
}
