// Who is behind each number about the cadets (server/src/cadetStatus.ts): the names are the number on the line, divided
// into the status's categories - and each sees of it what the screens themselves let them see.

import { beforeEach, describe, expect, it } from 'vitest';
import type { CadetStatusView, CadetStatusKey } from '../../shared/cadetStatus';
import { STAFF_CHECK_ITEMS } from '../../shared/staffChecks';
import type { PanelData } from '../../shared/types';
import { setup, type Agent, type Ctx } from './helpers';

let c: Ctx;
let team: number;
let other: number;
let noa: number;
let dan: number;
let gal: number;
let tal: number;
const ok = async (r: PromiseLike<{ status: number; body: unknown }>) => {
  const res = await r;
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as Record<string, any>;
};
const status = async (key: CadetStatusKey, more = '', as: Agent = c.cmd) => ((await ok(as.get(`/api/cadet-status?keys=${key}${more}`))) as unknown as CadetStatusView[])[0];
/** "category: who (what)" */
const said = (s: CadetStatusView) => s.groups.map((g) => `${g.label}: ${g.rows.map((r) => (r.detail ? `${r.name} (${r.detail})` : r.name)).join(', ')}`);
const note = (cadetId: number, title: string, formal = true) => ok(c.cmd.post(`/api/cadets/${cadetId}/records`, { kind: 'discipline', title, body: title, formal }));
const standing = (cadetId: number, value: string) => ok(c.cmd.patch(`/api/evaluations/${cadetId}`, { changes: { standing: value } }));

// today: Thursday 1.10.2026
beforeEach(async () => {
  c = await setup();
  await ok(c.cmd.post('/api/teams', { name: 'צוות 1', commanderId: c.ids.s1 }));
  const teams = (await ok(c.cmd.post('/api/teams', { name: 'צוות 2', commanderId: c.ids.s2 }))) as unknown as { id: number; name: string }[];
  team = teams.find((t) => t.name === 'צוות 1')!.id;
  other = teams.find((t) => t.name === 'צוות 2')!.id;
  const cadet = async (firstName: string, teamId: number | null) => (await ok(c.cmd.post('/api/cadets', { firstName, lastName: 'ברק', personalNumber: '', teamId }))).cadet.id as number;
  noa = await cadet('נועה', team);
  dan = await cadet('דן', team);
  gal = await cadet('גל', other);
  tal = await cadet('טל', null);
});

