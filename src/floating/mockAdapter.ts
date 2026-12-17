import {
  advancePlayback,
  createPlaybackClock,
  PlaybackClockState,
  stopPlayback,
} from './playbackClock';
import type {
  FloatingHostAdapter,
  FloatingPlaybackListener,
  FloatingPlaybackProgress,
} from './types';

export interface MockAdapterOptions {
  replyDelayMs?: number;
  tickMs?: number;
  onLog?: (message: string) => void;
}

export interface MockFloatingAdapter extends FloatingHostAdapter {
  isSpeaking(): boolean;
}

const DEFAULT_REPLY_DELAY_MS = 650;
const DEFAULT_TICK_MS = 200;

function shorten(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, maxLength - 1).trimEnd()}…`;
}

/** Simple deterministic reply so tests and manual checks are predictable. */
export function buildMockReply(prompt: string): string {
  const clean = prompt.replace(/\s+/g, ' ').trim();
  if (!clean) {
    return 'Ask me anything. This is a mock reply from the standalone floating assistant.';
  }
  const lower = clean.toLowerCase();
  if (
    lower.includes('hello') ||
    lower.includes('hi ') ||
    lower === 'hi' ||
    lower.includes('hey')
  ) {
    return `Hello! I am the BD floating mock assistant. You said: "${shorten(
      clean,
      90,
    )}".`;
  }
  if (lower.includes('time')) {
    return `Mock reply: I do not read the clock yet. You asked about time in "${shorten(
      clean,
      90,
    )}".`;
  }
  return `Mock reply (not a real AI yet): you asked "${shorten(
    clean,
    120,
  )}". Merge the BD-ai host to get real answers.`;
}

/**
 * Standalone mock host:
 * - onAsk returns a simulated smart reply after a short delay.
 * - onSpeak runs a fake playback clock and reports m:ss progress.
 * - onStop cancels the timer cleanly.
 *
 * BD-AI MERGE HOOK: replace this whole adapter with `createBdAiAdapter()`
 * from `hostController.ts` (see MERGE_INTO_BD_AI.md).
 */
export function createMockAdapter(
  options: MockAdapterOptions = {},
): MockFloatingAdapter {
  const replyDelayMs = options.replyDelayMs ?? DEFAULT_REPLY_DELAY_MS;
  const tickMs = options.tickMs ?? DEFAULT_TICK_MS;
  const log = options.onLog ?? (() => {});

  let clock: PlaybackClockState | null = null;
  let interval: ReturnType<typeof setInterval> | null = null;
  let resolveSpeak: (() => void) | null = null;
  let progressListener: FloatingPlaybackListener | null = null;
  const pendingAsks = new Map<
    ReturnType<typeof setTimeout>,
    (reply: string) => void
  >();

  function emitProgress(): void {
    if (!clock || !progressListener) {
      return;
    }
    const progress: FloatingPlaybackProgress = {
      elapsedSec: clock.elapsedMs / 1000,
      durationSec: clock.durationMs / 1000,
      playing: clock.playing,
    };
    progressListener(progress);
  }

  function clearSpeakTimer(): void {
    if (interval !== null) {
      clearInterval(interval);
      interval = null;
    }
  }

  function finishSpeak(): void {
    clearSpeakTimer();
    const resolve = resolveSpeak;
    resolveSpeak = null;
    clock = null;
    progressListener = null;
    resolve?.();
  }

  function tick(): void {
    if (!clock) {
      finishSpeak();
      return;
    }
    clock = advancePlayback(clock, tickMs);
    const playing = clock.playing;
    const progress: FloatingPlaybackProgress = {
      elapsedSec: clock.elapsedMs / 1000,
      durationSec: clock.durationMs / 1000,
      playing,
    };
    progressListener?.(progress);
    if (!playing) {
      finishSpeak();
    }
  }

  return {
    onAsk(prompt, onChunk) {
      const reply = buildMockReply(prompt);
      log(`mock ask: ${shorten(prompt, 60)}`);
      return new Promise<string>(resolve => {
        const timer = setTimeout(() => {
          pendingAsks.delete(timer);
          onChunk?.(reply);
          resolve(reply);
        }, replyDelayMs);
        pendingAsks.set(timer, resolve);
      });
    },

    onSpeak(text, onProgress) {
      // Cancel any previous fake speech first.
      clearSpeakTimer();
      if (clock) {
        clock = stopPlayback(clock);
        const previous = resolveSpeak;
        resolveSpeak = null;
        previous?.();
      }
      const nextClock = createPlaybackClock(text);
      clock = nextClock;
      progressListener = onProgress ?? null;
      log(`mock speak: ${shorten(text, 60)}`);
      return new Promise<void>(resolve => {
        if (nextClock.durationMs <= 0) {
          clock = null;
          resolve();
          return;
        }
        resolveSpeak = resolve;
        emitProgress();
        interval = setInterval(tick, tickMs);
      });
    },

    onStop() {
      clearSpeakTimer();
      if (clock) {
        clock = stopPlayback(clock);
        emitProgress();
      }
      log('mock stop');
      const resolve = resolveSpeak;
      resolveSpeak = null;
      clock = null;
      progressListener = null;
      resolve?.();
    },

    onClose() {
      clearSpeakTimer();
      pendingAsks.forEach((resolve, timer) => {
        clearTimeout(timer);
        resolve('Closed.');
      });
      pendingAsks.clear();
      clock = null;
      progressListener = null;
      const resolve = resolveSpeak;
      resolveSpeak = null;
      resolve?.();
      log('mock close');
    },

    onOpenMainApp() {
      log('mock open main app');
    },

    isSpeaking() {
      return interval !== null && clock !== null && clock.playing;
    },
  };
}
