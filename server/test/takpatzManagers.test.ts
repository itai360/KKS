// Running the takpatz of the whole course beside the commander (settings.takpatzManagers), the broad roles of a
// half - by whatever name they are added - and what the commander asked to be set once as a release goes up
// (takpatzOnce.ts). The names here are made up.

import { beforeEach, describe, expect, it } from 'vitest';
import { slotWeeks } from '../../shared/takpatz';
import { resetSettingsCache } from '../src/core';
import { db, Db, migrate } from '../src/db';
import { nameMark, setOnce, type OnceOrder } from '../src/takpatzOnce';
import { syncPlacementExperiences } from '../src/takpatzWeeks';
import { setup, type Ctx } from './helpers';

let c: Ctx;
let team3 = 0;
let team4 = 0;
const ids: Record<string, number> = {};

beforeEach(async () => {
  c = await setup();
  await c.cmd.patch('/api/settings', { startDate: '2026-10-04', endDate: '2026-12-31' });
  const team = async (name: string, commanderId: number) => (await c.cmd.post('/api/teams', { name, commanderId })).body.find((t: { name: string }) => t.name === name).id as number;
  team3 = await team('צוות 3', c.ids.s1);
  team4 = await team('צוות 4', c.ids.s2);
  for (const [first, last, t] of [['אביב', 'שקד', team3], ['גלעד', 'רימון', team3], ['הדר', "תמרוביץ'", team4], ['ורד', 'זית', team4]] as const)
    ids[first] = (await c.cmd.post('/api/cadets', { firstName: first, lastName: last, personalNumber: '', teamId: t })).body.cadet.id;
  // the course's nine weeks, for the experiences' dates
  const names = ['סף', 'לבנת היסוד', 'המקצוע הצבאי', 'שטח', 'פרט', 'מנהיגות', 'זהות', 'סד"ח', 'מסכמים'];
  for (const [i, name] of names.entries()) {
    const day = (n: number) => new Date(Date.UTC(2026, 9, 4 + i * 7 + n)).toISOString().slice(0, 10);
    db().run('INSERT INTO weeks(number, name, start_date, end_date, created_at) VALUES (?, ?, ?, ?, ?)', i, `שבוע ${i} - ${name}`, day(0), day(4), '2026-10-01');
  }
});

const role = (half: number, name: string) => db().get<{ id: number; week: number | null }>("SELECT id, week FROM takpatz_catalog WHERE half = ? AND kind = 'role' AND name = ?", half, name)!;
const chosen = (...who: number[]) => c.cmd.patch('/api/settings', { takpatzManagers: who });

