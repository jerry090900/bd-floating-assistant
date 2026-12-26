import { DeviceEventEmitter, NativeModules } from 'react-native';
import type { MemoryInfo } from './memoryFormat';
import type {
  FloatingOverlayStatus,
  FloatingPlaybackProgress,
  FloatingThemeMode,
} from './types';

/**
 * Typed wrapper around the Kotlin `FloatingAssistantModule`.
 * Keep this file small: BD-ai should not need to edit it.
 */
export interface FloatingAssistantNativeModule {
  startOverlay(theme: FloatingThemeMode, modelLabel?: string): Promise<boolean>;
  stopOverlay(): Promise<boolean>;
  setTheme(theme: FloatingThemeMode): Promise<boolean>;
  getStatus(): Promise<FloatingOverlayStatus>;
  openOverlaySettings(): void;
  requestNotificationPermission(): Promise<boolean>;
  requestAudioPermission(): Promise<boolean>;
  openMainApp(): void;
  sendReply(requestId: string, reply: string): void;
  sendStreamChunk(requestId: string, text: string): void;
  sendPlayback(
    requestId: string,
    elapsedSec: number,
    durationSec: number,
    playing: boolean,
  ): void;
  sendPlaybackStopped(requestId: string): void;
  sendAskFailed(requestId: string, message: string): void;
  setBubbleState(state: string): void;
  performDailyAction(kind: string, argsJson?: string): void;
  setModelLabel(label: string): void;
  showStatus(message: string, isError: boolean): void;
  clearConversation(): void;
  submitPrompt(prompt: string): void;
  streamChat(
    requestId: string,
    url: string,
    apiKey: string,
    bodyJson: string,
    headersJson?: string,
  ): void;
  abortStream(requestId: string): void;
  speakText(requestId: string, text: string): void;
  stopSpeaking(): void;
  readSecureValue(key: string): Promise<string | null>;
  writeSecureValue(key: string, value: string): Promise<boolean>;
  readClipboard(): Promise<string | null>;
  writeClipboard(text: string): Promise<boolean>;
  openAccessibilitySettings(): void;
  pickBubbleImage(): Promise<boolean>;
  resetBubbleImage(): Promise<boolean>;
  savePersonaBackup(json: string): Promise<boolean>;
  openPersonaBackup(): Promise<string | null>;
  setScreenActionsEnabled(enabled: boolean): void;
  performScreenAction(kind: string, argsJson?: string): void;
  setWebSearchEnabled(enabled: boolean): void;
  setWebSearchMode(mode: string): void;
  setBubbleAppearance(sizeDp: number, opacity: number): void;
  setOverlayStyle(
    mode: string,
    sizeDp: number,
    opacity: number,
    edgeHeightDp: number,
    edgeOpacity: number,
  ): void;
  performPhonePlan(stepsJson: string): void;
  showModelChooser(requestId: string, modelsJson: string): void;
  prefillPrompt(prompt: string): void;
  getMemoryInfo(): Promise<MemoryInfo>;
  consumeSharedText(): Promise<string | null>;
  appendDebugLog(lines: string[]): void;
  clearDebugLog(): Promise<boolean>;
  shareDebugLogFile(): Promise<boolean>;
}

export const FLOATING_EVENTS = {
  // Native overlay -> JS host
  ask: 'FloatingAssistantAsk',
  speak: 'FloatingAssistantSpeak',
  toggleSpeak: 'FloatingAssistantToggleSpeak',
  stop: 'FloatingAssistantStop',
  close: 'FloatingAssistantClose',
  openApp: 'FloatingAssistantOpenApp',
  newChat: 'FloatingAssistantNewChat',
  paste: 'FloatingAssistantPaste',
  cycleModel: 'FloatingAssistantCycleModel',
  remember: 'FloatingAssistantRemember',
  streamChunk: 'FloatingAssistantStreamChunk',
  streamDone: 'FloatingAssistantStreamDone',
  streamError: 'FloatingAssistantStreamError',
  speechProgress: 'FloatingAssistantSpeechProgress',
  speechDone: 'FloatingAssistantSpeechDone',
  speechError: 'FloatingAssistantSpeechError',
  toggleWebSearch: 'FloatingAssistantToggleWebSearch',
  /** A text/plain share arrived while the app was open. */
  share: 'FloatingAssistantShare',
  voiceState: 'FloatingAssistantVoiceState',
  voiceResult: 'FloatingAssistantVoiceResult',
  voiceError: 'FloatingAssistantVoiceError',
  /** The card header asked for every model (remote + `.gguf`). */
  listModels: 'FloatingAssistantListModels',
  /** The user tapped one model in the card list. */
  pickModel: 'FloatingAssistantPickModel',
} as const;

export interface FloatingAskEvent {
  requestId: string;
  prompt: string;
  /** Optional compressed screen tree attached with the Read screen chip. */
  screenContext?: string;
}

export interface FloatingSpeakEvent {
  requestId: string;
  text: string;
}

