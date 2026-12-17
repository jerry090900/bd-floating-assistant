import {
  advancePlayback,
  clampNumber,
  computePlaybackDurationMs,
  createPlaybackClock,
  formatPlaybackTime,
  playbackProgress,
  stopPlayback,
} from '../../src/floating/playbackClock';

describe('playbackClock', () => {
  test('duration is zero for empty text and clamped for long text', () => {
    expect(computePlaybackDurationMs('   ')).toBe(0);
    expect(computePlaybackDurationMs('one')).toBe(3000);
    expect(computePlaybackDurationMs('one two')).toBe(3000);
    expect(computePlaybackDurationMs('word '.repeat(1000))).toBe(120000);
  });

  test('clock starts playing only when there is text', () => {
    expect(createPlaybackClock('')).toEqual({
      elapsedMs: 0,
      durationMs: 0,
      playing: false,
    });
    expect(createPlaybackClock('hello world')).toEqual({
      elapsedMs: 0,
      durationMs: 3000,
      playing: true,
    });
  });

  test('advancePlayback moves forward and clamps at the duration', () => {
    const start = createPlaybackClock('one two');
    const mid = advancePlayback(start, 1000);
    expect(mid.elapsedMs).toBe(1000);
    expect(mid.playing).toBe(true);
    expect(playbackProgress(mid)).toBeCloseTo(1 / 3, 5);

    const end = advancePlayback(mid, 999999);
    expect(end.elapsedMs).toBe(3000);
    expect(end.playing).toBe(false);
    expect(playbackProgress(end)).toBe(1);

    const afterEnd = advancePlayback(end, 500);
    expect(afterEnd).toBe(end);
  });

  test('negative and non-finite deltas do not move the clock', () => {
    const start = createPlaybackClock('one two');
    expect(advancePlayback(start, -500).elapsedMs).toBe(0);
    expect(advancePlayback(start, Number.NaN).elapsedMs).toBe(0);
    expect(advancePlayback(start, Number.POSITIVE_INFINITY).elapsedMs).toBe(0);
  });

  test('stopPlayback pauses without losing elapsed time', () => {
    const mid = advancePlayback(createPlaybackClock('one two three'), 500);
    const stopped = stopPlayback(mid);
    expect(stopped.playing).toBe(false);
    expect(stopped.elapsedMs).toBe(500);
    expect(advancePlayback(stopped, 1000)).toBe(stopped);
  });

  test('clampNumber handles normal values and bad numbers', () => {
    expect(clampNumber(5, 0, 10)).toBe(5);
    expect(clampNumber(-2, 0, 10)).toBe(0);
    expect(clampNumber(99, 0, 10)).toBe(10);
    expect(clampNumber(Number.NaN, 3, 10)).toBe(3);
  });

  test('formatPlaybackTime gives clean m:ss output', () => {
    expect(formatPlaybackTime(0)).toBe('0:00');
    expect(formatPlaybackTime(5)).toBe('0:05');
    expect(formatPlaybackTime(65.99)).toBe('1:05');
    expect(formatPlaybackTime(600)).toBe('10:00');
    expect(formatPlaybackTime(-10)).toBe('0:00');
    expect(formatPlaybackTime(Number.NaN)).toBe('0:00');
    expect(formatPlaybackTime(Number.POSITIVE_INFINITY)).toBe('0:00');
  });

  test('progress is 1 when there is no duration and clamped otherwise', () => {
    expect(
      playbackProgress({ elapsedMs: 0, durationMs: 0, playing: false }),
    ).toBe(1);
    expect(
      playbackProgress({ elapsedMs: 99999, durationMs: 1000, playing: false }),
    ).toBe(1);
    expect(
      playbackProgress({ elapsedMs: -50, durationMs: 1000, playing: true }),
    ).toBe(0);
  });
});
