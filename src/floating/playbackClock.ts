/**
 * Pure playback clock helpers. The mock adapter uses these, and Jest tests
 * cover the timer/progress transitions without real timers.
 */
export interface PlaybackClockState {
  elapsedMs: number;
  durationMs: number;
  playing: boolean;
}

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

/** Rough reading duration for mock speech: 420 ms per word, 3 s to 120 s. */
export function computePlaybackDurationMs(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) {
    return 0;
  }
  const words = trimmed.split(/\s+/).length;
  return Math.round(clampNumber(words * 420, 3000, 120000));
}

export function createPlaybackClock(text: string): PlaybackClockState {
  const durationMs = computePlaybackDurationMs(text);
  return { elapsedMs: 0, durationMs, playing: durationMs > 0 };
}

export function advancePlayback(
  state: PlaybackClockState,
  deltaMs: number,
): PlaybackClockState {
  const safeDelta = Number.isFinite(deltaMs) ? Math.max(0, deltaMs) : 0;
  if (!state.playing || state.durationMs <= 0) {
    return state;
  }
  const elapsedMs = clampNumber(
    state.elapsedMs + safeDelta,
    0,
    state.durationMs,
  );
  return {
    ...state,
    elapsedMs,
    playing: elapsedMs < state.durationMs,
  };
}

export function stopPlayback(state: PlaybackClockState): PlaybackClockState {
  return { ...state, playing: false };
}

/** 0 to 1 fraction for the slim bottom progress bar. */
export function playbackProgress(state: PlaybackClockState): number {
  if (state.durationMs <= 0) {
    return 1;
  }
  return clampNumber(state.elapsedMs / state.durationMs, 0, 1);
}

/** Format seconds as m:ss (always clamped at zero, floored). */
export function formatPlaybackTime(seconds: number): string {
  const safeSeconds = Number.isFinite(seconds) ? seconds : 0;
  const totalSeconds = Math.floor(clampNumber(safeSeconds, 0, 359999));
  const minutes = Math.floor(totalSeconds / 60);
  const remainder = totalSeconds % 60;
  return `${minutes}:${remainder.toString().padStart(2, '0')}`;
}