export interface FloatingOpenAppEvent {
  /** Finished chat pairs from the overlay, so the app can show them. */
  transcript?: Array<{ prompt?: string; reply?: string }>;
}

export interface FloatingRememberEvent {
  prompt?: string;
  reply?: string;
}

export interface FloatingVoiceErrorEvent {
  requestId?: string;
  message?: string;
}

export interface FloatingListModelsEvent {
  requestId: string;
}

export interface FloatingPickModelEvent {
  /** `providerId::modelId`, as sent in the model list JSON. */
  id: string;
}

const FALLBACK_STATUS: FloatingOverlayStatus = {
  overlayPermission: false,
  notificationPermission: false,
  notificationsRuntimeRequired: false,
  audioPermission: false,
  overlayRunning: false,
  sdkInt: 0,
  accessibilityEnabled: false,
  customBubbleImage: false,
};

function getNative(): FloatingAssistantNativeModule | null {
  return (
    (NativeModules.FloatingAssistantModule as
      | FloatingAssistantNativeModule
      | undefined) ?? null
  );
}

export function isFloatingNativeAvailable(): boolean {
  return getNative() !== null;
}

function requireNative(): FloatingAssistantNativeModule {
  const native = getNative();
  if (!native) {
    throw new Error(
      'FloatingAssistantModule is not available. Rebuild the Android app.',
    );
  }
  return native;
}

