// A day of the course with the Google calendars connected to it, on the commander's control panel: one list by the
// hour. The same event in both - written into the calendar from here, or typed in both - is there once, as the
// course's own; a calendar's marker of a course week ("שבוע 3 - התקפה") is not something that happens that day.

import type { ExternalEvent, ScheduleEvent } from '@shared/types';

export interface DayEvent extends ScheduleEvent {
  /** from a connected calendar: opened as its day, it has no page here */
  external?: boolean;
}

const WEEK_MARKER = /^\s*שבוע(?![֐-׿])/;
const same = (e: { startTime: string | null; title: string }) => `${e.startTime ?? ''}|${e.title.replace(/\s+/g, ' ').trim()}`;

/** what the calendars add to the course's events of a day */
function added(course: { startTime: string; allDay?: boolean; title: string }[], external: ExternalEvent[], date: string): ExternalEvent[] {
  const have = new Set(course.map((e) => same({ title: e.title, startTime: e.allDay ? null : e.startTime })));
  return external.filter((x) => {
    if (x.date !== date || (!x.startTime && WEEK_MARKER.test(x.title)) || have.has(same(x))) return false;
    // the same event in two calendars
    have.add(same(x));
    return true;
  });
}

const byHour = (a: { startTime: string }, b: { startTime: string }) => a.startTime.localeCompare(b.startTime);

export function dayWithCalendars(course: ScheduleEvent[], external: ExternalEvent[], date: string): DayEvent[] {
  const more = added(course, external, date).map(
    (x, i): DayEvent => ({
      id: -1 - i,
      external: true,
      date,
      startTime: x.startTime ?? '00:00',
      endTime: x.endTime,
      allDay: !x.startTime,
      title: x.title,
      location: x.location,
      ownerId: null,
      ownerName: null,
      weekId: null,
      notes: '',
      cancelled: false,
      taskTotal: 0,
      taskDone: 0,
    }),
  );
  return more.length ? [...course, ...more].sort(byHour) : course;
}

/** how a day starts: its first event with an hour (else the first there is), and how many more it has */
export function firstOf(course: { title: string; startTime: string; allDay: boolean }[], external: ExternalEvent[], date: string): { date: string; title: string; time: string | null; more: number } | null {
  const all = [...course, ...added(course, external, date).map((x) => ({ title: x.title, startTime: x.startTime ?? '00:00', allDay: !x.startTime }))].sort(byHour);
  const first = all.find((e) => !e.allDay) ?? all[0];
  return first ? { date, title: first.title, time: first.allDay ? null : first.startTime, more: all.length - 1 } : null;
}
