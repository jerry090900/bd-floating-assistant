import { floatingBridge, isFloatingNativeAvailable } from './bridge';
import {
  MAX_HISTORY_MESSAGES,
  MAX_NOTES,
  normalizeSettings,
  type FloatingSettings,
} from './settings';
import { useFloatingStore } from './floatingStore';
import type { FloatingConversationMessage, FloatingNote } from './types';

export const STORAGE_KEYS = {
  settings: 'bd.floating.settings.v1',
  notes: 'bd.floating.notes.v1',
  history: 'bd.floating.history.v1',
} as const;

/** Fallback when the native secure store is not available (tests, web). */
const memory = new Map<string, string>();

async function readValue(key: string): Promise<string | null> {
  if (isFloatingNativeAvailable()) {
    try {
      const value = await floatingBridge.readSecureValue(key);
      if (typeof value === 'string') {
        return value;
      }
    } catch {
      // Fall back to memory below.
    }
  }
  return memory.get(key) ?? null;
}

async function writeValue(key: string, value: string): Promise<void> {
  memory.set(key, value);
  if (isFloatingNativeAvailable()) {
    try {
      await floatingBridge.writeSecureValue(key, value);
    } catch {
      // Memory copy still holds the value for this session.
    }
  }
}

function parseJson<T>(raw: string | null): T | null {
  if (!raw) {
    return null;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function loadSettings(): Promise<FloatingSettings> {
  const parsed = parseJson<Partial<FloatingSettings>>(
    await readValue(STORAGE_KEYS.settings),
  );
  return normalizeSettings(parsed ?? {});
}

export async function persistSettings(
  settings: FloatingSettings,
): Promise<void> {
  await writeValue(
    STORAGE_KEYS.settings,
    JSON.stringify(normalizeSettings(settings)),
  );
}

export async function loadNotes(): Promise<FloatingNote[]> {
  const parsed = parseJson<unknown>(await readValue(STORAGE_KEYS.notes));
  if (!Array.isArray(parsed)) {
    return [];
  }
  const notes: FloatingNote[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }
    const record = entry as Record<string, unknown>;
    const text = typeof record.text === 'string' ? record.text.trim() : '';
    if (!text) {
      continue;
    }
    notes.push({
      id:
        typeof record.id === 'string' && record.id
          ? record.id
          : `n-${notes.length}`,
      text,
      createdAt:
        typeof record.createdAt === 'number' ? record.createdAt : Date.now(),
    });
  }
  return notes.slice(-MAX_NOTES);
}

export async function persistNotes(notes: FloatingNote[]): Promise<void> {
  await writeValue(
    STORAGE_KEYS.notes,
    JSON.stringify(notes.slice(-MAX_NOTES)),
  );
}

export async function loadHistory(): Promise<FloatingConversationMessage[]> {
  const parsed = parseJson<unknown>(await readValue(STORAGE_KEYS.history));
  if (!Array.isArray(parsed)) {
    return [];
  }
  const messages: FloatingConversationMessage[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }
    const record = entry as Record<string, unknown>;
    const role = record.role;
    const content = typeof record.content === 'string' ? record.content : '';
    if ((role !== 'user' && role !== 'assistant') || !content.trim()) {
      continue;
    }
    messages.push({
      id:
        typeof record.id === 'string' && record.id
          ? record.id
          : `m-${messages.length}`,
      role,
      content,
      createdAt:
        typeof record.createdAt === 'number' ? record.createdAt : Date.now(),
    });
  }
  return messages.slice(-MAX_HISTORY_MESSAGES);
}

export async function persistHistory(
  messages: FloatingConversationMessage[],
): Promise<void> {
  await writeValue(
    STORAGE_KEYS.history,
    JSON.stringify(messages.slice(-MAX_HISTORY_MESSAGES)),
  );
}

export function resetStorageMemoryForTests(): void {
  memory.clear();
}

/** Load settings, notes and history from secure storage into the store. */
export async function hydrateFloatingStore(): Promise<void> {
  const [settings, notes, history] = await Promise.all([
    loadSettings(),
    loadNotes(),
    loadHistory(),
  ]);
  useFloatingStore.setState({
    settings,
    notes,
    messages: history,
    hydrated: true,
  });
}