describe("the cadets' statuses", () => {
  it('the absent of the days asked for, by the kind of absence - today when no days are given', async () => {
    const away = (cadetId: number, startDate: string, endDate: string, kind: string, text = '') => ok(c.cmd.post('/api/cadet-absences', { cadetId, startDate, endDate, kind, note: text }));
    await away(noa, '2026-09-30', '2026-10-02', 'g');
    await away(gal, '2026-10-01', '2026-10-01', 'b');
    await away(tal, '2026-10-01', '2026-10-01', 'other', 'אירוע משפחתי');
    await away(dan, '2026-10-03', '2026-10-04', 'b');
    const today = await status('away');
    expect(today).toMatchObject({ value: '3', light: 'orange' });
    expect(said(today)).toEqual(['ב׳: גל ברק (1.10 · יום אחד)', 'ג׳: נועה ברק (30.9-2.10 · 3 ימים)', 'אחר: טל ברק (1.10 · יום אחד · אירוע משפחתי)']);
    expect(said(await status('away', '&from=2026-10-02&to=2026-10-05'))).toEqual(['ב׳: דן ברק (3.10-4.10 · 2 ימים)', 'ג׳: נועה ברק (30.9-2.10 · 3 ימים)']);
    expect(await status('away', '&from=2026-11-01&to=2026-11-02')).toMatchObject({ value: '0', light: 'green', groups: [] });
    // the whole staff sees who is absent
    expect((await status('away', '', c.s3)).value).toBe('3');
  });

  it('an absence of a cadet who left since is still in the days it was on, and not in today', async () => {
    await ok(c.cmd.post('/api/cadet-absences', { cadetId: noa, startDate: '2026-09-30', endDate: '2026-10-02', kind: 'g' }));
    await ok(c.cmd.patch(`/api/cadets/${noa}`, { status: 'dropped' }));
    expect((await status('away')).value).toBe('0');
    expect((await status('away', '&from=2026-09-27&to=2026-10-03')).value).toBe('1');
  });

  it('the exempt by what they are exempt from: the number is of cadets, and why is not told', async () => {
    await ok(c.cmd.post(`/api/cadets/${noa}/exemptions`, { subject: 'גילוח', details: 'עד ביקור', reason: 'סוד רפואי', until: '2026-10-05' }));
    await ok(c.cmd.post(`/api/cadets/${noa}/exemptions`, { subject: 'ריצה' }));
    await ok(c.cmd.post(`/api/cadets/${gal}/exemptions`, { subject: 'גילוח' }));
    const s = await status('exempt');
    expect(s.value).toBe('2');
    expect(said(s)).toEqual(['גילוח: נועה ברק (עד 5.10 · עד ביקור), גל ברק (עד להודעה חדשה)', 'ריצה: נועה ברק (עד להודעה חדשה)']);
    expect(JSON.stringify(s)).not.toContain('סוד רפואי');
  });

  it('at risk and watched, with what there is about each; the committees by their kind', async () => {
    await standing(gal, 'risk');
    await standing(noa, 'watch');
    await note(gal, 'איחור');
    const committee = (await ok(c.cmd.post(`/api/evaluations/${gal}/committees`, { kind: 'ועדת הדחה', reason: 'קושי מתמשך', meetingDate: '2026-10-05' }))).committees[0].id as number;
    await ok(c.cmd.post(`/api/evaluations/${noa}/committees`, { kind: 'ועדת הערכה' }));
    const s = await status('standing');
    expect(s).toMatchObject({ value: '1 / 1', light: 'red' });
    expect(said(s)).toEqual(['בסיכון: גל ברק (הערת משמעת אחת · ממתין לוועדת הדחה)', 'במעקב: נועה ברק (ממתין לוועדת הערכה)']);
    const m = await status('committees');
    expect(m.value).toBe('2');
    expect(said(m).sort()).toEqual(['ועדת הדחה: גל ברק (מתכנסת ב-5.10 · קושי מתמשך)', 'ועדת הערכה: נועה ברק (עוד לא נקבע מועד)']);
    expect(m.groups.flatMap((g) => g.rows).find((r) => r.cadetId === gal)!.link).toBe(`/evaluations/committee/${committee}`);
    // decided: off the list
    await ok(c.cmd.post(`/api/evaluations/committees/${committee}/decision`, { decision: 'continue' }));
    expect((await status('committees')).value).toBe('1');
  });

  it('the discipline: by how many notes, the talks not held by team, and the week by subject', async () => {
    await note(noa, 'איחור');
    await note(noa, 'נשק');
    await note(gal, 'דיגום');
    await note(dan, 'הערה בעל פה', false);
    await ok(c.cmd.post('/api/procedures', { cadetId: dan, kind: 'phone', occurredOn: '2026-10-01' }));
    expect(said(await status('nearLimit'))).toEqual(['2 הערות משמעת: נועה ברק (איחור, נשק)']);
    const all = await status('notes');
    expect(all.value).toBe(String(all.groups.reduce((n, g) => n + g.rows.length * (g.label.startsWith('2') ? 2 : 1), 0)));
    const talks = await status('noteTalks');
    expect(talks.groups.map((g) => [g.label, g.sub])).toEqual([
      ['צוות 1', 'מפק"צ 1'],
      ['צוות 2', 'מפק"צ 2'],
    ]);
    const week = await status('discipline');
    expect(week.value).toBe('5');
    // what has no subject comes last
    expect(week.groups.map((g) => [g.label, g.rows.length])).toEqual([
      ['אי עמידה בנהלים', 1],
      ['אחר', 4],
    ]);
    expect(week.groups.at(-1)!.rows.filter((r) => r.tag === 'הערת משמעת')).toHaveLength(3);
    expect((await status('discipline', '&from=2026-09-20&to=2026-09-26')).value).toBe('0');
  });

  it('the experiences by where each stands - the company roles apart - and a feedback to give opens its form', async () => {
    const add = async (cadetId: number, role: string, startDate: string, endDate: string) => (await ok(c.cmd.post('/api/experiences', { cadetId, role, startDate, endDate, mentorId: c.ids.s1 }))) as unknown;
    await add(noa, 'מ"מ', '2026-09-20', '2026-09-21');
    await add(gal, 'מ"מ', '2026-09-30', '2026-10-02');
    await add(dan, 'מ"כ', '2026-10-05', '2026-10-06');
    await add(dan, 'מ"כ', '2026-10-25', '2026-10-26'); // further than a week
    await add(tal, 'קב"ט', '2026-09-20', '2026-09-22');
    const s = await status('experiences');
    expect(s.value).toBe('1');
    expect(s.groups.map((g) => [g.label, g.rows.map((r) => r.name)])).toEqual([
      ['מחכות למשוב', ['נועה ברק']],
      ['פעילות עכשיו', ['גל ברק']],
      ['מתחילות בשבוע הקרוב', ['דן ברק']],
    ]);
    expect(s.groups[0].rows[0]).toMatchObject({ detail: 'מ"מ · 20.9-21.9 · חונך: מפק"צ 1', link: expect.stringMatching(/^\/experiences\?feedback=\d+$/) });
    // whoever does not give the feedback is not sent to its form
    expect((await status('experiences', '', c.s3)).groups[0].rows[0].link).toBe(`/cadets/${noa}`);
    expect((await status('company')).groups.map((g) => g.rows.map((r) => r.name))).toEqual([['טל ברק']]);
  });

  it("the company commander's talks and the staff's tracking: who is still without, of the whole course or of a team", async () => {
    await ok(c.cmd.put(`/api/staff-checks/${noa}/company_talk`, { done: true }));
    await ok(c.cmd.put(`/api/staff-checks/${noa}/opening_talk`, { done: true }));
    const talks = await status('talks');
    expect(talks.value).toBe('1/4');
    expect(talks.groups.map((g) => [g.label, g.rows.length, !!g.folded])).toEqual([
      ['טרם התקיימה', 3, false],
      ['התקיימה', 1, true],
    ]);
    const table = await status('checks', `&team=${team}`);
    expect(table.groups).toHaveLength(STAFF_CHECK_ITEMS.length - 1);
    expect(table.groups[0]).toMatchObject({ label: 'שיחת פתיחה', count: '1/2', rows: [{ name: 'דן ברק' }] });
    expect(said(await status('checks', `&team=${team}&item=opening_talk`))).toEqual(['טרם: דן ברק', expect.stringMatching(/^בוצע: נועה ברק \(1\.10/)]);
  });

  it('each number is the number of the control panel, for the course and for a team', async () => {
    await ok(c.cmd.post('/api/cadet-absences', { cadetId: noa, startDate: '2026-09-30', endDate: '2026-10-02', kind: 'g' }));
    await ok(c.cmd.post('/api/cadet-absences', { cadetId: noa, startDate: '2026-10-01', endDate: '2026-10-01', kind: 'other', note: 'תור' }));
    await ok(c.cmd.post(`/api/cadets/${gal}/exemptions`, { subject: 'ריצה' }));
    for (const id of [noa, noa, gal]) await note(id, 'איחור');
    await standing(dan, 'watch');
    await ok(c.cmd.put(`/api/staff-checks/${noa}/opening_talk`, { done: true }));
    const { cadets: p, teams } = (await ok(c.cmd.get('/api/panel'))) as unknown as PanelData;
    const value = async (k: CadetStatusKey, more = '') => (await status(k, more)).value;
    expect(await value('away')).toBe(String(p.away.length));
    expect(await value('exempt')).toBe(String(p.exempt));
    expect(await value('standing')).toBe(`${p.risk} / ${p.watch}`);
    expect(await value('committees')).toBe(String(p.committees.length));
    expect(await value('nearLimit')).toBe(String(p.nearLimit.length));
    expect(await value('noteTalks')).toBe(String(p.noteTalks));
    expect(await value('discipline')).toBe(String(p.week.events));
    expect(await value('talks')).toBe(`${p.talks.done}/${p.talks.total}`);
    for (const t of teams) {
      const of = `&team=${t.id ?? 0}`;
      expect(await value('away', of)).toBe(String(t.away));
      expect(await value('notes', of)).toBe(String(t.notes));
      expect(await value('checks', of)).toBe(`${t.checks.done}/${t.checks.total}`);
    }
  });

  it("the staff: what is the whole staff's, and of the files - their own cadets' alone", async () => {
    for (const id of [noa, gal]) await note(id, 'איחור');
    await standing(gal, 'risk');
    await ok(c.cmd.post(`/api/evaluations/${gal}/committees`, { kind: 'ועדת הדחה', reason: 'קושי' }));
    const KEYS = 'away,exempt,standing,committees,notes,noteTalks,discipline,talks';
    const of = async (a: Agent) => (await ok(a.get(`/api/cadet-status?keys=${KEYS}`))) as unknown as CadetStatusView[];
    const own = await of(c.s1);
    expect(own.map((s) => s.key)).toEqual(KEYS.split(','));
    expect(JSON.stringify(own.filter((s) => s.key !== 'talks'))).not.toContain('גל ברק');
    expect(own.find((s) => s.key === 'notes')!.value).toBe('1');
    expect((await of(c.s2)).find((s) => s.key === 'standing')!.value).toBe('1 / 0');
    // no cadets of their own: nothing of the files, not even an empty line
    expect((await of(c.s3)).map((s) => s.key)).toEqual(['away', 'exempt', 'talks']);
  });

  it('asks for statuses there are', async () => {
    expect((await c.cmd.get('/api/cadet-status')).status).toBe(400);
    expect((await c.cmd.get('/api/cadet-status?keys=away,nothing')).status).toBe(400);
    expect((await c.cmd.get('/api/cadet-status?keys=checks&item=nothing')).status).toBe(400);
    expect((await c.cmd.get('/api/cadet-status?keys=away&from=1.10')).status).toBe(400);
  });
});
