// The HQ (מטה): reads every screen of the course, and every change they send is refused - only their own
// account, notifications and push stay theirs.

import { beforeEach, describe, expect, it } from 'vitest';
import { db, migrate, openDb } from '../src/db';
import { hqMaySend } from '../src/hq';
import { login, newTask, setup, type Agent, type Ctx } from './helpers';

let c: Ctx;
let hq: Agent;
let hqId: number;
beforeEach(async () => {
  c = await setup();
  const res = await c.cmd.post('/api/users', { username: 'hq1', password: 'Secret123', displayName: 'קצין מטה', role: 'hq' });
  expect(res.status).toBe(200);
  hqId = (db().get<{ id: number }>("SELECT id FROM users WHERE username = 'hq1'"))!.id;
  db().run('UPDATE users SET must_change_password = 0 WHERE id = ?', hqId);
  hq = await login(c.app, 'hq1', 'Secret123');
});

describe('HQ role', () => {
  it('reads the course', async () => {
    const team = (await c.cmd.post('/api/teams', { name: 'צוות אלון', commanderId: c.ids.s1 })).body[0].id;
    await c.cmd.post('/api/cadets', { firstName: 'נועה', lastName: 'כהן', teamId: team });
    await newTask(c.cmd, { title: 'משימה לכולם', ownerIds: [c.ids.s1] });
    for (const url of ['/api/cadets', '/api/tasks', '/api/weeks', '/api/users', '/api/teams']) {
      const r = await hq.get(url);
      expect(r.status, url).toBe(200);
    }
    expect((await hq.get('/api/cadets')).body.length).toBe(1);
  });

  it('cannot add, edit or delete anything', async () => {
    const task = await newTask(c.cmd, { title: 'משימה', ownerIds: [c.ids.s1] });
    const tries = [
      hq.post('/api/tasks', { title: 'x', ownerIds: [hqId] }),
      hq.patch(`/api/tasks/${task}`, { title: 'y' }),
      hq.del(`/api/tasks/${task}`),
      hq.post('/api/teams', { name: 'צוות', commanderId: c.ids.s1 }),
      hq.post('/api/cadet-absences', { cadetId: 1, from: '2026-10-01', to: '2026-10-02' }),
      hq.put('/api/settings', {}),
    ];
    for (const r of await Promise.all(tries)) {
      expect(r.status).toBe(403);
      expect(r.body.error).toContain('מטה');
    }
    expect(db().get<{ title: string }>('SELECT title FROM tasks WHERE id = ?', task)!.title).toBe('משימה');
  });

  it('keeps their own account and notifications', async () => {
    expect((await hq.post('/api/notifications/read', {})).status).not.toBe(403);
    expect((await hq.patch('/api/me/contact', { phone: '050-1234567' })).status).not.toBe(403);
    expect((await hq.post('/api/auth/logout')).status).toBe(200);
  });

  it('only the HQ is held back', async () => {
    expect((await c.s1.post('/api/teams', { name: 'צוות ב', commanderId: c.ids.s1 })).status).toBe(200);
  });

  it('is not offered as course staff', async () => {
    const staff = db().all<{ id: number }>("SELECT id FROM users WHERE role = 'staff'").map((u) => u.id);
    expect(staff).not.toContain(hqId);
  });
});

describe('hqMaySend', () => {
  it('lets reads and their own matters through', () => {
    expect(hqMaySend('GET', '/cadets')).toBe(true);
    expect(hqMaySend('POST', '/auth/password')).toBe(true);
    expect(hqMaySend('POST', '/courses/view')).toBe(true);
    expect(hqMaySend('POST', '/courses/new')).toBe(false);
    expect(hqMaySend('POST', '/share-target')).toBe(false);
    expect(hqMaySend('DELETE', '/cadets/1')).toBe(false);
  });
});

describe('V104 migration', () => {
  it('widens the role check on an existing database', () => {
    const d = openDb(':memory:');
    expect(d.get<{ sql: string }>("SELECT sql FROM sqlite_master WHERE name = 'users'")!.sql).toContain("'hq'");
    migrate(d);
    expect(() => d.run("INSERT INTO users(username, password_hash, display_name, role, created_at) VALUES ('x', 'h', 'x', 'nope', '2026')")).toThrow();
  });
});
