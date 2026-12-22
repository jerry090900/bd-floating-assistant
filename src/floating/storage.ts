import { defaultCharacterState, loadCharacterState } from '../characters';
import { floatingBridge, isFloatingNativeAvailable } from './bridge';
import {
  MAX_HISTORY_MESSAGES,
  MAX_NOTES,
  normalizeSettings,
  type FloatingSettings,
} from './settings';
import { useFloatingStore } from './floatingStore';
import {
  getActiveProfile,
  normalizeProviderState,
  PROVIDER_STORAGE_KEYS,
  setActiveProfile,
  type FloatingProviderProfile,
  type FloatingProviderState,
} from './providerStore';
import type { FloatingConversationMessage, FloatingNote } from './types';

export const STORAGE_KEYS = {
  settings: 'bd.floating.settings.v1',
  notes: 'bd.floating.notes.v1',
  history: 'bd.floating.history.v1',
  screenActions: 'bd.floating.screenActions.v1',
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

async function removeValue(key: string): Promise<void> {
  memory.delete(key);
  if (isFloatingNativeAvailable()) {
    try {
      await floatingBridge.writeSecureValue(key, '');
    } catch {
      // Memory copy is already cleared.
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

export {
  readValue as readStorageValue,
  writeValue as writeStorageValue,
  removeValue as removeStorageValue,
};

/**
 * Writes are debounced: typing, picking a model or streaming a reply can
 * request the same save many times per second. Only the newest value per key
 * is written, 300 ms after the last change, so JS frames stay free. The
 * returned promise still resolves after the real write, so `await` keeps its
 * meaning.
 */
export const STORAGE_DEBOUNCE_MS = 300;

interface PendingWrite {
  value: string;
  timer: ReturnType<typeof setTimeout> | null;
  waiters: Array<() => void>;
}

const pendingWrites = new Map<string, PendingWrite>();

async function writeNow(key: string, value: string): Promise<void> {
  try {
    await writeValue(key, value);
  } catch {
    // The memory copy still holds the value for this session.
  }
}

function scheduleValue(key: string, value: string): Promise<void> {
  return new Promise<void>(resolve => {
    const existing = pendingWrites.get(key);
    if (existing) {
      existing.value = value;
      existing.waiters.push(resolve);
      return;
    }
    const pending: PendingWrite = { value, timer: null, waiters: [resolve] };
    pending.timer = setTimeout(() => {
      pending.timer = null;
      if (pendingWrites.get(key) === pending) {
        pendingWrites.delete(key);
      }
      const waiters = pending.waiters.splice(0);
      writeNow(key, pending.value)
        .finally(() => {
          waiters.forEach(finish => finish());
        });
    }, STORAGE_DEBOUNCE_MS);
    pendingWrites.set(key, pending);
  });
}

/** Write every pending value now. Call it on pause and before app close. */
export async function flushStorageWrites(): Promise<void> {
  const entries = Array.from(pendingWrites.entries());
  await Promise.all(
    entries.map(async ([key, pending]) => {
      if (pending.timer !== null) {
        clearTimeout(pending.timer);
        pending.timer = null;
      }
      if (pendingWrites.get(key) === pending) {
        pendingWrites.delete(key);
      }
      const waiters = pending.waiters.splice(0);
      await writeNow(key, pending.value);
      waiters.forEach(finish => finish());
    }),
  );
}

export async function loadScreenActionsEnabled(): Promise<boolean> {
  const raw = await readValue(STORAGE_KEYS.screenActions);
  return raw === 'true';
}

export async function persistScreenActionsEnabled(
  enabled: boolean,
): Promise<void> {
  await writeValue(STORAGE_KEYS.screenActions, enabled ? 'true' : 'false');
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
  await scheduleValue(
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
  await scheduleValue(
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
      content,
      role,
      createdAt:
        typeof record.createdAt === 'number' ? record.createdAt : Date.now(),
    });
  }
  return messages.slice(-MAX_HISTORY_MESSAGES);
}

export async function persistHistory(
  messages: FloatingConversationMessage[],
): Promise<void> {
  await scheduleValue(
    STORAGE_KEYS.history,
    JSON.stringify(messages.slice(-MAX_HISTORY_MESSAGES)),
  );
}

export function resetStorageMemoryForTests(): void {
  memory.clear();
  pendingWrites.clear();
}

function profileKeyStorageKey(profileId: string): string {
  return `${PROVIDER_STORAGE_KEYS.profileKeyPrefix}${profileId}`;
}

/**
 * Save provider profiles. API keys are never written into the profile JSON:
 * each key is stored in encrypted storage under its own profile id.
 */
export async function persistProviderState(
  stateInput: FloatingProviderState,
): Promise<FloatingProviderState> {
  const state = normalizeProviderState(stateInput);
  const safeProfiles = state.profiles.map(profile => {
    const rest: Partial<FloatingProviderProfile> & Record<string, unknown> = {
      ...profile,
    };
    delete rest.apiKey;
    return rest;
  });
  await scheduleValue(
    PROVIDER_STORAGE_KEYS.state,
    JSON.stringify({
      profiles: safeProfiles,
      activeProfileId: state.activeProfileId,
      fallbackProfileId: state.fallbackProfileId,
    }),
  );
  await Promise.all(
    state.profiles.map(profile =>
      scheduleValue(profileKeyStorageKey(profile.id), profile.apiKey),
    ),
  );
  return state;
}

export async function loadProviderState(): Promise<FloatingProviderState | null> {
  const parsed = parseJson<Partial<FloatingProviderState>>(
    await readValue(PROVIDER_STORAGE_KEYS.state),
  );
  if (!parsed) {
    return null;
  }
  const state = normalizeProviderState(parsed);
  const profiles: FloatingProviderProfile[] = [];
  for (const profile of state.profiles) {
    let apiKey = profile.apiKey;
    if (!apiKey) {
      const storedKey = await readValue(profileKeyStorageKey(profile.id));
      apiKey = typeof storedKey === 'string' ? storedKey.trim() : '';
    }
    profiles.push({ ...profile, apiKey });
  }
  return normalizeProviderState({ ...state, profiles });
}

export async function deleteProviderKey(profileId: string): Promise<void> {
  await removeValue(profileKeyStorageKey(profileId));
}

/**
 * Build provider state from the old single-settings storage on first launch
 * after the upgrade, so existing users keep their Base URL, model and key.
 */
export function migrateSettingsToProviderState(
  settings: FloatingSettings,
): FloatingProviderState {
  const presetId =
    settings.baseUrl === 'https://api.openai.com/v1' || settings.baseUrl === ''
      ? 'openai'
      : 'custom';
  const profile: FloatingProviderProfile = {
    id: 'default-openai',
    name: presetId === 'openai' ? 'OpenAI' : 'Imported profile',
    presetId,
    protocol: settings.protocol,
    baseUrl: settings.baseUrl || 'https://api.openai.com/v1',
    model: settings.model,
    apiKey: settings.apiKey,
    customHeaders: settings.customHeaders,
    reasoningEffort: settings.reasoningEffort,
    timeoutMs: settings.timeoutMs,
    cachedModels: [],
    lastCheckedAt: null,
    recentModels: [],
  };
  return normalizeProviderState({
    profiles: [profile],
    activeProfileId: profile.id,
    fallbackProfileId: null,
  });
}

/** Load settings, profiles, notes and history from secure storage into the store. */
export async function hydrateFloatingStore(): Promise<void> {
  const [
    settings,
    notes,
    history,
    storedProviders,
    screenActionsEnabled,
    character,
  ] = await Promise.all([
    loadSettings(),
    loadNotes(),
    loadHistory(),
    loadProviderState(),
    loadScreenActionsEnabled(),
    loadCharacterState({ read: readValue, write: writeValue }).catch(() =>
      defaultCharacterState(),
    ),
  ]);
  let providerState = storedProviders;
  if (!providerState) {
    providerState = migrateSettingsToProviderState(settings);
    providerState = await persistProviderState(providerState);
  }
  const activeProfile = getActiveProfile(providerState);
  const activeSettings = normalizeSettings({
    ...settings,
    baseUrl: activeProfile.baseUrl,
    apiKey: activeProfile.apiKey,
    model: activeProfile.model || settings.model,
    protocol: activeProfile.protocol,
    reasoningEffort: activeProfile.reasoningEffort,
    timeoutMs: activeProfile.timeoutMs,
    customHeaders: activeProfile.customHeaders,
  });
  await persistSettings(activeSettings);
  const syncedState = setActiveProfile(providerState, activeProfile.id);
  useFloatingStore.setState({
    settings: activeSettings,
    providerState: syncedState,
    notes,
    messages: history,
    character,
    screenActionsEnabled,
    hydrated: true,
  });
}
