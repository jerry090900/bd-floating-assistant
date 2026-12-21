import {
  BUBBLE_OPACITY_DEFAULT,
  BUBBLE_SIZE_DEFAULT_DP,
  DEFAULT_BUBBLE_SETTINGS,
  formatBubbleOpacity,
  formatBubbleSize,
  normalizeBubbleSettings,
  parseBubbleSettings,
  serializeBubbleSettings,
} from '../../src/floating/bubbleSettings';

describe('bubble size and opacity', () => {
  test('defaults to 84 dp at full opacity', () => {
    expect(BUBBLE_SIZE_DEFAULT_DP).toBe(84);
    expect(BUBBLE_OPACITY_DEFAULT).toBe(1);
    expect(normalizeBubbleSettings(undefined)).toEqual(DEFAULT_BUBBLE_SETTINGS);
  });

  test('clamps size to 64-120 dp and opacity to 40-100 %', () => {
    expect(normalizeBubbleSettings({ sizeDp: 10 }).sizeDp).toBe(64);
    expect(normalizeBubbleSettings({ sizeDp: 500 }).sizeDp).toBe(120);
    expect(normalizeBubbleSettings({ opacity: 0.1 }).opacity).toBe(0.4);
    expect(normalizeBubbleSettings({ opacity: 9 }).opacity).toBe(1);
    expect(normalizeBubbleSettings({ sizeDp: 72.4, opacity: 0.803 }).sizeDp).toBe(72);
    expect(normalizeBubbleSettings({ opacity: 0.803 }).opacity).toBe(0.8);
  });

  test('survives a save and load round trip', () => {
    const saved = serializeBubbleSettings({ sizeDp: 96, opacity: 0.6 });
    expect(parseBubbleSettings(saved)).toEqual({ sizeDp: 96, opacity: 0.6 });
  });

  test('broken saved JSON falls back to the defaults', () => {
    expect(parseBubbleSettings('{not json')).toEqual(DEFAULT_BUBBLE_SETTINGS);
    expect(parseBubbleSettings('[]')).toEqual(DEFAULT_BUBBLE_SETTINGS);
    expect(parseBubbleSettings(null)).toEqual(DEFAULT_BUBBLE_SETTINGS);
  });

  test('labels match the slider choices', () => {
    expect(formatBubbleSize(84)).toBe('84 dp');
    expect(formatBubbleOpacity(0.8)).toBe('80%');
  });
});
