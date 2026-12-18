import {
  addFloatingEventListener,
  FLOATING_EVENTS,
  floatingBridge,
  isFloatingNativeAvailable,
} from './bridge';
import { sendChat } from './apiClient';
import {
  FloatingApiError,
  friendlyErrorMessage,
  shouldUseFallback,
} from './errors';
import { useFloatingStore } from './floatingStore';
import { createMockAdapter } from './mockAdapter';
import type { FloatingSettings } from './settings';
import { createNativeTransport, type ChatTransport } from './transport';
import type {
  FloatingAskContext,
  FloatingHostAdapter,
  FloatingPlaybackListener,
  FloatingPlaybackProgress,
} from './types';

export interface NativeAdapterOptions {
  transport?: ChatTransport;
  getSettings?: () => FloatingSettings;
  /** Optional backup provider, used on network error, timeout, 429 or 5xx. */
  getFallbackSettings?: () => FloatingSettings | null;
  /** Called when the backup provider takes over after a failure. */
  onFallback?: (primary: FloatingSettings, fallback: FloatingSettings) => void;
}

export interface NativeFloatingAdapter extends FloatingHostAdapter {
  isSpeaking(): boolean;
  isGenerating(): boolean;
}

interface SpeakSession {
  finish(error?: unknown): void;
}

/**
 * Real standalone adapter:
 * - onAsk streams from any OpenAI-compatible endpoint with the saved settings.
 * - onSpeak uses Android system TextToSpeech through the native module.
 * - onStop / onStopAsk / onStopSpeak abort generation and speech cleanly.
 */
export function createNativeAdapter(
  options: NativeAdapterOptions = {},
): NativeFloatingAdapter {
  const transport = options.transport ?? createNativeTransport();
  const getSettings =
    options.getSettings ?? (() => useFloatingStore.getState().settings);
  const fallbackMock = createMockAdapter({ replyDelayMs: 1, tickMs: 200 });

  let activeAbort: (() => void) | null = null;
  let speaking = false;
  let speakSession: SpeakSession | null = null;
  let speakCounter = 0;

  const abortActiveAsk = (): void => {
    const abort = activeAbort;
    activeAbort = null;
    abort?.();
  };

  const stopSpeaking = (): void => {
    const session = speakSession;
    speakSession = null;
    speaking = false;
    session?.finish();
    if (isFloatingNativeAvailable()) {
      try {
        floatingBridge.stopSpeaking();
      } catch {
        // Native module is not available.
      }
    } else {
      fallbackMock.onStop();
    }
  };

  const speakWithNative = (
    text: string,
    onProgress?: FloatingPlaybackListener,
  ): Promise<void> => {
    if (!isFloatingNativeAvailable()) {
      return fallbackMock.onSpeak(text, onProgress);
    }
    if (speakSession) {
      stopSpeaking();
    }
    const requestId = `speak-${Date.now()}-${++speakCounter}`;
    speaking = true;
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const localSubscriptions: Array<{ remove(): void }> = [];
      const cleanup = (): void => {
        localSubscriptions.forEach(subscription => subscription.remove());
        localSubscriptions.length = 0;
      };
      const session: SpeakSession = {
        finish(error?: unknown): void {
          if (settled) {
            return;
          }
          settled = true;
          cleanup();
          if (speakSession === session) {
            speakSession = null;
            speaking = false;
          }
          resolve();
          if (error) {
            reject(error);
          }
        },
      };
      speakSession = session;

      localSubscriptions.push(
        addFloatingEventListener<{
          requestId: string;
          elapsedSec: number;
          durationSec: number;
          playing: boolean;
        }>(FLOATING_EVENTS.speechProgress, event => {
          if (settled || event?.requestId !== requestId) {
            return;
          }
          const progress: FloatingPlaybackProgress = {
            elapsedSec: Number(event.elapsedSec) || 0,
            durationSec: Number(event.durationSec) || 0,
            playing: Boolean(event.playing),
          };
          onProgress?.(progress);
        }),
      );
      localSubscriptions.push(
        addFloatingEventListener<{ requestId: string }>(
          FLOATING_EVENTS.speechDone,
          event => {
            if (event?.requestId !== requestId) {
              return;
            }
            session.finish();
          },
        ),
      );
      localSubscriptions.push(
        addFloatingEventListener<{ requestId: string; message?: string }>(
          FLOATING_EVENTS.speechError,
          event => {
            if (event?.requestId !== requestId) {
              return;
            }
            session.finish(
              new FloatingApiError(
                'unknown',
                event?.message || 'Speech failed.',
              ),
            );
          },
        ),
      );

      try {
        floatingBridge.speakText(requestId, text);
      } catch (error) {
        session.finish(
          new FloatingApiError('unknown', friendlyErrorMessage(error)),
        );
      }
    });
  };

  return {
    async onAsk(prompt, onChunk, context?: FloatingAskContext) {
      abortActiveAsk();
      const runOnce = async (settings: FloatingSettings): Promise<string> => {
        let chunkCount = 0;
        const chat = sendChat({
          settings,
          history: context?.history ?? [],
          prompt,
          systemPrompt: context?.systemPrompt ?? '',
          transport,
          onDelta: delta => {
            chunkCount += 1;
            onChunk?.(delta);
          },
        });
        activeAbort = chat.abort;
        try {
          return await chat.promise;
        } catch (error) {
          if (error instanceof FloatingApiError && chunkCount === 0) {
            (error as FloatingApiError & { noChunks?: boolean }).noChunks =
              true;
          }
          throw error;
        } finally {
          if (activeAbort === chat.abort) {
            activeAbort = null;
          }
        }
      };

      const primary = getSettings();
      try {
        return await runOnce(primary);
      } catch (error) {
        const fallback = options.getFallbackSettings?.() ?? null;
        const canFallback =
          fallback !== null &&
          shouldUseFallback(error) &&
          (error as FloatingApiError & { noChunks?: boolean }).noChunks === true &&
          (fallback.baseUrl !== primary.baseUrl ||
            fallback.model !== primary.model ||
            fallback.protocol !== primary.protocol);
        if (!canFallback || fallback === null) {
          throw error;
        }
        options.onFallback?.(primary, fallback);
        return runOnce(fallback);
      }
    },

    onSpeak(text, onProgress) {
      return speakWithNative(text, onProgress);
    },

    onStop() {
      abortActiveAsk();
      stopSpeaking();
      if (!isFloatingNativeAvailable()) {
        fallbackMock.onStop();
      }
    },

    onStopAsk() {
      abortActiveAsk();
    },

    onStopSpeak() {
      stopSpeaking();
    },

    onClose() {
      abortActiveAsk();
      stopSpeaking();
      fallbackMock.onClose();
    },

    onOpenMainApp() {
      if (isFloatingNativeAvailable()) {
        try {
          floatingBridge.openMainApp();
        } catch {
          // Ignore navigation failures.
        }
      } else {
        fallbackMock.onOpenMainApp();
      }
    },

    isSpeaking() {
      return speaking;
    },

    isGenerating() {
      return activeAbort !== null;
    },
  };
}
