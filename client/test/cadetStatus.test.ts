import { describe, expect, it } from 'vitest';
import type { CadetStatusView } from '@shared/cadetStatus';
import { asGroups, statusUrl } from '../src/components/CadetStatus';

const row = (id: string, name: string, detail = '') => ({ id, cadetId: 1, name, teamName: 'צוות 1', detail, link: '/cadets/1' });

describe("the cadets' statuses", () => {
  it('asks for a team, its days or a square only when there is one - the cadets of no team too', () => {
    expect(statusUrl({ keys: ['away', 'exempt'] })).toBe('/api/cadet-status?keys=away%2Cexempt');
    expect(statusUrl({ keys: ['away'], team: 0, from: undefined })).toBe('/api/cadet-status?keys=away&team=0');
  });

  it('a whole team in one window: each status is a category, and its own category opens the words', () => {
    const list: CadetStatusView[] = [
      { key: 'away', light: 'orange', value: '2', n: 2, groups: [{ label: 'ב׳', light: 'orange', rows: [row('a1', 'נועה ברק', '1.10 · יום אחד')] }, { label: 'ג׳', light: 'orange', rows: [row('a2', 'דן לוי', '1.10 · יום אחד')] }] },
      { key: 'exempt', light: 'gray', value: '0', n: 0, groups: [] },
      { key: 'standing', light: 'red', value: '1 / 0', n: 1, groups: [{ label: 'בסיכון', light: 'red', rows: [row('s1', 'נועה ברק')] }] },
    ];
    expect(asGroups(list).map((g) => [g.label, g.light, g.rows.map((r) => `${r.name}: ${r.detail}`)])).toEqual([
      ['נעדרים', 'orange', ['נועה ברק: ב׳ · 1.10 · יום אחד', 'דן לוי: ג׳ · 1.10 · יום אחד']],
      ['בסיכון / במעקב', 'red', ['נועה ברק: בסיכון']],
    ]);
  });
});
