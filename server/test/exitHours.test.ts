// Hours at the exit (server/src/exitHours.ts): on a Friday the company goes out, each team commander hears at 07:00
// which of their cadets leave later and by how much; a weekend the company stays in, nothing. Made-up names.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setCalendarFetcher } from '../src/calendar';
import { clock } from '../src/core';
import { db } from '../src/db';
import { exitHours, fridayExitHours, resetExitHours } from '../src/exitHours';
import { at, notificationsOf, setup, type Ctx } from './helpers';

let c: Ctx;
beforeEach(async () => {
  c = await setup();
  resetExitHours();
});
afterEach(() => setCalendarFetcher(async () => ''));

/** the course's general planning calendar, connected to the schedule, with these all-day events */
function planning(events: [string, string][]): void {
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'X-WR-CALNAME:תכנון קק"ס כללי',
    ...events.flatMap(([day, title], i) => ['BEGIN:VEVENT', `DTSTART;VALUE=DATE:${day.replace(/-/g, '')}`, `DTSTAMP:20260901T000000Z`, `UID:plan-${i}@google.com`, `SUMMARY:${title}`, 'END:VEVENT']),
    'END:VCALENDAR'].join('\r\n');
  setCalendarFetcher(async () => ics);
  db().run("INSERT INTO calendar_sources(name, url, created_at) VALUES ('תכנון קק\"ס כללי', 'https://calendar.google.com/calendar/ical/plan%40group.calendar.google.com/private-x/basic.ics', '2026-10-01')");
}
const friday = async (day: string, time = '07:30') => {
  clock.set(new Date(at(day, time)));
  resetExitHours();
  return fridayExitHours(clock.now());
};

const exits = (uid: number) => notificationsOf(uid).filter((n) => n.title.startsWith('שעות ביציאה'));

async function teams(): Promise<{ a: number; b: number; x: number }> {
  const t1 = (await c.cmd.post('/api/teams', { name: 'צוות 1', commanderId: c.ids.s1 })).body[0].id;
  const all = (await c.cmd.post('/api/teams', { name: 'צוות 2', commanderId: c.ids.s2 })).body;
  const t2 = all.find((t: { name: string }) => t.name === 'צוות 2').id;
  const add = async (firstName: string, lastName: string, teamId: number) => (await c.cmd.post('/api/cadets', { firstName, lastName, teamId })).body.cadet.id as number;
  return { a: await add('עומר', 'שלו', t1), b: await add('נגה', 'אלון', t1), x: await add('רון', 'דגן', t2) };
}

const punish = (cadet: number, step: string, occurredOn: string) =>
  c.cmd.post(`/api/cadets/${cadet}/records`, { kind: 'discipline', offense: '', title: 'איחור למסדר', body: `לפי מדרג האכיפה (פעם שלישית): ${step}`, occurredOn });

describe('hours at the exit', () => {
  it('reads the hours a punishment says', () => {
    expect(exitHours('שעה ביציאה')).toBe(1);
    expect(exitHours('שיחה · 3 שעות ביציאה')).toBe(3);
    expect(exitHours('שעתיים ליציאה')).toBe(2);
    expect(exitHours('עיכוב יציאה של 4 שעות')).toBe(4);
    expect(exitHours('הערה במקום')).toBe(0);
  });

  it('Friday at 07:00, the company going out: each team commander gets their cadets and how many hours', async () => {
    const { a, b, x } = await teams();
    await punish(a, 'שעה ביציאה', '2026-10-05');
    await punish(a, 'שעתיים ביציאה', '2026-10-07');
    await punish(b, 'הערה במקום', '2026-10-06');
    await punish(x, '3 שעות ביציאה', '2026-10-08');
    // last week's: served on last weekend out
    await punish(b, 'שעה ביציאה', '2026-10-01');
    expect(await friday('2026-10-09', '06:30')).toBe(0);
    expect(await friday('2026-10-09', '07:05')).toBe(2);
    expect(exits(c.ids.s1).map((n) => n.title)).toEqual(['שעות ביציאה היום: עומר שלו - 3 שעות']);
    expect(exits(c.ids.s2).map((n) => n.title)).toEqual(['שעות ביציאה היום: רון דגן - 3 שעות']);
    // once
    expect(await friday('2026-10-09', '08:00')).toBe(0);
  });

  it('a weekend the company stays in: nothing - its hours wait for the next weekend out', async () => {
    const { a } = await teams();
    await c.cmd.post('/api/weeks', { name: 'שבוע 1', startDate: '2026-10-04', endDate: '2026-10-10', weekendIn: true });
    await punish(a, 'שעה ביציאה', '2026-10-05');
    expect(await friday('2026-10-09')).toBe(0);
    await punish(a, 'שעתיים ביציאה', '2026-10-13');
    expect(await friday('2026-10-16')).toBe(1);
    expect(exits(c.ids.s1).map((n) => n.title)).toEqual(['שעות ביציאה היום: עומר שלו - 3 שעות']);
    // the calendar says so too
    db().run("INSERT INTO events(owner_id, date, start_time, title, created_at, updated_at) VALUES (?, '2026-10-24', '08:00', 'סגירת שבת פלוגתית', '2026-10-01', '2026-10-01')", c.ids.cmd);
    await punish(a, 'שעה ביציאה', '2026-10-20');
    expect(await friday('2026-10-23')).toBe(0);
  });

  it('the planning calendar "תכנון קק"ס כללי" says when the company closes the weekend - otherwise it goes out', async () => {
    const { a } = await teams();
    planning([['2026-10-10', 'סגירת שבת'], ['2026-10-16', 'יציאה הביתה']]);
    await punish(a, 'שעה ביציאה', '2026-10-05');
    expect(await friday('2026-10-09')).toBe(0);
    expect(exits(c.ids.s1)).toEqual([]);
    expect(await friday('2026-10-16')).toBe(1);
    expect(exits(c.ids.s1).map((n) => n.title)).toEqual(['שעות ביציאה היום: עומר שלו - שעה']);
  });

  it('"סוגרים שבת" in the planning calendar - also an event with hours that starts on Thursday', async () => {
    const { a } = await teams();
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'X-WR-CALNAME:תכנון קקס כללי', 'BEGIN:VEVENT', 'DTSTART;TZID=Asia/Jerusalem:20261008T180000', 'DTEND;TZID=Asia/Jerusalem:20261010T200000', 'DTSTAMP:20260901T000000Z', 'UID:closed@google.com', 'SUMMARY:סוגרים שבת - פלוגה ב', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    setCalendarFetcher(async () => ics);
    db().run("INSERT INTO calendar_sources(name, url, created_at) VALUES ('', 'https://calendar.google.com/calendar/ical/plan2%40group.calendar.google.com/private-y/basic.ics', '2026-10-01')");
    await punish(a, 'שעה ביציאה', '2026-10-05');
    expect(await friday('2026-10-09')).toBe(0);
    expect(await friday('2026-10-16')).toBe(1);
  });
});
