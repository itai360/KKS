// Where each cadet is today: every active cadet once, by team, with what the message and the sheet say of them.

import { beforeEach, describe, expect, it } from 'vitest';
import { placesMessage, rosterMessage, rosterOf, type CadetPlaces } from '../../shared/cadetPlaces';
import { db } from '../src/db';
import { setup, type Ctx } from './helpers';

let c: Ctx;
const id: Record<string, number> = {};
const ok = async (r: PromiseLike<{ status: number; body: unknown }>) => {
  const res = await r;
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as Record<string, any>;
};
const places = async (as = c.cmd) => (await ok(as.get('/api/cadet-places'))) as unknown as CadetPlaces;
const away = (cadetId: number, startDate: string, endDate: string, kind: string, note = '') => ok(c.cmd.post('/api/cadet-absences', { cadetId, startDate, endDate, kind, note }));
const role = (cadetId: number, kind: 'role' | 'broad', name: string, start: string, end: string, status = 'planned') =>
  db().run("INSERT INTO experiences(cadet_id, kind, span, role, start_date, end_date, status, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '2026-09-01')", cadetId, kind, kind === 'broad' ? 'full' : null, name, start, end, status, c.ids.s1);

// today: Thursday 1.10.2026
beforeEach(async () => {
  c = await setup();
  const teams = (await ok(c.cmd.post('/api/teams', { name: 'צוות 1', commanderId: c.ids.s1 }))) as unknown as { id: number; name: string }[];
  const team = teams.find((t) => t.name === 'צוות 1')!.id;
  for (const [name, teamId] of [['אור', team], ['בר', team], ['גל', team], ['דן', team], ['הלל', null]] as const)
    id[name] = (await ok(c.cmd.post('/api/cadets', { firstName: name, lastName: 'ברק', personalNumber: '', teamId }))).cadet.id;
});

describe('where each cadet is', () => {
  it('absent, in a role, in a broad experience or with the team - each once, an absence before a role', async () => {
    await away(id['אור'], '2026-09-30', '2026-10-02', 'hatzach');
    role(id['אור'], 'role', 'סמל תורן', '2026-10-01', '2026-10-01');
    role(id['בר'], 'broad', 'קב"ט', '2026-09-01', '2026-11-30');
    role(id['בר'], 'role', 'סמל תורן', '2026-10-01', '2026-10-01');
    role(id['גל'], 'broad', 'קב"ט', '2026-09-01', '2026-11-30');
    await away(id['דן'], '2026-10-02', '2026-10-04', 'b');
    const p = await places();
    expect(p.day).toBe('2026-10-01');
    expect(p.teams.map((t) => [t.name, t.cadets.map((x) => `${x.name}: ${x.place} ${x.what} ${x.until}`)])).toEqual([
      ['צוות 1', ['אור ברק: away הצ״ח 2026-10-02', 'בר ברק: role סמל תורן 2026-10-01', 'גל ברק: broad קב"ט 2026-11-30', 'דן ברק: team  null']],
      ['ללא צוות', ['הלל ברק: team  null']],
    ]);
  });

  it('a role already given its feedback still counts on its days; one that ended and a cadet who left do not', async () => {
    role(id['אור'], 'role', 'סמל תורן', '2026-09-30', '2026-10-01', 'done');
    role(id['בר'], 'role', 'סמל תורן', '2026-09-28', '2026-09-30');
    await ok(c.cmd.patch(`/api/cadets/${id['הלל']}`, { status: 'dropped' }));
    const [team, ...rest] = (await places()).teams;
    expect(team.cadets.map((x) => x.place)).toEqual(['role', 'team', 'team', 'team']);
    expect(rest).toEqual([]);
  });

  it('the message names everyone, and the whole staff may have it', async () => {
    await away(id['אור'], '2026-09-30', '2026-10-02', 'other', 'אירוע משפחתי');
    role(id['בר'], 'role', 'סמל תורן', '2026-10-01', '2026-10-01');
    const text = placesMessage(await places(c.s3));
    expect(text.split('\n').slice(1)).toEqual([
      '5 צוערים: 1 נעדר, 1 בהתנסות, 3 עם הצוות',
      '',
      expect.stringMatching(/^\*צוות 1 - .+\* \(4\)$/),
      'נעדרים:',
      '- אור ברק - אחר - אירוע משפחתי, עד 2.10',
      'בהתנסות:',
      '- בר ברק - סמל תורן, עד היום',
      'עם הצוות:',
      '- גל ברק',
      '- דן ברק',
      '',
      '*ללא צוות* (1)',
      'עם הצוות:',
      '- הלל ברק',
    ]);
    expect(text.split('\n')[0]).toBe('*איפה כל צוער - יום חמישי 1.10*');
  });

  it('שבצ״ק: the absent by kind with the details and how long, and everyone else present - in an experience too', async () => {
    await away(id['אור'], '2026-09-30', '2026-10-02', 'hatzach');
    await away(id['בר'], '2026-10-01', '2026-10-01', 'b');
    await away(id['הלל'], '2026-09-28', '2026-10-04', 'other', 'אירוע משפחתי');
    // over yesterday, and only tomorrow
    await away(id['גל'], '2026-09-29', '2026-09-30', 'g');
    await away(id['דן'], '2026-10-02', '2026-10-04', 'g');
    role(id['גל'], 'role', 'סמל תורן', '2026-10-01', '2026-10-01');
    const p = await places(c.s3);
    expect(rosterMessage(p).split('\n')).toEqual([
      '*שבצ״ק - יום חמישי 1.10*',
      '5 צוערים: 2 נוכחים, 3 בחיסור',
      '',
      '*ב׳* (1)',
      '- בר ברק, צוות 1 - יום אחד, 1.10',
      '',
      '*הצ״ח* (1)',
      '- אור ברק, צוות 1 - 3 ימים, 30.9-2.10',
      '',
      '*אחר* (1)',
      '- הלל ברק, ללא צוות - אירוע משפחתי, 7 ימים, 28.9-4.10',
      '',
      '*נוכחים - צוות 1* (2)',
      '- גל ברק',
      '- דן ברק',
    ]);
  });

  it('שבצ״ק: two absences on the day are two lines of one absent cadet; one from before the kinds is under "אחר"', async () => {
    await away(id['אור'], '2026-09-30', '2026-10-01', 'g');
    await away(id['אור'], '2026-10-01', '2026-10-03', 'hatzach');
    db().run("INSERT INTO cadet_absences(cadet_id, start_date, end_date, kind, note, created_at) VALUES (?, '2026-10-01', '2026-10-01', NULL, 'מחלה', '2026-09-01')", id['בר']);
    const r = rosterOf(await places());
    expect(r.kinds.map((k) => [k.label, k.list.map((x) => x.cadet.name)])).toEqual([['ג׳', ['אור ברק']], ['הצ״ח', ['אור ברק']], ['אחר', ['בר ברק']]]);
    expect([r.total, r.absent]).toEqual([5, 2]);
  });
});
