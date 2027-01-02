// Hours at the exit (שעות ביציאה): on a Friday the company goes out for the weekend, each team commander hears at
// 07:00 which of their cadets leave later, and by how many hours - the punishments of the discipline given since
// the last weekend out (the weekly's punishments, server/src/cadets.ts). A weekend the company stays in (the week's
// "סגירת שבת", or the course's general planning calendar - "תכנון קק"ס כללי" - says so on that Friday or Saturday)
// sends nothing: the hours wait for the next one out.

import { addDays, localDateKey, localTime } from '../../shared/dates';
import { getUserRow } from './auth';
import { weekPunishments } from './cadets';
import { tz } from './core';
import { namedCalendarEvents } from './calendar';
import { db } from './db';
import { firstTime, notify } from './journal';

/** the calendar says the company stays for the weekend */
export const STAYS_WORDS = /סגירת\s*שבת|שבת\s+(?:סגורה|בבסיס|פלוגתית|מבצעית)|סוגר(?:ת|ים|ות)\s+שבת|נשאר\S*\s+(?:ל|ב)?שבת|^\s*סגירה\s*$/;
/** the course's general planning calendar, by its name */
export const PLANNING_CALENDAR = /תכנון\s*קקס\s*כללי/;

const NUM: Record<string, number> = { שעה: 1, שעתיים: 2, 'חצי שעה': 0.5, 'שעה וחצי': 1.5 };

/** the hours at the exit a punishment says: "שעה ביציאה", "3 שעות ביציאה", "עיכוב יציאה של שעתיים" (0: none) */
export function exitHours(text: string): number {
  let sum = 0;
  const t = text.replace(/\s+/g, ' ');
  // "<n> שעות ביציאה" / "שעתיים ליציאה" / "שעה וחצי עיכוב ביציאה"
  for (const m of t.matchAll(/(\d+(?:\.\d+)?\s*שעות?|חצי שעה|שעה וחצי|שעתיים|שעה)\s*(?:של\s+)?(?:עיכוב\s+)?(?:ב|ל|מה|בזמן ה)יציאה/g)) sum += amount(m[1]);
  // "עיכוב (ב)יציאה (של) <n> שעות"
  for (const m of t.matchAll(/עיכוב\s+(?:ב|ה)?יציאה\s*(?:של|ב-?|-)?\s*(\d+(?:\.\d+)?\s*שעות?|חצי שעה|שעה וחצי|שעתיים|שעה)/g)) sum += amount(m[1]);
  return sum;
}

function amount(s: string): number {
  const n = s.match(/\d+(?:\.\d+)?/);
  return n ? Number(n[0]) : (NUM[s.trim()] ?? 0);
}

/** the company stays in on the weekend starting this Friday: the week says so, or the app's own calendar */
export function staysIn(friday: string): boolean {
  const week = db().get<{ weekend_in: number }>(
    'SELECT weekend_in FROM weeks WHERE start_date <= ? AND end_date >= ? ORDER BY start_date DESC LIMIT 1',
    friday,
    friday,
  );
  if (week?.weekend_in) return true;
  return db()
    .all<{ title: string }>('SELECT title FROM events WHERE date IN (?, ?) AND cancelled = 0 AND deleted_at IS NULL', friday, addDays(friday, 1))
    .some((e) => STAYS_WORDS.test(e.title));
}

/** the same, by the planning calendar too (as it was last read) */
export async function staysForWeekend(friday: string): Promise<boolean> {
  if (staysIn(friday)) return true;
  const plan = await namedCalendarEvents(PLANNING_CALENDAR, addDays(friday, -1), addDays(friday, 1));
  return plan.events.some((e) => STAYS_WORDS.test(e.title));
}

const hoursWord = (h: number) => (h === 1 ? 'שעה' : h === 2 ? 'שעתיים' : h === 0.5 ? 'חצי שעה' : `${h} שעות`);