describe('who runs the takpatz beside the commander', () => {
  it('sees and keeps every team’s: placements, final ones, the broad roles, tracking, thirds and export', async () => {
    expect((await c.s3.get('/api/takpatz')).body.scope).toBe('none');
    expect((await chosen(c.ids.s3)).status).toBe(200);
    const all = (await c.s3.get('/api/takpatz')).body;
    expect(all.scope).toBe('all');
    expect(all.teams.map((t: { id: number }) => t.id).sort()).toEqual([team3, team4].sort());
    for (const [team, cadetId] of [[team3, ids['אביב']], [team4, ids['הדר']]]) {
      expect((await c.s3.get(`/api/takpatz/teams/${team}`)).body.canManageCatalog).toBe(true);
      const placed = await c.s3.post('/api/takpatz/slots/assign', { cadetId, catalogId: role(2, 'קהד ב').id });
      expect(placed.status).toBe(200);
      expect((await c.s3.put(`/api/takpatz/placements/${placed.body.placement.id}/status`, { status: 'final' })).status).toBe(200);
      expect((await c.s3.put('/api/takpatz/stages', { placementId: placed.body.placement.id, stage: 'exec', status: 'done' })).status).toBe(200);
      expect((await c.s3.patch(`/api/takpatz/cadets/${cadetId}`, { goals: ['א', '', ''] })).status).toBe(200);
      expect((await c.s3.get(`/api/takpatz/teams/${team}/export`)).status).toBe(200);
    }
    // and it is written under their own name
    expect((await c.cmd.get(`/api/takpatz/teams/${team3}`)).body.history[0].who).toBe('מפק"צ 3');
    // on the experiences screen too: broad ones, over the second half
    const xs = (await c.s3.get('/api/experiences')).body.filter((x: { kind: string }) => x.kind === 'broad');
    expect(xs).toHaveLength(2);
    expect(xs[0]).toMatchObject({ role: 'קה"ד', span: 'second_half', startDate: '2026-11-08' });
  });

  it('keeps the catalog and the thirds’ options; a role added by any name is over its half', async () => {
    const options = [{ label: 'א', color: '#D9EAD3' }];
    expect((await c.s3.post('/api/takpatz/catalog', { half: 2, kind: 'role', name: 'ק. טקס' })).status).toBe(403);
    expect((await c.s3.put('/api/takpatz/options/third', { options })).status).toBe(403);
    expect((await c.s3.get('/api/takpatz/options/third/use')).status).toBe(403);
    await chosen(c.ids.s3);
    expect((await c.s3.post('/api/takpatz/catalog', { half: 2, kind: 'role', name: 'ק. טקס' })).status).toBe(200);
    const placed = (await c.s3.post('/api/takpatz/slots/assign', { cadetId: ids['ורד'], catalogId: role(2, 'ק. טקס').id, status: 'final' })).body.placement;
    expect(placed).toMatchObject({ category: 'broad_company', weekFrom: 5, weekTo: 8, span: 4 });
    expect((await c.cmd.get('/api/experiences')).body.find((x: { role: string }) => x.role === 'ק. טקס')).toMatchObject({ kind: 'broad', span: 'second_half', cadetId: ids['ורד'] });
    expect((await c.s3.patch(`/api/takpatz/catalog/${role(2, 'ק. טקס').id}`, { name: 'קצין טקס' })).status).toBe(200);
    expect((await c.s3.del(`/api/takpatz/catalog/${role(2, 'קצין טקס').id}`)).status).toBe(200);
    expect((await c.s3.get('/api/takpatz/options/third/use')).status).toBe(200);
    expect((await c.s3.put('/api/takpatz/options/third', { options })).status).toBe(200);
  });

  it('is the commander’s to give and to take; the company commander’s page and the settings stay closed', async () => {
    expect((await c.s3.patch('/api/settings', { takpatzManagers: [c.ids.s3] })).status).toBe(403);
    await chosen(c.ids.s3);
    expect((await c.s3.get('/api/company-roles')).status).toBe(403);
    expect((await c.s3.patch('/api/settings', { takpatzManagers: [c.ids.s1, c.ids.s3] })).status).toBe(403);
    // another of the staff is where they were
    expect((await c.s1.get(`/api/takpatz/teams/${team4}`)).status).toBe(403);
    await chosen();
    expect((await c.s3.get(`/api/takpatz/teams/${team3}`)).status).toBe(403);
  });

  it('an HQ account reads only, also when it is in the list', async () => {
    await chosen(c.ids.s3);
    db().run("UPDATE users SET role = 'hq' WHERE id = ?", c.ids.s3);
    expect((await c.s3.post('/api/takpatz/slots/assign', { cadetId: ids['אביב'], catalogId: role(2, 'קהד ב').id })).status).toBe(403);
  });
});

