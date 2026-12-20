import { clampPointToSafeArea, defaultEdgeGuardArea } from '../../src/floating/edgeGuard';
import {
  clip,
  firstLine,
  notificationTitle,
  stripMarkdown,
  UpdateThrottle,
} from '../../src/floating/notifyText';
import {
  FLOATING_COLORS_DARK,
  FLOATING_COLORS_LIGHT,
  contrastRatio,
} from '../../src/floating/tokens';

describe('notification and bubble polish', () => {
  test('strips Markdown marks from notification text', () => {
    const plain = stripMarkdown('## Title\n\n**Bold** and `code`\n- item');
    expect(plain).toContain('Title');
    expect(plain).toContain('Bold and code');
    expect(plain).toContain('• item');
    expect(plain).not.toContain('**');
  });

  test('notification title falls back and clips', () => {
    expect(notificationTitle('', 'BD Assistant')).toBe('BD Assistant');
    expect(notificationTitle('# Hello there', 'BD Assistant')).toBe('Hello there');
    expect(firstLine('**Ready** to help\nsecond')).toBe('Ready to help');
    expect(clip('a'.repeat(20), 10).length).toBeLessThanOrEqual(10);
  });

  test('throttles notification posts to one per 400 ms', () => {
    const throttle = new UpdateThrottle(0, 0, 400);
    expect(throttle.waitFor('a', 0)).toBe(0);
    throttle.posted('a', 0);
    expect(throttle.waitFor('a', 10)).toBeNull();
    expect(throttle.waitFor('b', 100)).toBe(300);
    expect(throttle.waitFor('b', 500)).toBe(0);
  });

  test('clamps touches away from the system gesture edges', () => {
    const area = defaultEdgeGuardArea(1080, 2400, 2.75);
    expect(area.side).toBe(66);
    expect(clampPointToSafeArea(0, 0, area)).toEqual({ x: 66, y: 66 });
    expect(clampPointToSafeArea(2000, 4000, area)).toEqual({
      x: 1013,
      y: 2400 - 1 - 66,
    });
  });

  test('keeps text tokens at WCAG AA contrast', () => {
    for (const colors of [FLOATING_COLORS_DARK, FLOATING_COLORS_LIGHT]) {
      expect(contrastRatio(colors.text, colors.surface)).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(colors.textSecondary, colors.surface),
      ).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(colors.textMuted, colors.surface)).toBeGreaterThanOrEqual(
        4.5,
      );
      expect('textPrimary' in colors).toBe(false);
    }
  });
});
