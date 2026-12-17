import { describe, expect, it } from 'vitest';
import { broadName } from '../../shared/experiences';

describe('a broad experience by the list’s name', () => {
  it('reads the takpatz’s words without quotes, with a team’s letter or "רוחב" - else keeps them', () => {
    expect(broadName('סמפ א')).toBe('ס\' מ"פ');
    expect(broadName('קבט א')).toBe('קב"ט');
    expect(broadName('קהד')).toBe('קה"ד');
    expect(broadName('רוחב - קחום 2')).toBe('קחו"ם');
    expect(broadName('ס\' מ"פ')).toBe('ס\' מ"פ');
    expect(broadName('א. סימולציות')).toBe('א. סימולציות');
    expect(broadName('תפקידן רוחב X')).toBe('תפקידן רוחב X');
  });
});