export const floatingBridge = {
  startOverlay(theme: FloatingThemeMode, modelLabel?: string): Promise<boolean> {
    return requireNative().startOverlay(theme, modelLabel);
  },

  stopOverlay(): Promise<boolean> {
    return requireNative().stopOverlay();
  },

  setTheme(theme: FloatingThemeMode): Promise<boolean> {
    const native = getNative();
    if (!native) {
      return Promise.resolve(false);
    }
    return native.setTheme(theme);
  },

  async getStatus(): Promise<FloatingOverlayStatus> {
    const native = getNative();
    if (!native) {
      return FALLBACK_STATUS;
    }
    try {
      return await native.getStatus();
    } catch {
      return FALLBACK_STATUS;
    }
  },

  openOverlaySettings(): void {
    requireNative().openOverlaySettings();
  },

  requestNotificationPermission(): Promise<boolean> {
    return requireNative().requestNotificationPermission();
  },

  requestAudioPermission(): Promise<boolean> {
    const native = getNative();
    if (!native) {
      return Promise.resolve(false);
    }
    return native.requestAudioPermission();
  },

  openMainApp(): void {
    requireNative().openMainApp();
  },

  sendReply(requestId: string, reply: string): void {
    getNative()?.sendReply(requestId, reply);
  },

  sendStreamChunk(requestId: string, text: string): void {
    getNative()?.sendStreamChunk(requestId, text);
  },

  sendPlayback(requestId: string, progress: FloatingPlaybackProgress): void {
    getNative()?.sendPlayback(
      requestId,
      progress.elapsedSec,
      progress.durationSec,
      progress.playing,
    );
  },

  sendPlaybackStopped(requestId: string): void {
    getNative()?.sendPlaybackStopped(requestId);
  },

  sendAskFailed(requestId: string, message: string): void {
    getNative()?.sendAskFailed(requestId, message);
  },

  setBubbleState(state: string): void {
    getNative()?.setBubbleState(state);
  },

  /** Run one local daily intent (timer, alarm, reminder, link, draft). */
  performDailyAction(kind: string, argsJson?: string): void {
    getNative()?.performDailyAction(kind, argsJson ?? '{}');
  },

  setModelLabel(label: string): void {
    getNative()?.setModelLabel(label);
  },

  showStatus(message: string, isError: boolean): void {
    getNative()?.showStatus(message, isError);
  },

  clearConversation(): void {
    getNative()?.clearConversation();
  },

  submitPrompt(prompt: string): void {
    getNative()?.submitPrompt(prompt);
  },

  streamChat(
    requestId: string,
    url: string,
    apiKey: string,
    bodyJson: string,
    headersJson?: string,
  ): void {
    requireNative().streamChat(
      requestId,
      url,
      apiKey,
      bodyJson,
      headersJson ?? '{}',
    );
  },

  abortStream(requestId: string): void {
    getNative()?.abortStream(requestId);
  },

  speakText(requestId: string, text: string): void {
    requireNative().speakText(requestId, text);
  },

  stopSpeaking(): void {
    getNative()?.stopSpeaking();
  },

  async readSecureValue(key: string): Promise<string | null> {
    const native = getNative();
    if (!native) {
      return null;
    }
    try {
      const value = await native.readSecureValue(key);
      return typeof value === 'string' ? value : null;
    } catch {
      return null;
    }
  },

  async writeSecureValue(key: string, value: string): Promise<boolean> {
    const native = getNative();
    if (!native) {
      return false;
    }
    try {
      return await native.writeSecureValue(key, value);
    } catch {
      return false;
    }
  },

  async readClipboard(): Promise<string | null> {
    const native = getNative();
    if (!native) {
      return null;
    }
    try {
      const value = await native.readClipboard();
      return typeof value === 'string' ? value : null;
    } catch {
      return null;
    }
  },

  async writeClipboard(text: string): Promise<boolean> {
    const native = getNative();
    if (!native) {
      return false;
    }
    try {
      return await native.writeClipboard(text);
    } catch {
      return false;
    }
  },

  openAccessibilitySettings(): void {
    getNative()?.openAccessibilitySettings();
  },

  async pickBubbleImage(): Promise<boolean> {
    const native = getNative();
    if (!native) {
      return false;
    }
    try {
      return await native.pickBubbleImage();
    } catch {
      return false;
    }
  },

  async resetBubbleImage(): Promise<boolean> {
    const native = getNative();
    if (!native) {
      return false;
    }
    try {
      return await native.resetBubbleImage();
    } catch {
      return false;
    }
  },

  async savePersonaBackup(json: string): Promise<boolean> {
    const native = getNative();
    if (!native) {
      return false;
    }
    try {
      return await native.savePersonaBackup(json);
    } catch {
      return false;
    }
  },

  async openPersonaBackup(): Promise<string | null> {
    const native = getNative();
    if (!native) {
      return null;
    }
    try {
      const value = await native.openPersonaBackup();
      return typeof value === 'string' ? value : null;
    } catch {
      return null;
    }
  },

  setScreenActionsEnabled(enabled: boolean): void {
    getNative()?.setScreenActionsEnabled(enabled);
  },

  performScreenAction(kind: string, argsJson?: string): void {
    getNative()?.performScreenAction(kind, argsJson ?? '{}');
  },

  setWebSearchEnabled(enabled: boolean): void {
    getNative()?.setWebSearchEnabled(enabled);
  },

  setWebSearchMode(mode: string): void {
    getNative()?.setWebSearchMode(mode);
  },

  /** Apply the assistant bubble size (dp) and opacity (0.4 - 1) right away. */
  setBubbleAppearance(sizeDp: number, opacity: number): void {
    getNative()?.setBubbleAppearance(sizeDp, opacity);
  },

  /**
   * Show the overlay as a bubble, a right edge handle or the user's sprite,
   * with the matching size and opacity.
   */
  setOverlayStyle(
    mode: string,
    sizeDp: number,
    opacity: number,
    edgeHeightDp: number,
    edgeOpacity: number,
  ): void {
    getNative()?.setOverlayStyle(
      mode,
      sizeDp,
      opacity,
      edgeHeightDp,
      edgeOpacity,
    );
  },

  /** Run a bounded multi-step phone plan in the overlay. */
  performPhonePlan(stepsJson: string): void {
    getNative()?.performPhonePlan(stepsJson);
  },

  /** Fill the card model sheet with remote and local `.gguf` models. */
  showModelChooser(requestId: string, modelsJson: string): void {
    getNative()?.showModelChooser(requestId, modelsJson);
  },

  /** Open the floating card with the text typed in, without sending it. */
  prefillPrompt(prompt: string): void {
    getNative()?.prefillPrompt(prompt);
  },

  async getMemoryInfo(): Promise<MemoryInfo> {
    const native = getNative();
    if (!native) {
      return { totalRamMb: 0, availRamMb: 0, lowMemory: false };
    }
    try {
      return await native.getMemoryInfo();
    } catch {
      return { totalRamMb: 0, availRamMb: 0, lowMemory: false };
    }
  },

  /** Mirror log lines into `filesDir/floating-debug.log` (Kotlin buffer). */
  appendDebugLog(lines: string[]): void {
    if (lines.length === 0) {
      return;
    }
    getNative()?.appendDebugLog(lines);
  },

  /** Clear the native log buffer and empty the log file. */
  async clearDebugLog(): Promise<boolean> {
    const native = getNative();
    if (!native) {
      return false;
    }
    try {
      return await native.clearDebugLog();
    } catch {
      return false;
    }
  },

  /** Share `floating-debug.log` through the Android share sheet. */
  async shareDebugLogFile(): Promise<boolean> {
    const native = getNative();
    if (!native) {
      return false;
    }
    try {
      return await native.shareDebugLogFile();
    } catch {
      return false;
    }
  },

  /** Read and clear the last ACTION_SEND text. */
  async consumeSharedText(): Promise<string | null> {
    const native = getNative();
    if (!native) {
      return null;
    }
    try {
      const value = await native.consumeSharedText();
      return typeof value === 'string' && value.trim() ? value : null;
    } catch {
      return null;
    }
  },
};

export function addFloatingEventListener<T>(
  eventName: string,
  handler: (event: T) => void,
): { remove(): void } {
  const subscription = DeviceEventEmitter.addListener(eventName, handler);
  return {
    remove(): void {
      subscription.remove();
    },
  };
}
