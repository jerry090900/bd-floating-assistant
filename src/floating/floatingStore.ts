import { create } from 'zustand';
import {
  defaultCharacterState,
  type CharacterStoreState,
} from '../characters';
import {
  createDefaultProviderState,
  type FloatingProviderState,
} from './providerStore';
import {
  MAX_HISTORY_MESSAGES,
  MAX_NOTES,
  normalizeSettings,
  type FloatingSettings,
} from './settings';
import type {
  FloatingBubbleState,
  FloatingConversationMessage,
  FloatingNote,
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
  isGenerating: boolean;
  streamingReply: string;
  playback: FloatingPlaybackProgress;
  bubbleState: FloatingBubbleState;
  settings: FloatingSettings;
  providerState: FloatingProviderState;
  notes: FloatingNote[];
  messages: FloatingConversationMessage[];
  /** Active character, Safe / Adult mode and editable prompts. */
  character: CharacterStoreState;
  hydrated: boolean;
  /** Opt-in screen actions. Off by default. */
  screenActionsEnabled: boolean;
  setThemeMode: (mode: FloatingThemeMode) => void;
  setNativeStatus: (status: FloatingOverlayStatus) => void;
  setStatusMessage: (message: string) => void;
  setReply: (reply: string) => void;
  setThinking: (thinking: boolean) => void;
  setPlayback: (progress: FloatingPlaybackProgress) => void;
  setBubbleState: (state: FloatingBubbleState) => void;
  setSettings: (settings: FloatingSettings) => void;
  setProviderState: (state: FloatingProviderState) => void;
  setNotes: (notes: FloatingNote[]) => void;
  addNote: (text: string) => void;
  removeNote: (id: string) => void;
  setMessages: (messages: FloatingConversationMessage[]) => void;
  setCharacterState: (state: CharacterStoreState) => void;
  setHydrated: (hydrated: boolean) => void;
  setScreenActionsEnabled: (enabled: boolean) => void;
  beginAsk: (prompt: string) => void;
  appendStreamChunk: (text: string) => void;
  completeAsk: (reply: string) => void;
  failAsk: (message: string) => void;
  clearMessages: () => void;
  resetConversation: () => void;
}

const INITIAL_STATUS: FloatingOverlayStatus = {
  overlayPermission: false,
  notificationPermission: false,
  notificationsRuntimeRequired: false,
  audioPermission: false,
  overlayRunning: false,
  sdkInt: 0,
  accessibilityEnabled: false,
  customBubbleImage: false,
};

const IDLE_PLAYBACK: FloatingPlaybackProgress = {
  elapsedSec: 0,
  durationSec: 0,
  playing: false,
};

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function trimMessages(
  messages: FloatingConversationMessage[],
): FloatingConversationMessage[] {
  return messages.slice(-MAX_HISTORY_MESSAGES);
}

export const useFloatingStore = create<FloatingAssistantState>()(set => ({
  themeMode: 'dark',
  nativeStatus: INITIAL_STATUS,
  statusMessage: 'Ready. Add your API key, then start the bubble.',
  replyText: '',
  lastPrompt: '',
  isThinking: false,
  isGenerating: false,
  streamingReply: '',
  playback: IDLE_PLAYBACK,
  bubbleState: 'idle',
  settings: normalizeSettings(undefined),
  providerState: createDefaultProviderState(),
  notes: [],
  messages: [],
  character: defaultCharacterState(),
  hydrated: false,
  screenActionsEnabled: false,

  setScreenActionsEnabled(screenActionsEnabled) {
    set({ screenActionsEnabled });
  },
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
  setBubbleState(bubbleState) {
    set({ bubbleState });
  },
  setSettings(settings) {
    set({ settings: normalizeSettings(settings) });
  },
  setProviderState(providerState) {
    set({ providerState });
  },
  setNotes(notes) {
    set({ notes: notes.slice(-MAX_NOTES) });
  },
  addNote(text) {
    const clean = text.replace(/\s+/g, ' ').trim().slice(0, 600);
    if (!clean) {
      return;
    }
    const note: FloatingNote = {
      id: makeId('n'),
      text: clean,
      createdAt: Date.now(),
    };
    set(state => ({ notes: [...state.notes, note].slice(-MAX_NOTES) }));
  },
  removeNote(id) {
    set(state => ({ notes: state.notes.filter(note => note.id !== id) }));
  },
  setMessages(messages) {
    set({ messages: trimMessages(messages) });
  },
  setCharacterState(character) {
    set({ character });
  },
  setHydrated(hydrated) {
    set({ hydrated });
  },
  beginAsk(prompt) {
    set(state => {
      const userMessage: FloatingConversationMessage = {
        id: makeId('u'),
        role: 'user',
        content: prompt,
        createdAt: Date.now(),
      };
      return {
        messages: trimMessages([...state.messages, userMessage]),
        streamingReply: '',
        replyText: '',
        lastPrompt: prompt,
        isThinking: true,
        isGenerating: true,
        bubbleState: 'thinking',
        playback: IDLE_PLAYBACK,
      };
    });
  },
  appendStreamChunk(text) {
    set({ streamingReply: text, replyText: text, isThinking: false });
  },
  completeAsk(reply) {
    set(state => {
      const assistantMessage: FloatingConversationMessage = {
        id: makeId('a'),
        role: 'assistant',
        content: reply,
        createdAt: Date.now(),
      };
      return {
        messages: trimMessages([...state.messages, assistantMessage]),
        streamingReply: '',
        replyText: reply,
        isThinking: false,
        isGenerating: false,
        bubbleState: 'idle',
        playback: IDLE_PLAYBACK,
      };
    });
  },
  failAsk(message) {
    set(state => {
      const last = state.messages[state.messages.length - 1];
      const messages =
        last && last.role === 'user'
          ? state.messages.slice(0, -1)
          : state.messages;
      return {
        messages,
        streamingReply: '',
        replyText: message,
        isThinking: false,
        isGenerating: false,
        bubbleState: 'idle',
        playback: IDLE_PLAYBACK,
      };
    });
  },
  clearMessages() {
    set({ messages: [], replyText: '', lastPrompt: '' });
  },
  resetConversation() {
    set({
      replyText: '',
      lastPrompt: '',
      isThinking: false,
      isGenerating: false,
      streamingReply: '',
      playback: IDLE_PLAYBACK,
      bubbleState: 'idle',
      messages: [],
    });
  },
}));
