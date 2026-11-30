// The course's shorthand: physical training is א"ג (shared/search.ts). The names the app gives say so, a course
// from before has its track, area and titles renamed once (db.ts, migration 76), and the long form still finds
// the short one - in a search, a previous cycle's track, a linked calendar.

import { describe, expect, it } from 'vitest';
import { matchesSearch, nameKey, PT, shorthand } from '../../shared/search';
import { COURSE_TRACKS, DEFAULT_DOMAINS } from '../../shared/constants';
import { Db, migrate } from '../src/db';

describe('the shorthand', () => {
  it('writes the long form short, and compares the two as one', () => {
    expect(PT).toBe('א"ג');
    expect(shorthand('אימון גופני בוקר')).toBe('א"ג בוקר');
    expect(shorthand('תחקיר אימון  גופני')).toBe('תחקיר א"ג');
    expect(shorthand(null)).toBeNull();
    expect(nameKey('אימון גופני')).toBe(nameKey('א״ג'));
    expect(matchesSearch('אימון גופני', 'א"ג - ריצה')).toBe(true);
    expect(matchesSearch('א"ג', 'אימון גופני')).toBe(true);
    expect(COURSE_TRACKS).toContain('א"ג');
    expect(DEFAULT_DOMAINS).toContain('א"ג');
    expect([...COURSE_TRACKS, ...DEFAULT_DOMAINS].join()).not.toContain('אימון גופני');
  });

  it('a course from before has its track, area and titles renamed - its debriefs left as written', () => {
    const old = new Db(':memory:');
    migrate(old, 75);
    // as it was: the track and the area by the long name
    old.run('UPDATE tracks SET name = ? WHERE name = ?', 'אימון גופני', 'א"ג');
    const now = '2026-10-01T08:00:00.000Z';
    old.run("INSERT INTO users(id, username, display_name, password_hash, role, created_at) VALUES (1, 'u', 'מפקד', 'x', 'commander', ?)", now);
    old.run("INSERT INTO settings(key, value) VALUES ('domains', ?)", JSON.stringify(['הדרכה', 'אימון גופני', 'אחר']));
    old.run("INSERT INTO events(title, date, start_time, created_by, created_at, updated_at) VALUES ('אימון גופני - ריצה', '2026-10-04', '06:30', 1, ?, ?)", now, now);
    old.run("INSERT INTO tasks(title, owner_id, created_by, deadline, domain, created_at, updated_at, last_activity_at) VALUES ('הכנת אימון גופני', 1, 1, ?, 'אימון גופני', ?, ?, ?)", now, now, now, now);
    old.run("INSERT INTO recurring_rules(title, frequency, time, assignee, domain, start_date, created_by, created_at) VALUES ('אימון גופני', 'daily', '06:30', 'week_lead', 'אימון גופני', '2026-10-01', 1, ?)", now);
    old.run("INSERT INTO templates(name, items, created_at) VALUES ('שבוע', ?, ?)", JSON.stringify([{ title: 'תכנון אימון גופני', domain: 'אימון גופני', offsetDays: -2 }, { title: 'מטווח', offsetDays: 0 }]), now);
    old.run("INSERT INTO debriefs(title, kind, occurred_on, created_by, created_at, updated_at) VALUES ('תחקיר אימון גופני', 'general', '2026-10-05', 1, ?, ?)", now, now);
    migrate(old);

    const one = <T>(sql: string) => old.get<{ v: T }>(sql)!.v;
    expect(old.all<{ name: string }>('SELECT name FROM tracks').map((t) => t.name)).toContain('א"ג');
    expect(old.all<{ name: string }>('SELECT name FROM tracks').map((t) => t.name)).not.toContain('אימון גופני');
    expect(JSON.parse(one<string>("SELECT value AS v FROM settings WHERE key = 'domains'"))).toEqual(['הדרכה', 'א"ג', 'אחר']);
    expect(one<string>('SELECT title AS v FROM events')).toBe('א"ג - ריצה');
    expect(old.get('SELECT title, domain FROM tasks')).toEqual({ title: 'הכנת א"ג', domain: 'א"ג' });
    expect(old.get('SELECT title, domain FROM recurring_rules')).toEqual({ title: 'א"ג', domain: 'א"ג' });
    expect(JSON.parse(one<string>('SELECT items AS v FROM templates'))).toEqual([{ title: 'תכנון א"ג', domain: 'א"ג', offsetDays: -2 }, { title: 'מטווח', offsetDays: 0 }]);
    // a debrief is a record: as it was written
    expect(one<string>('SELECT title AS v FROM debriefs')).toBe('תחקיר אימון גופני');
    old.close();
  });
});
