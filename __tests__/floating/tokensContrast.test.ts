import {
  contrastRatio,
  FLOATING_COLORS_DARK,
  FLOATING_COLORS_LIGHT,
  FLOATING_THEME_COLORS,
  getFloatingColors,
  relativeLuminance,
} from '../../src/floating/tokens';

const AA = 4.5;

describe('floating theme tokens', () => {
  test('match the exact BD-ai token names and base colors', () => {
    expect(FLOATING_COLORS_DARK.text).toBe('#F2F2F5');
    expect(FLOATING_COLORS_LIGHT.text).toBe('#0A0A0A');
    expect(FLOATING_COLORS_LIGHT.surface).toBe('#F7F7F8');
    expect(FLOATING_COLORS_DARK.surface).toBe('#17171A');
    expect(FLOATING_COLORS_LIGHT.primary).toBe('#445FEF');
    expect(FLOATING_COLORS_DARK.primary).toBe('#7D93FF');
    expect(FLOATING_COLORS_DARK.textMuted).toBe('#8E8E96');
    expect(FLOATING_COLORS_LIGHT.textMuted).toBe('#6B6B70');
    expect('textPrimary' in FLOATING_COLORS_DARK).toBe(false);
    expect('textPrimary' in FLOATING_COLORS_LIGHT).toBe(false);
    expect(getFloatingColors('dark')).toBe(FLOATING_THEME_COLORS.dark);
    expect(getFloatingColors('light')).toBe(FLOATING_THEME_COLORS.light);
  });

  test('relative luminance handles white and black', () => {
    expect(relativeLuminance('#FFFFFF')).toBeCloseTo(1, 5);
    expect(relativeLuminance('#000000')).toBeCloseTo(0, 5);
    expect(relativeLuminance('#FFF')).toBeCloseTo(1, 5);
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 5);
    expect(() => relativeLuminance('not-a-color')).toThrow();
  });

  const contrastCases: Array<
    [string, keyof typeof FLOATING_COLORS_DARK, 'surface' | 'background']
  > = [
    ['dark text on surface', 'text', 'surface'],
    ['dark text on background', 'text', 'background'],
    ['dark textMuted on surface', 'textMuted', 'surface'],
    ['dark textMuted on background', 'textMuted', 'background'],
    ['dark textSecondary on surface', 'textSecondary', 'surface'],
    ['light text on surface', 'text', 'surface'],
    ['light text on background', 'text', 'background'],
    ['light textMuted on surface', 'textMuted', 'surface'],
    ['light textMuted on background', 'textMuted', 'background'],
    ['light textSecondary on surface', 'textSecondary', 'surface'],
  ];

  test.each(contrastCases)(
    '%s meets WCAG AA (>= 4.5:1)',
    (_label, foregroundKey, backgroundKey) => {
      for (const colors of [FLOATING_COLORS_DARK, FLOATING_COLORS_LIGHT]) {
        const ratio = contrastRatio(
          colors[foregroundKey],
          colors[backgroundKey],
        );
        expect(ratio).toBeGreaterThanOrEqual(AA);
      }
    },
  );

  test.each([
    ['dark', FLOATING_COLORS_DARK],
    ['light', FLOATING_COLORS_LIGHT],
  ])('%s button and status colors meet WCAG AA', (_name, colors) => {
    const pairs: Array<[string, string]> = [
      [colors.onPrimary, colors.primary],
      [colors.onPrimary, colors.error],
      [colors.error, colors.surface],
      [colors.primary, colors.surface],
      [colors.success, colors.surface],
      [colors.text, colors.surfaceLight],
      [colors.textSecondary, colors.surfaceLight],
      [colors.textMuted, colors.surfaceLight],
      [colors.error, colors.surfaceLight],
    ];
    pairs.forEach(([foreground, background]) => {
      expect(contrastRatio(foreground, background)).toBeGreaterThanOrEqual(AA);
    });
  });
});
