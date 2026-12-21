import { useFloatingStore } from '../../src/floating/floatingStore';
import {
  STORAGE_DEBOUNCE_MS,
  flushStorageWrites,
  loadHistory,
  loadSettings,
  persistHistory,
  persistSettings,
  resetStorageMemoryForTests,
} from '../../src/floating/storage';
import { normalizeSettings } from '../../src/floating/settings';
import type { FloatingConversationMessage } from '../../src/floating/types';

function message(
  role: 'user' | 'assistant',
  content: string,
): FloatingConversationMessage {
  return { id: `${role}-${content}`, role, content, createdAt: 1 };
}

describe('chat persistence across card collapse', () => {
  beforeEach(() => {
    resetStorageMemoryForTests();
    useFloatingStore.getState().resetConversation();
  });

  test('a minimized ask keeps the prompt and the reply in the store', () => {
    const store = useFloatingStore.getState();
    store.beginAsk('Tell me a joke');
    store.appendStreamChunk('A short one');
    store.completeAsk('A short one.');

    // Collapsing the card is native only; the chat state must not reset.
    const afterCollapse = useFloatingStore.getState();
    expect(afterCollapse.messages.map(m => m.role)).toEqual([
      'user',
      'assistant',
    ]);
    expect(afterCollapse.messages[0].content).toBe('Tell me a joke');
    expect(afterCollapse.messages[1].content).toBe('A short one.');
    expect(afterCollapse.isGenerating).toBe(false);
  });

  test('a collapsed thinking ask still shows the user message', () => {
    const store = useFloatingStore.getState();
    store.beginAsk('Open my notes');
    expect(useFloatingStore.getState().isThinking).toBe(true);
    expect(useFloatingStore.getState().messages).toHaveLength(1);
    useFloatingStore.getState().appendStreamChunk('Working on it');
    expect(useFloatingStore.getState().streamingReply).toBe('Working on it');
  });

  test('the saved history reloads after a restart', async () => {
    const messages = [message('user', 'Hi'), message('assistant', 'Hello!')];
    const saved = persistHistory(messages);
    await flushStorageWrites();
    await saved;
    await expect(loadHistory()).resolves.toEqual(messages);
  });

  test('many saves in a row write only the newest value', async () => {
    persistHistory([message('user', 'old')]);
    persistHistory([message('user', 'middle')]);
    const last = persistHistory([message('user', 'new')]);
    await flushStorageWrites();
    await last;
    const history = await loadHistory();
    expect(history).toHaveLength(1);
    expect(history[0].content).toBe('new');
  });

  test('settings writes are debounced but still land', async () => {
    jest.useFakeTimers();
    try {
      const next = normalizeSettings({ model: 'gpt-4o-mini' });
      const saved = persistSettings(next);
      jest.advanceTimersByTime(STORAGE_DEBOUNCE_MS + 10);
      await Promise.resolve();
      await saved;
      const loaded = await loadSettings();
      expect(loaded.model).toBe('gpt-4o-mini');
    } finally {
      jest.useRealTimers();
    }
  });
});
