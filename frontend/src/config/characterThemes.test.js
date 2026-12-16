import { describe, expect, it } from 'vitest';
import {
  CHARACTER_ATMOSPHERES,
  CHARACTER_THEMES,
  DEFAULT_ATMOSPHERE,
  DEFAULT_THEME,
  atmosphereToCssVars,
  getCharacterAtmosphere,
  getCharacterTheme,
  themeToCssVars,
} from '@/config/characterThemes';

describe('character atmosphere config', () => {
  it('defines an independent atmosphere for every themed character', () => {
    Object.keys(CHARACTER_THEMES).forEach((id) => {
      const atmosphere = CHARACTER_ATMOSPHERES[id];
      expect(atmosphere, id).toBeTruthy();
      expect(atmosphere.bg, id).toHaveLength(3);
      expect(atmosphere.light, id).toHaveLength(2);
    });
  });

  it('keeps the three atmospheres visually distinct', () => {
    const bgs = Object.keys(CHARACTER_THEMES).map((id) => CHARACTER_ATMOSPHERES[id].bg[1]);
    expect(new Set(bgs).size).toBe(bgs.length);
  });

  it('falls back to the default atmosphere for unknown ids', () => {
    expect(getCharacterAtmosphere('unknown')).toBe(DEFAULT_ATMOSPHERE);
    expect(getCharacterAtmosphere(undefined)).toBe(DEFAULT_ATMOSPHERE);
    expect(getCharacterAtmosphere('zhixia')).toBe(CHARACTER_ATMOSPHERES.zhixia);
  });

  it('maps atmosphere fields to css variables', () => {
    expect(atmosphereToCssVars(CHARACTER_ATMOSPHERES.baiye)).toEqual({
      '--atmo-bg-1': CHARACTER_ATMOSPHERES.baiye.bg[0],
      '--atmo-bg-2': CHARACTER_ATMOSPHERES.baiye.bg[1],
      '--atmo-bg-3': CHARACTER_ATMOSPHERES.baiye.bg[2],
      '--atmo-light-1': CHARACTER_ATMOSPHERES.baiye.light[0],
      '--atmo-light-2': CHARACTER_ATMOSPHERES.baiye.light[1],
    });
  });

  it('falls back to default atmosphere vars for missing input', () => {
    expect(atmosphereToCssVars(null)).toEqual(atmosphereToCssVars(DEFAULT_ATMOSPHERE));
  });
});

describe('character theme config', () => {
  it('keeps existing theme behaviour intact', () => {
    expect(getCharacterTheme('zhixia')).toBe(CHARACTER_THEMES.zhixia);
    expect(getCharacterTheme('unknown')).toBe(DEFAULT_THEME);
    expect(themeToCssVars(CHARACTER_THEMES.zhixia)['--accent']).toBe(CHARACTER_THEMES.zhixia.accent);
  });
});
