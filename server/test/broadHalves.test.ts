// A broad experience of half the course: the first half ends with the week of פרט, the second starts with
// the week of מנהיגות - not the course's middle day.

import { describe, expect, it } from 'vitest';
import { halfBoundary, spanDates } from '../../shared/experiences';
import { Db, migrate } from '../src/db';

const week = (name: string, startDate: string, endDate: string) => ({ name, topic: '', startDate, endDate });
const weeks = [
  week('שבוע 1 - סף', '2026-11-01', '2026-11-05'),
  week('שבוע 2 - לבנת היסוד', '2026-11-08', '2026-11-12'),
  week('שבוע 3 - המקצוע הצבאי', '2026-11-15', '2026-11-19'),
  week('שבוע 4 - שטח', '2026-11-22', '2026-11-26'),
  week('שבוע 5 - פרט', '2026-11-29', '2026-12-03'),
  week('שבוע 6 - מנהיגות', '2026-12-06', '2026-12-10'),
  week('שבוע 7 - זהות', '2026-12-13', '2026-12-17'),
  week('שבוע 8 - סד"ח', '2026-12-20', '2026-12-24'),
  week('שבוע 9 - מסכמים', '2026-12-27', '2026-12-31'),
];

describe('the halves of a broad experience', () => {
  it('the first half to the end of פרט, the second from מנהיגות', () => {
    expect(halfBoundary('2026-11-01', '2026-12-31', weeks)).toEqual({ firstEnd: '2026-12-03', secondStart: '2026-12-06' });
    expect(spanDates('first_half', '2026-11-01', '2026-12-31', weeks)).toEqual({ startDate: '2026-11-01', endDate: '2026-12-03' });
    expect(spanDates('second_half', '2026-11-01', '2026-12-31', weeks)).toEqual({ startDate: '2026-12-06', endDate: '2026-12-31' });
    expect(spanDates('full', '2026-11-01', '2026-12-31', weeks)).toEqual({ startDate: '2026-11-01', endDate: '2026-12-31' });
  });

  it('only מנהיגות named: the second from it; no such weeks: the middle day', () => {
    const noPrat = weeks.filter((w) => !w.name.includes('פרט'));
    expect(halfBoundary('2026-11-01', '2026-12-31', noPrat)).toEqual({ firstEnd: '2026-12-05', secondStart: '2026-12-06' });
    expect(halfBoundary('2026-11-01', '2026-12-31', [week('שבוע 3 - פרטים', '2026-11-15', '2026-11-19')])).toEqual({ firstEnd: '2026-12-01', secondStart: '2026-12-02' });
  });

  it('a course from before: experiences set by the middle day move to the halves, with their open task', () => {
    const old = new Db(':memory:');
    migrate(old, 106);
    weeks.forEach((w, i) => old.run('INSERT INTO weeks(number, name, start_date, end_date, created_at) VALUES (?, ?, ?, ?, ?)', i + 1, w.name, w.startDate, w.endDate, '2026-10-01'));
    old.run("INSERT INTO cadets(id, first_name, last_name, status, created_at, updated_at) VALUES (1, 'נועם', 'לוי', 'active', '2026-10-01', '2026-10-01')");
    const user = old.get<{ id: number }>('SELECT id FROM users LIMIT 1')?.id ?? old.run("INSERT INTO users(username, display_name, password_hash, role, created_at) VALUES ('u', 'u', 'x', 'commander', '2026-10-01')").id;
    const mid = spanDates('first_half', '2026-11-01', '2026-12-31');
    const add = (span: string, from: string, to: string) =>
      old.run(
        "INSERT INTO experiences(cadet_id, kind, span, role, start_date, end_date, goals, status, created_by, created_at) VALUES (1, 'broad', ?, 'שטח', ?, ?, '', 'planned', ?, '2026-10-01')",
        span, from, to, user,
      ).id;
    const first = add('first_half', mid.startDate, mid.endDate);
    const byHand = add('first_half', '2026-11-03', '2026-11-30');
    const task = old.run(
      "INSERT INTO tasks(title, owner_id, created_by, deadline, status, experience_id, created_at, updated_at, last_activity_at) VALUES ('משוב', ?, ?, ?, 'todo', ?, '2026-10-01', '2026-10-01', '2026-10-01')",
      user, user, `${mid.endDate}T15:00:00.000Z`, first,
    ).id;
    migrate(old);
    expect(old.get('SELECT start_date, end_date FROM experiences WHERE id = ?', first)).toEqual({ start_date: '2026-11-01', end_date: '2026-12-03' });
    expect(old.get('SELECT start_date, end_date FROM experiences WHERE id = ?', byHand)).toEqual({ start_date: '2026-11-03', end_date: '2026-11-30' });
    expect(old.get<{ deadline: string }>('SELECT deadline FROM tasks WHERE id = ?', task)!.deadline).toBe('2026-12-03T15:00:00.000Z');
  });
});
