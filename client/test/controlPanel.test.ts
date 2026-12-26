import { describe, expect, it } from 'vitest';
import type { ExternalEvent, PanelTeam, ScheduleEvent, StaffStatus } from '@shared/types';
import { teamRows } from '../src/components/ControlPanel';
import { dayWithCalendars, firstOf } from '../src/lib/dayEvents';
import { briefRows } from '../src/pages/DashboardPage';

const DAY = '2026-10-05';
const own = (id: number, startTime: string, title: string): ScheduleEvent =>
  ({ id, date: DAY, startTime, endTime: null, allDay: false, title, location: '', ownerId: null, ownerName: null, weekId: null, notes: '', cancelled: false, taskTotal: 0, taskDone: 0 }) as ScheduleEvent;
const google = (startTime: string | null, title: string, date = DAY): ExternalEvent => ({ date, startTime, endTime: null, title, location: '' }) as ExternalEvent;

describe('today on the control panel: the course and the calendars connected to it', () => {
  it('is one list by the hour, the same event once - and a week marker is not an event of the day', () => {
    const day = dayWithCalendars(
      [own(1, '08:00', 'מסדר בוקר'), own(2, '14:00', 'מטווח')],
      [google('10:00', 'ישיבת סגל'), google('14:00', ' מטווח '), google('10:00', 'ישיבת סגל'), google(null, 'שבוע 3 - התקפה'), google(null, 'ביקור מח"ט'), google('09:00', 'של מחר', '2026-10-06')],
      DAY,
    );
    expect(day.map((e) => [e.startTime, e.title, !!e.allDay, !!e.external])).toEqual([
      ['00:00', 'ביקור מח"ט', true, true],
      ['08:00', 'מסדר בוקר', false, false],
      ['10:00', 'ישיבת סגל', false, true],
      ['14:00', 'מטווח', false, false],
    ]);
    expect(new Set(day.map((e) => e.id)).size).toBe(4);
  });

  it('with nothing in the calendars it is the course list itself', () => {
    const course = [own(1, '08:00', 'מסדר בוקר')];
    expect(dayWithCalendars(course, [], DAY)).toBe(course);
  });

  it('tells how tomorrow starts: its first hour before what lasts all day', () => {
    const e = (startTime: string, title: string, allDay = false) => ({ startTime, title, allDay });
    expect(firstOf([e('00:00', 'יום ספורט', true), e('08:00', 'מסדר')], [google('06:30', 'א"ג')], DAY)).toEqual({ date: DAY, title: 'א"ג', time: '06:30', more: 2 });
    expect(firstOf([e('00:00', 'יום ספורט', true)], [], DAY)).toEqual({ date: DAY, title: 'יום ספורט', time: null, more: 0 });
    expect(firstOf([], [], DAY)).toBeNull();
  });
});

describe('what needs the commander, in brief', () => {
  it('shows some of every lane, the urgent ones most, and fills the room left by the order of the lanes', () => {
    const lanes = (n: Record<string, number>) => Object.entries(n).map(([key, x]) => ({ key, n: x }));
    expect(briefRows(lanes({ red: 19, approve: 2, soon: 6, risk: 1, quiet: 9, learn: 2 }), 8)).toEqual({ red: 3, approve: 2, soon: 1, risk: 1, quiet: 1, learn: 0 });
    expect(briefRows(lanes({ red: 1, soon: 6, learn: 2 }), 8)).toEqual({ red: 1, soon: 6, learn: 1 });
    expect(briefRows(lanes({ red: 19, approve: 2, soon: 6 }), 5)).toEqual({ red: 3, approve: 2, soon: 0 });
    expect(briefRows(lanes({ approve: 1 }), 8)).toEqual({ approve: 1 });
  });
});

describe('the teams and the staff', () => {
  const staff = (userId: number, name: string) => ({ userId, name, title: 'מפק"צ', open: 1, overdue: 0, away: null }) as unknown as StaffStatus;
  const team = (id: number | null, name: string, commanderId: number | null, cadets = 6): PanelTeam => ({ id, name, commanderId, commanderName: commanderId ? `מפקד ${commanderId}` : null, cadets, away: 0, notes: 0, checks: { done: 0, total: 0 } });

  it('has a row for each team, then the staff with none, then the cadets with none', () => {
    const rows = teamRows([staff(1, 'א'), staff(2, 'ב'), staff(3, 'ג')], [team(10, 'צוות 1', 1), team(11, 'צוות 2', null), team(null, 'בלי צוות', null, 2)]);
    expect(rows.map((r) => [r.name, r.sub, r.to])).toEqual([
      ['צוות 1', 'מפקד 1', '/team/1'],
      ['צוות 2', 'בלי מפקד', null],
      ['ב', 'מפק"צ', '/team/2'],
      ['ג', 'מפק"צ', '/team/3'],
      ['בלי צוות', '', null],
    ]);
  });

  it('counts the tasks of whoever commands two teams once', () => {
    const rows = teamRows([staff(1, 'א')], [team(10, 'צוות 1', 1), team(11, 'צוות 2', 1)]);
    expect(rows.map((r) => [r.name, !!r.staff, r.to])).toEqual([
      ['צוות 1', true, '/team/1'],
      ['צוות 2', false, '/team/1'],
    ]);
  });
});
