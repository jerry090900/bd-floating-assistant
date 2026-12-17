/**
 * The tiny host contract for the floating assistant.
 *
 * The native overlay only sends events to JavaScript. All answers, speech and
 * app navigation go through this interface, so BD-ai can replace the mock
 * adapter without touching the overlay UI.
 */

export type FloatingThemeMode = 'dark' | 'light';

export interface FloatingPlaybackProgress {
  elapsedSec: number;
  durationSec: number;
  playing: boolean;
}

export type FloatingAskChunkListener = (chunk: string) => void;
export type FloatingPlaybackListener = (progress: FloatingPlaybackProgress) => void;

export interface FloatingHostAdapter {
  /**
   * Answer one prompt.
   * BD-AI MERGE HOOK: replace with capabilityRouter.ts / providerStore.ts.
   */
  onAsk(prompt: string, onChunk?: FloatingAskChunkListener): Promise<string>;

  /**
   * Speak text and report playback progress.
   * BD-AI MERGE HOOK: replace with kokoroTts.ts (af_bella default,
   * af_nicole removed, zero Android system TTS fallback).
   */
  onSpeak(text: string, onProgress?: FloatingPlaybackListener): Promise<void>;

  /**
   * Stop current speech / playback.
   * BD-AI MERGE HOOK: replace with ttsPlayerStore.ts.
   */
  onStop(): void;

  /** Close requested from the overlay (header X, dismiss drop, notification Stop). */
  onClose(): void;

  /** "Open App" button pressed in the overlay. */
  onOpenMainApp(): void;
}

/** Status returned by the native module. */
export interface FloatingOverlayStatus {
  overlayPermission: boolean;
  notificationPermission: boolean;
  notificationsRuntimeRequired: boolean;
  overlayRunning: boolean;
  sdkInt: number;
}
