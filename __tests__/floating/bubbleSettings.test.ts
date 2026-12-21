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
  test('defaults to 56 dp at full opacity', () => {
    expect(BUBBLE_SIZE_DEFAULT_DP).toBe(56);
    expect(BUBBLE_OPACITY_DEFAULT).toBe(1);
    expect(normalizeBubbleSettings(undefined)).toEqual(DEFAULT_BUBBLE_SETTINGS);
  });

  test('clamps size to 44-76 dp and opacity to 40-100 %', () => {
    expect(normalizeBubbleSettings({ sizeDp: 10 }).sizeDp).toBe(44);
    expect(normalizeBubbleSettings({ sizeDp: 500 }).sizeDp).toBe(76);
    expect(normalizeBubbleSettings({ opacity: 0.1 }).opacity).toBe(0.4);
    expect(normalizeBubbleSettings({ opacity: 9 }).opacity).toBe(1);
    expect(normalizeBubbleSettings({ sizeDp: 60.4, opacity: 0.803 }).sizeDp).toBe(60);
    expect(normalizeBubbleSettings({ opacity: 0.803 }).opacity).toBe(0.8);
  });

  test('survives a save and load round trip', () => {
    const saved = serializeBubbleSettings({ sizeDp: 64, opacity: 0.6 });
    expect(parseBubbleSettings(saved)).toEqual({ sizeDp: 64, opacity: 0.6 });
  });

  test('broken saved JSON falls back to the defaults', () => {
    expect(parseBubbleSettings('{not json')).toEqual(DEFAULT_BUBBLE_SETTINGS);
    expect(parseBubbleSettings('[]')).toEqual(DEFAULT_BUBBLE_SETTINGS);
    expect(parseBubbleSettings(null)).toEqual(DEFAULT_BUBBLE_SETTINGS);
  });

  test('labels match the slider choices', () => {
    expect(formatBubbleSize(56)).toBe('56 dp');
    expect(formatBubbleOpacity(0.8)).toBe('80%');
  });
});