describe('the broad roles of the second half', () => {
  it('have the closing exercise, over the half', () => {
    expect(role(2, 'תרגיל סוף')).toMatchObject({ week: null });
    expect(role(2, 'קאח ב')).toBeTruthy();
    expect(db().get("SELECT 1 AS x FROM takpatz_catalog WHERE half = 1 AND name = 'תרגיל סוף'")).toBeUndefined();
    expect(slotWeeks({ half: 2, kind: 'role', name: 'תרגיל סוף', week: null })).toEqual([5, 8]);
    expect(slotWeeks({ half: 2, kind: 'command_team', name: 'ממ"ש אחר', week: null })).toEqual([null, null]);
  });

  it('the last weeks not on the weeks screen yet: the experience is to the course’s last day', async () => {
    db().run("DELETE FROM weeks WHERE name LIKE '%מסכמים%' OR name LIKE '%סד%'");
    await c.cmd.post('/api/takpatz/slots/assign', { cadetId: ids['הדר'], catalogId: role(2, 'תרגיל סוף').id, status: 'final' });
    expect((await c.cmd.get('/api/experiences')).body).toMatchObject([{ role: 'תרגיל סוף', kind: 'broad', span: 'second_half', startDate: '2026-11-08', endDate: '2026-12-31' }]);
  });

  it('a course from before gets it once - not beside one it has - and a cadet placed in it with no week is over the half', () => {
    const old = new Db(':memory:');
    migrate(old, 122);
    old.run("DELETE FROM takpatz_catalog WHERE kind = 'role' AND half = 2 AND name IN ('תרגיל סוף', 'קאח ב')");
    const now = '2026-10-01T00:00:00.000Z';
    const slot = old.run("INSERT INTO takpatz_catalog(half, kind, name, sort, created_at) VALUES (2, 'role', 'ק. תרגיל סוף', 99, ?)", now).id;
    old.run("INSERT INTO cadets(id, first_name, last_name, status, created_at, updated_at) VALUES (1, 'נועם', 'לוי', 'active', ?, ?)", now, now);
    old.run("INSERT INTO takpatz_placements(id, cadet_id, board, category, catalog_id, label, created_at, updated_at) VALUES (7, 1, 'main', 'broad_company', ?, 'ק. תרגיל סוף', ?, ?)", slot, now, now);
    migrate(old);
    const names = old.all<{ name: string }>("SELECT name FROM takpatz_catalog WHERE kind = 'role' AND half = 2").map((r) => r.name);
    expect(names.filter((n) => n.includes('תרגיל סוף'))).toEqual(['ק. תרגיל סוף']);
    expect(names.filter((n) => n.startsWith('קאח'))).toEqual(['קאח ב']);
    expect(old.get('SELECT week_from, week_to, span FROM takpatz_placements WHERE id = 7')).toEqual({ week_from: 5, week_to: 8, span: 4 });
  });
});

