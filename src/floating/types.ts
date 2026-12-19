/**
 * The host contract for the floating assistant.
 *
 * The native overlay only sends events to JavaScript. All answers, speech and
 * app navigation go through this interface, so BD-ai can replace the adapter
 * without touching the overlay UI.
 */

export type FloatingThemeMode = 'dark' | 'light';

export interface FloatingPlaybackProgress {
  elapsedSec: number;
  durationSec: number;
  playing: boolean;
}

export type FloatingAskChunkListener = (chunk: string) => void;
export type FloatingPlaybackListener = (progress: FloatingPlaybackProgress) => void;

export type FloatingChatRole = 'user' | 'assistant' | 'system';
export interface FloatingChatMessage {
  role: FloatingChatRole;
  content: string;
}

/** One stored chat turn (no system messages). */
export interface FloatingConversationMessage extends FloatingChatMessage {
  id: string;
  createdAt: number;
  role: 'user' | 'assistant';
}

/** A local note saved with "Remember" or from the app. */
export interface FloatingNote {
  id: string;
  text: string;
  createdAt: number;
}

/** Visual state shown on the floating bubble. */
export type FloatingBubbleState =
  | 'idle'
  | 'thinking'
  | 'speaking'
  | 'reading'
  | 'searching';

export interface FloatingAskContext {
  /** Previous conversation turns, oldest first. Does not include the new prompt. */
  history: FloatingChatMessage[];
  /** Persona plus saved notes, already composed. Empty string means none. */
  systemPrompt: string;
}

export interface FloatingHostAdapter {
  /**
   * Answer one prompt.
   * BD-AI MERGE HOOK: replace with capabilityRouter.ts / providerStore.ts.
   */
  onAsk(
    prompt: string,
    onChunk?: FloatingAskChunkListener,
    context?: FloatingAskContext,
  ): Promise<string>;

  /**
   * Speak text and report playback progress.
   * BD-AI MERGE HOOK: replace with kokoroTts.ts (af_bella default,
   * af_nicole removed, zero Android system TTS fallback).
   */
  onSpeak(text: string, onProgress?: FloatingPlaybackListener): Promise<void>;

  /** Stop current speech and any active generation. */
  onStop(): void;

  /** Stop only the active chat request, if any. */
  onStopAsk?(): void;

  /** Stop only speech, if any (leaves generation untouched). */
  onStopSpeak?(): void;

  /** Close requested from the overlay (header X, dismiss drop, notification Close). */
  onClose(): void;

  /** "Open App" button pressed in the overlay. */
  onOpenMainApp(): void;
}

/** Status returned by the native module. */
export interface FloatingOverlayStatus {
  overlayPermission: boolean;
  notificationPermission: boolean;
  notificationsRuntimeRequired: boolean;
  audioPermission: boolean;
  overlayRunning: boolean;
  sdkInt: number;
  /** True when the optional screen reader accessibility service is on. */
  accessibilityEnabled: boolean;
  /** True when a private custom bubble image exists on this phone. */
  customBubbleImage: boolean;
}
