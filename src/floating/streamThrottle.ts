/**
 * Batch streamed token updates before they touch the store or the native
 * bridge. A model can send 100+ chunks per second; painting each one stalls
 * the JS frame and floods the bridge. The batcher keeps the newest text and
 * paints it at most once per `intervalMs` (60–80 ms feels live).
 *
 * Pure TypeScript with an injectable timer, so Jest can test it.
 */

export const STREAM_FLUSH_MS = 76;

export interface StreamBatcher {
  /** Give the newest full text. It paints now or on the next tick. */
  push(text: string): void;
  /** Paint the newest text at once (call this before the final reply). */
  flush(): void;
  /** Drop the timer and the pending text (stop, new chat, close). */
  cancel(): void;
}

export function createStreamBatcher(
  paint: (text: string) => void,
  intervalMs: number = STREAM_FLUSH_MS,
): StreamBatcher {
  let pending: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const paintPending = (): void => {
    clearTimer();
    if (pending === null) {
      return;
    }
    const text = pending;
    pending = null;
    paint(text);
  };

  return {
    push(text: string): void {
      pending = text;
      if (timer !== null) {
        return;
      }
      timer = setTimeout(paintPending, intervalMs);
    },
    flush(): void {
      paintPending();
    },
    cancel(): void {
      clearTimer();
      pending = null;
    },
  };
}