const sentOn = new Set<string>();
/** tests: a new day in memory */
export const resetExitHours = () => sentOn.clear();

/** Friday from 07:00, the company going out: each team commander, the hours of their cadets. The planning
 * calendar is read for it: one not read yet is tried again on the next run (till 14:00), never guessed */
export async function fridayExitHours(now: Date): Promise<number> {
  const zone = tz();
  const today = localDateKey(now, zone);
  const time = localTime(now, zone);
  if (new Date(`${today}T12:00:00Z`).getUTCDay() !== 5 || time < '07:00' || time >= '14:00' || sentOn.has(today)) return 0;
  if (db().get('SELECT 1 FROM automation_marks WHERE key = ?', `exit-hours:${today}`)) {
    sentOn.add(today);
    return 0;
  }
  // this weekend, and the eight before it (a weekend closed keeps its hours for the next one out)
  const plan = await namedCalendarEvents(PLANNING_CALENDAR, addDays(today, -57), addDays(today, 1));
  if (plan.error) return 0;
  const closedDays = new Set(plan.events.filter((e) => STAYS_WORDS.test(e.title)).map((e) => e.date));
  // its Thursday too: an event "סוגרים שבת" with hours, from Thursday, is kept on the day it starts
  const closed = (fri: string) => closedDays.has(addDays(fri, -1)) || closedDays.has(fri) || closedDays.has(addDays(fri, 1)) || staysIn(fri);
  sentOn.add(today);
  if (closed(today)) {
    firstTime(`exit-hours:${today}`);
    return 0;
  }
  return sendExitHours(today, closed);
}

function sendExitHours(today: string, closed: (friday: string) => boolean): number {
  if (!firstTime(`exit-hours:${today}`)) return 0;
  // since the last weekend out: a weekend in between kept its hours for this one
  let since = addDays(today, -6);
  for (let i = 0; i < 8 && closed(addDays(since, -1)); i++) since = addDays(since, -7);
  const cmd = db().get<{ id: number }>("SELECT id FROM users WHERE role = 'commander' AND active = 1 ORDER BY id LIMIT 1");
  const actor = cmd ? getUserRow(cmd.id) : undefined;
  if (!actor) return 0;
  const byCadet = new Map<number, { name: string; hours: number }>();
  for (const r of weekPunishments(actor, since, today).rows) {
    if (r.none) continue;
    const h = exitHours(r.punishment);
    if (!h) continue;
    const cur = byCadet.get(r.cadetId) ?? { name: r.cadetName, hours: 0 };
    cur.hours += h;
    byCadet.set(r.cadetId, cur);
  }
  if (!byCadet.size) return 0;
  const ids = [...byCadet.keys()];
  const teams = db().all<{ id: number; commander_id: number | null }>(
    `SELECT c.id, t.commander_id FROM cadets c LEFT JOIN teams t ON t.id = c.team_id WHERE c.id IN (${ids.map(() => '?').join(', ')}) AND c.status = 'active'`,
    ...ids,
  );
  const byCommander = new Map<number, { name: string; hours: number }[]>();
  for (const c of teams) {
    if (!c.commander_id) continue;
    byCommander.set(c.commander_id, [...(byCommander.get(c.commander_id) ?? []), byCadet.get(c.id)!]);
  }
  let sent = 0;
  for (const [to, list] of byCommander) {
    list.sort((a, b) => a.name.localeCompare(b.name, 'he'));
    notify([to], {
      type: 'cadet_record',
      category: 'action',
      title: list.length === 1 ? `שעות ביציאה היום: ${list[0].name} - ${hoursWord(list[0].hours)}` : `שעות ביציאה היום: ${list.length} צוערים בצוות שלך`,
      body: list.map((c) => `${c.name} - ${hoursWord(c.hours)}`).join('\n'),
      link: '/procedures',
    });
    sent++;
  }
  return sent;
}
