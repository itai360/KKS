// What the course commander asked to have set in the takpatz, set once as the release goes up: cadets placed for
// good in the broad roles of a half, and someone of the staff given the running of every team's takpatz.
//
// The code is public and the people are not: a person is written here only as a keyed hash of their name. The key
// is the server's (KKS_ONCE_KEY) and is nowhere in the code; without it, or with another, nobody is matched and
// nothing is set. What was done is logged by role and team alone.

import { createHmac } from 'node:crypto';
import { nameKey } from '../../shared/search';
import { slotCategory, slotWeeks, type CatalogKind } from '../../shared/takpatz';
import type { Db } from './db';

/** a name (or a part of it) as it is written here */
export const nameMark = (key: string, name: string): string => createHmac('sha256', key).update(nameKey(name)).digest('hex').slice(0, 32);

export interface OncePlacement {
  half: 1 | 2;
  /** the role, as the catalog's broad roles of the half name it - with its half's letter or without */
  role: string;
  /** the team's number, as its name says it ("צוות 3") */
  team: number;
  /** the cadet: the marks of the full name - or of a last name only one of the team has */
  cadet: string[];
}

export interface OnceOrder {
  placements: OncePlacement[];
  /** who is to run the takpatz: the marks of a first name (in the account's name, or in its title beside the rank) */
  manager: string[];
}

/** the commander's request for the second half */
export const TAKPATZ_ORDER: OnceOrder = {
  placements: [
    { half: 2, role: 'קאח', team: 3, cadet: ['fc6ccd3c00fff61db7a5e01a127eb481', '0ee9001750641bd617b011d2c36c3f43'] },
    { half: 2, role: 'תרגיל סוף', team: 4, cadet: ['d8e51ab264c20f0d18148579d234e8b6', 'b5a55ad2a14328518f2bac36dc0f93d4', '610c79f5a840d8bde7fb755bca4370d0', '3416291285571eff0ae4fd9b68575edd', '31f25473063f347556476da3d059fefd', '52228749b8b7ae47caaf349bba99ce92'] },
  ],
  manager: ['d216e4520dddb80539728e16a45299d9'],
};

/** sets the order; what came of each line, without a name */
export function setOnce(d: Db, key: string, order: OnceOrder): string[] {
  const out: string[] = [];
  const now = new Date().toISOString();
  const by = d.get<{ id: number }>("SELECT id FROM users WHERE role = 'commander' AND active = 1 ORDER BY id LIMIT 1")?.id ?? null;
  const says = (name: string, words: string) => ` ${nameKey(name)} `.includes(` ${nameKey(words)} `);
  const teams = d.all<{ id: number; name: string }>('SELECT id, name FROM teams');
  for (const p of order.placements) {
    const say = (what: string) => out.push(`${p.role} / ${p.team}: ${what}`);
    const team = teams.filter((t) => (t.name.match(/\d+/g) ?? []).map(Number).includes(p.team));
    if (team.length !== 1) {
      say('no such team');
      continue;
    }
    const slot = d
      .all<{ id: number; half: number; kind: CatalogKind; name: string; week: number | null; weekTo: number | null }>("SELECT id, half, kind, name, week, week_to AS weekTo FROM takpatz_catalog WHERE kind = 'role' AND half = ?", p.half)
      .find((r) => says(r.name, p.role));
    if (!slot) {
      say('no such role');
      continue;
    }
    const cadets = d.all<{ id: number; first: string; last: string }>("SELECT id, first_name AS first, last_name AS last FROM cadets WHERE team_id = ? AND status = 'active'", team[0].id);
    const marked = (name: string) => p.cadet.includes(nameMark(key, name));
    const full = cadets.filter((c) => marked(`${c.first} ${c.last}`) || marked(`${c.last} ${c.first}`));
    const found = full.length ? full : cadets.filter((c) => marked(c.last));
    if (found.length !== 1) {
      say(found.length ? 'more than one cadet' : 'cadet not found');
      continue;
    }
    // a takpatz kept in a spreadsheet is changed there: here it would be gone at its next change
    if (d.get('SELECT 1 AS x FROM takpatz_sources WHERE team_id = ?', team[0].id)) {
      say('kept in a spreadsheet');
      continue;
    }
    const c = found[0];
    const there = d.all<{ id: number; cadet_id: number; status: string }>(
      "SELECT p.id, p.cadet_id, p.status FROM takpatz_placements p JOIN cadets c ON c.id = p.cadet_id WHERE c.team_id = ? AND p.catalog_id = ? AND p.board = 'main'",
      team[0].id,
      slot.id,
    );
    const mine = there.find((x) => x.cadet_id === c.id);
    if (mine?.status === 'final') {
      say('there already');
      continue;
    }
    // one final placement of the team in a role: another's is not replaced here
    const status = there.some((x) => x.status === 'final') ? 'planned' : 'final';
    const [from, to] = slotWeeks(slot);
    if (mine) d.run('UPDATE takpatz_placements SET status = ?, week_from = ?, week_to = ?, span = ?, updated_by = ?, updated_at = ? WHERE id = ?', status, from, to, from === null ? 1 : to! - from + 1, by, now, mine.id);
    else
      d.run(
        `INSERT INTO takpatz_placements(cadet_id, board, category, catalog_id, label, week_from, week_to, span, notes, status, slot_sort, created_by, created_at, updated_by, updated_at)
         VALUES (?, 'main', ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?)`,
        c.id,
        slotCategory(slot.kind),
        slot.id,
        slot.name,
        from,
        to,
        from === null ? 1 : to! - from + 1,
        status,
        there.length,
        by,
        now,
        by,
        now,
      );
    d.run(
      'INSERT INTO takpatz_history(team_id, cadet_id, actor_id, text, at) VALUES (?, ?, ?, ?, ?)',
      team[0].id,
      c.id,
      by,
      `${c.first} ${c.last}: שובץ ב"${slot.name}" (${status === 'final' ? 'שיבוץ סופי' : 'שיבוץ מתוכנן'})`,
      now,
    );
    say(status === 'final' ? 'placed' : 'planned beside another final one');
  }

  if (order.manager.length) {
    const words = (name: string) => nameKey(name).split(' ').filter(Boolean);
    const staff = d.all<{ id: number; name: string; title: string; role: string }>("SELECT id, display_name AS name, title, role FROM users WHERE active = 1 AND role <> 'commander'");
    const named = staff.filter((u) => words(`${u.name} ${u.title}`).some((w) => order.manager.includes(nameMark(key, w))));
    // two of one name, or an account by its position alone: the training officer
    const officer = (l: typeof staff) => l.filter((u) => words(`${u.name} ${u.title}`).some((w) => w.startsWith('קהד')));
    const found = named.length ? named : officer(staff);
    const one = found.length > 1 ? officer(found) : found;
    if (one.length !== 1) out.push(`takpatz manager: ${one.length || found.length ? 'more than one' : 'not found'}`);
    else if (one[0].role !== 'staff') out.push(`takpatz manager: the account is ${one[0].role}`);
    else {
      let ids: number[] = [];
      try {
        const v = JSON.parse(d.get<{ value: string }>("SELECT value FROM settings WHERE key = 'takpatzManagers'")?.value ?? '[]') as unknown;
        if (Array.isArray(v)) ids = v.filter((x): x is number => Number.isInteger(x));
      } catch {
        /* none */
      }
      d.run(
        "INSERT INTO settings(key, value) VALUES ('takpatzManagers', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        JSON.stringify([...new Set([...ids, one[0].id])]),
      );
      out.push(named.length ? 'takpatz manager: set' : 'takpatz manager: set, by the position');
    }
  }
  return out;
}
