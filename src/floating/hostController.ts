import {
  addFloatingEventListener,
  FLOATING_EVENTS,
  FloatingAskEvent,
  FloatingSpeakEvent,
  floatingBridge,
} from './bridge';
import { createMockAdapter, MockFloatingAdapter } from './mockAdapter';
import { useFloatingStore } from './floatingStore';
import type { FloatingHostAdapter } from './types';

/**
 * BD-AI MERGE HOOK — host adapter.
 *
 * In this standalone app the adapter is the mock. When you copy this module
 * into BD-ai, replace these methods:
 *
 *   onAsk  -> capabilityRouter.ts / providerStore.ts
 *   onSpeak -> kokoroTts.ts (af_bella default; af_nicole removed;
 *              zero Android system TTS fallback)
 *   onStop -> ttsPlayerStore.ts
 *   onClose / onOpenMainApp -> BD-ai navigation + cleanup
 */
export function createBdAiAdapter(): FloatingHostAdapter {
  return createMockAdapter();
}

export interface FloatingHostConnection {
  adapter: FloatingHostAdapter;
  disconnect(): void;
}

/** Connect the native overlay events to the host adapter. */
export function connectFloatingHost(
  adapter: FloatingHostAdapter = createBdAiAdapter(),
): FloatingHostConnection {
  const store = useFloatingStore;
  const subscriptions: Array<{ remove(): void }> = [];
  let speakingRequestId: string | null = null;
  let activeAskId: string | null = null;
  let speaking = false;

  const isSpeakingNow = (): boolean => {
    const maybeMock = adapter as Partial<MockFloatingAdapter>;
    return (
      speaking ||
      (typeof maybeMock.isSpeaking === 'function' && maybeMock.isSpeaking())
    );
  };

  const startSpeaking = (requestId: string, text: string): void => {
    const trimmed = text.trim();
    if (!trimmed) {
      return;
    }
    speaking = true;
    speakingRequestId = requestId;
    store.getState().setThinking(false);
    Promise.resolve()
      .then(() =>
        adapter.onSpeak(trimmed, progress => {
          if (speakingRequestId !== requestId) {
            return;
          }
          store.getState().setPlayback(progress);
          floatingBridge.sendPlayback(requestId, progress);
        }),
      )
      .then(() => {
        if (speakingRequestId === requestId) {
          speaking = false;
          speakingRequestId = null;
          floatingBridge.sendPlaybackStopped(requestId);
        }
      })
      .catch(error => {
        if (speakingRequestId === requestId) {
          speaking = false;
          speakingRequestId = null;
          floatingBridge.sendPlaybackStopped(requestId);
        }
        store.getState().setStatusMessage(
          `Speech failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      });
  };

  const stopSpeaking = (): void => {
    const requestId = speakingRequestId ?? activeAskId ?? '';
    adapter.onStop();
    speaking = false;
    speakingRequestId = null;
    const playback = store.getState().playback;
    store.getState().setPlayback({ ...playback, playing: false });
    floatingBridge.sendPlaybackStopped(requestId);
  };

  subscriptions.push(
    addFloatingEventListener<FloatingAskEvent>(
      FLOATING_EVENTS.ask,
      event => {
        const requestId = event?.requestId ?? '';
        const prompt = event?.prompt ?? '';
        activeAskId = requestId;
        store.getState().setThinking(true);
        store.getState().setStatusMessage('Answering your question…');
        Promise.resolve()
          .then(() => adapter.onAsk(prompt))
          .then(reply => {
            if (activeAskId !== requestId) {
              return;
            }
            store.getState().setReply(reply);
            store.getState().setStatusMessage('Reply ready.');
            store.getState().setPlayback({
              elapsedSec: 0,
              durationSec: 0,
              playing: false,
            });
            floatingBridge.sendReply(requestId, reply);
          })
          .catch(error => {
            if (activeAskId !== requestId) {
              return;
            }
            const message =
              error instanceof Error ? error.message : 'Unknown error';
            store.getState().setThinking(false);
            store.getState().setStatusMessage(`Could not answer: ${message}`);
            floatingBridge.sendAskFailed(
              requestId,
              `Could not get a reply: ${message}`,
            );
          });
      },
    ),
  );

  subscriptions.push(
    addFloatingEventListener<FloatingSpeakEvent>(
      FLOATING_EVENTS.toggleSpeak,
      event => {
        const requestId = event?.requestId ?? '';
        if (isSpeakingNow()) {
          stopSpeaking();
          return;
        }
        startSpeaking(requestId, event?.text ?? '');
      },
    ),
  );

  subscriptions.push(
    addFloatingEventListener<FloatingSpeakEvent>(
      FLOATING_EVENTS.speak,
      event => {
        const requestId = event?.requestId ?? '';
        if (isSpeakingNow()) {
          adapter.onStop();
          speaking = false;
          speakingRequestId = null;
        }
        startSpeaking(requestId, event?.text ?? '');
      },
    ),
  );

  subscriptions.push(
    addFloatingEventListener<Record<string, never>>(
      FLOATING_EVENTS.stop,
      () => {
        stopSpeaking();
      },
    ),
  );

  subscriptions.push(
    addFloatingEventListener<Record<string, never>>(
      FLOATING_EVENTS.close,
      () => {
        adapter.onStop();
        speaking = false;
        speakingRequestId = null;
        activeAskId = null;
        store.getState().resetConversation();
        store.getState().setStatusMessage('Floating assistant stopped.');
        adapter.onClose();
      },
    ),
  );

  subscriptions.push(
    addFloatingEventListener<Record<string, never>>(
      FLOATING_EVENTS.openApp,
      () => {
        adapter.onOpenMainApp();
      },
    ),
  );

  return {
    adapter,
    disconnect(): void {
      subscriptions.forEach(subscription => subscription.remove());
      adapter.onStop();
    },
  };
}