describe('what the commander asked to be set, once', () => {
  const key = 'a test key';
  const order = (over: Partial<OnceOrder> = {}): OnceOrder => ({
    placements: [
      { half: 2, role: 'קאח', team: 3, cadet: [nameMark(key, 'אביב שקד')] },
      { half: 2, role: 'תרגיל סוף', team: 4, cadet: [nameMark(key, 'תמרוביץ׳')] },
    ],
    manager: [nameMark(key, 'נגה')],
    ...over,
  });
  const placed = () =>
    db().all<{ cadet_id: number; label: string; status: string; week_from: number; week_to: number }>('SELECT cadet_id, label, status, week_from, week_to FROM takpatz_placements ORDER BY id');

  it('the cadets final in their roles, on the experiences screen too, and the takpatz to the one of that name - a second time changes nothing', async () => {
    db().run("UPDATE users SET display_name = 'נגה אלמוג', title = 'קה״דית' WHERE id = ?", c.ids.s3);
    expect(setOnce(db(), key, order())).toEqual(['קאח / 3: placed', 'תרגיל סוף / 4: placed', 'takpatz manager: set']);
    syncPlacementExperiences(db());
    resetSettingsCache();
    expect(placed()).toEqual([
      { cadet_id: ids['אביב'], label: 'קאח ב', status: 'final', week_from: 5, week_to: 8 },
      { cadet_id: ids['הדר'], label: 'תרגיל סוף', status: 'final', week_from: 5, week_to: 8 },
    ]);
    const xs = (await c.s3.get('/api/experiences')).body as { cadetId: number; role: string; kind: string; span: string }[];
    expect(xs.map((x) => [x.cadetId, x.role, x.kind, x.span]).sort()).toEqual([[ids['אביב'], 'קא"ח', 'broad', 'second_half'], [ids['הדר'], 'תרגיל סוף', 'broad', 'second_half']].sort());
    expect((await c.s3.get('/api/takpatz')).body.scope).toBe('all');
    expect(setOnce(db(), key, order())).toEqual(['קאח / 3: there already', 'תרגיל סוף / 4: there already', 'takpatz manager: set']);
    expect(placed()).toHaveLength(2);
    expect((await c.cmd.get('/api/settings')).body.takpatzManagers).toEqual([c.ids.s3]);
  });

  it('with another key nobody is matched', () => {
    expect(setOnce(db(), 'another', order())).toEqual(['קאח / 3: cadet not found', 'תרגיל סוף / 4: cadet not found', 'takpatz manager: not found']);
    expect(placed()).toEqual([]);
  });

  it('does not replace another’s final placement, move a cadet between teams or touch a takpatz kept in a spreadsheet', async () => {
    await c.cmd.post('/api/takpatz/slots/assign', { cadetId: ids['גלעד'], catalogId: role(2, 'קאח ב').id, status: 'final' });
    db().run("INSERT INTO takpatz_sources(team_id, link, set_at) VALUES (?, 'https://docs.google.com/spreadsheets/d/x', '2026-10-01')", team4);
    expect(setOnce(db(), key, order({ manager: [] }))).toEqual(['קאח / 3: planned beside another final one', 'תרגיל סוף / 4: kept in a spreadsheet']);
    expect(placed().map((p) => [p.cadet_id, p.status])).toEqual([[ids['גלעד'], 'final'], [ids['אביב'], 'planned']]);
    expect(setOnce(db(), key, { placements: [{ half: 2, role: 'קהד', team: 4, cadet: [nameMark(key, 'אביב שקד')] }], manager: [] })).toEqual(['קהד / 4: cadet not found']);
  });

  it('two of one name: the training officer; an HQ account is not given it', () => {
    db().run("UPDATE users SET display_name = 'נגה אלמוג' WHERE id = ?", c.ids.s2);
    db().run("UPDATE users SET display_name = 'נגה ארז', title = 'קה\"ד' WHERE id = ?", c.ids.s3);
    expect(setOnce(db(), key, order({ placements: [] }))).toEqual(['takpatz manager: set']);
    expect(db().get<{ value: string }>("SELECT value FROM settings WHERE key = 'takpatzManagers'")!.value).toBe(`[${c.ids.s3}]`);
    // the account by its position, the name in the title beside the rank
    db().run("UPDATE users SET display_name = 'קה״דית', title = 'סגן נגה ארז' WHERE id = ?", c.ids.s3);
    expect(setOnce(db(), key, order({ placements: [] }))).toEqual(['takpatz manager: set']);
    // or by its position alone - the one of it
    db().run("UPDATE users SET display_name = 'קה״דית', title = '' WHERE id = ?", c.ids.s3);
    db().run("UPDATE users SET display_name = 'אחר' WHERE id = ?", c.ids.s2);
    expect(setOnce(db(), key, order({ placements: [] }))).toEqual(['takpatz manager: set, by the position']);
    db().run("UPDATE users SET display_name = 'נגה אלמוג' WHERE id = ?", c.ids.s2);
    db().run("UPDATE users SET display_name = 'נגה ארז', title = '' WHERE id = ?", c.ids.s3);
    expect(setOnce(db(), key, order({ placements: [] }))).toEqual(['takpatz manager: more than one']);
    db().run("UPDATE users SET display_name = 'אחר' WHERE id = ?", c.ids.s2);
    db().run("UPDATE users SET role = 'hq' WHERE id = ?", c.ids.s3);
    expect(setOnce(db(), key, order({ placements: [] }))).toEqual(['takpatz manager: the account is hq']);
  });
});
