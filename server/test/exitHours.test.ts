// Hours at the exit (server/src/exitHours.ts): on a Friday the company goes out, each team commander hears at 07:00
// which of their cadets leave later and by how much; a weekend the company stays in, nothing. Made-up names.

import { beforeEach, describe, expect, it } from 'vitest';
import { clock } from '../src/core';
import { db } from '../src/db';
import { exitHours, fridayExitHours } from '../src/exitHours';
import { at, notificationsOf, setup, type Ctx } from './helpers';

let c: Ctx;
beforeEach(async () => {
  c = await setup();
});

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
    expect(fridayExitHours(new Date(at('2026-10-09', '06:30')))).toBe(0);
    clock.set(new Date(at('2026-10-09', '07:05')));
    expect(fridayExitHours(clock.now())).toBe(2);
    expect(exits(c.ids.s1).map((n) => n.title)).toEqual(['שעות ביציאה היום: עומר שלו - 3 שעות']);
    expect(exits(c.ids.s2).map((n) => n.title)).toEqual(['שעות ביציאה היום: רון דגן - 3 שעות']);
    // once
    expect(fridayExitHours(new Date(at('2026-10-09', '08:00')))).toBe(0);
  });

  it('a weekend the company stays in: nothing - its hours wait for the next weekend out', async () => {
    const { a } = await teams();
    await c.cmd.post('/api/weeks', { name: 'שבוע 1', startDate: '2026-10-04', endDate: '2026-10-10', weekendIn: true });
    await punish(a, 'שעה ביציאה', '2026-10-05');
    expect(fridayExitHours(new Date(at('2026-10-09', '07:30')))).toBe(0);
    await punish(a, 'שעתיים ביציאה', '2026-10-13');
    expect(fridayExitHours(new Date(at('2026-10-16', '07:30')))).toBe(1);
    expect(exits(c.ids.s1).map((n) => n.title)).toEqual(['שעות ביציאה היום: עומר שלו - 3 שעות']);
    // the calendar says so too
    db().run("INSERT INTO events(owner_id, date, start_time, title, created_at, updated_at) VALUES (?, '2026-10-24', '08:00', 'סגירת שבת פלוגתית', '2026-10-01', '2026-10-01')", c.ids.cmd);
    await punish(a, 'שעה ביציאה', '2026-10-20');
    expect(fridayExitHours(new Date(at('2026-10-23', '07:30')))).toBe(0);
  });
});
