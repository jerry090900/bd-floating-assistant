import { create } from 'zustand';
import type {
  FloatingOverlayStatus,
  FloatingPlaybackProgress,
  FloatingThemeMode,
} from './types';

export interface FloatingAssistantState {
  themeMode: FloatingThemeMode;
  nativeStatus: FloatingOverlayStatus;
  statusMessage: string;
  replyText: string;
  lastPrompt: string;
  isThinking: boolean;
  playback: FloatingPlaybackProgress;
  setThemeMode: (mode: FloatingThemeMode) => void;
  setNativeStatus: (status: FloatingOverlayStatus) => void;
  setStatusMessage: (message: string) => void;
  setReply: (reply: string) => void;
  setThinking: (thinking: boolean) => void;
  setPlayback: (progress: FloatingPlaybackProgress) => void;
  resetConversation: () => void;
}

const INITIAL_STATUS: FloatingOverlayStatus = {
  overlayPermission: false,
  notificationPermission: false,
  notificationsRuntimeRequired: false,
  overlayRunning: false,
  sdkInt: 0,
};

const IDLE_PLAYBACK: FloatingPlaybackProgress = {
  elapsedSec: 0,
  durationSec: 0,
  playing: false,
};

export const useFloatingStore = create<FloatingAssistantState>()(set => ({
  themeMode: 'dark',
  nativeStatus: INITIAL_STATUS,
  statusMessage: 'Ready. Allow overlay access, then start the bubble.',
  replyText: '',
  lastPrompt: '',
  isThinking: false,
  playback: IDLE_PLAYBACK,

  setThemeMode(themeMode) {
    set({ themeMode });
  },
  setNativeStatus(nativeStatus) {
    set({ nativeStatus });
  },
  setStatusMessage(statusMessage) {
    set({ statusMessage });
  },
  setReply(replyText) {
    set({ replyText, isThinking: false });
  },
  setThinking(isThinking) {
    set({ isThinking });
  },
  setPlayback(playback) {
    set({ playback });
  },
  resetConversation() {
    set({
      replyText: '',
      lastPrompt: '',
      isThinking: false,
      playback: IDLE_PLAYBACK,
    });
  },
}));
