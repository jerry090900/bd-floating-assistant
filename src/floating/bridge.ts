import { DeviceEventEmitter, NativeModules } from 'react-native';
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
  startOverlay(theme: FloatingThemeMode): Promise<boolean>;
  stopOverlay(): Promise<boolean>;
  setTheme(theme: FloatingThemeMode): Promise<boolean>;
  getStatus(): Promise<FloatingOverlayStatus>;
  openOverlaySettings(): void;
  requestNotificationPermission(): Promise<boolean>;
  openMainApp(): void;
  sendReply(requestId: string, reply: string): void;
  sendPlayback(
    requestId: string,
    elapsedSec: number,
    durationSec: number,
    playing: boolean,
  ): void;
  sendPlaybackStopped(requestId: string): void;
  sendAskFailed(requestId: string, message: string): void;
}

export const FLOATING_EVENTS = {
  ask: 'FloatingAssistantAsk',
  speak: 'FloatingAssistantSpeak',
  toggleSpeak: 'FloatingAssistantToggleSpeak',
  stop: 'FloatingAssistantStop',
  close: 'FloatingAssistantClose',
  openApp: 'FloatingAssistantOpenApp',
} as const;

export interface FloatingAskEvent {
  requestId: string;
  prompt: string;
}

export interface FloatingSpeakEvent {
  requestId: string;
  text: string;
}

const FALLBACK_STATUS: FloatingOverlayStatus = {
  overlayPermission: false,
  notificationPermission: false,
  notificationsRuntimeRequired: false,
  overlayRunning: false,
  sdkInt: 0,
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
  startOverlay(theme: FloatingThemeMode): Promise<boolean> {
    return requireNative().startOverlay(theme);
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

  openMainApp(): void {
    requireNative().openMainApp();
  },

  sendReply(requestId: string, reply: string): void {
    getNative()?.sendReply(requestId, reply);
  },

  sendPlayback(
    requestId: string,
    progress: FloatingPlaybackProgress,
  ): void {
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
