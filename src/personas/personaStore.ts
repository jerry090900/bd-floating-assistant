/**
 * Persona preset store: load, create, rename, delete and select presets.
 * Storage is injected, so this file stays standalone.
 */

import {
  clampPersonaName,
  clampPersonaPrompt,
  findPreset,
  normalizeCustomPresets,
} from './presets';
import {
  PERSONA_STORAGE_KEY,
  type PersonaPreset,
  type PersonaState,
  type PersonaStorage,
} from './types';

export const CUSTOM_PERSONA_ID = 'custom';

/** Rem is the bundled default persona on a fresh install. */
export const DEFAULT_PERSONA_ID = 'rem';

export const DEFAULT_PERSONA_STATE: PersonaState = {
  activeId: DEFAULT_PERSONA_ID,
  presets: [],
  customPrompt: '',
};

/** Built-in persona ids that a saved state may keep. */
const BUILT_IN_PERSONA_IDS = ['rem', 'default', 'concise', 'coder'];

export function normalizePersonaState(value: unknown): PersonaState {
  if (!value || typeof value !== 'object') {
    return { ...DEFAULT_PERSONA_STATE, presets: [] };
  }
  const record = value as Record<string, unknown>;
  const presets = normalizeCustomPresets(record.presets);
  const activeId =
    typeof record.activeId === 'string' && record.activeId.trim()
      ? record.activeId.trim()
      : DEFAULT_PERSONA_STATE.activeId;
  const known = activeId === CUSTOM_PERSONA_ID || presets.some(p => p.id === activeId);
  return {
    activeId:
      known || BUILT_IN_PERSONA_IDS.includes(activeId)
        ? activeId
        : DEFAULT_PERSONA_STATE.activeId,
    presets,
    customPrompt: clampPersonaPrompt(record.customPrompt),
  };
}

export async function loadPersonaState(
  storage: PersonaStorage,
): Promise<PersonaState> {
  try {
    const raw = await storage.read(PERSONA_STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_PERSONA_STATE, presets: [] };
    }
    return normalizePersonaState(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_PERSONA_STATE, presets: [] };
  }
}

export async function savePersonaState(
  storage: PersonaStorage,
  state: PersonaState,
): Promise<PersonaState> {
  const clean = normalizePersonaState(state);
  try {
    await storage.write(PERSONA_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // A failed write keeps the in-memory state for this session.
  }
  return clean;
}

/** Add one user preset. Returns the state unchanged when the input is empty. */
export function addCustomPreset(
  state: PersonaState,
  name: string,
  prompt: string,
  now: number = Date.now(),
): PersonaState {
  const cleanName = clampPersonaName(name);
  const cleanPrompt = clampPersonaPrompt(prompt);
  if (!cleanName || !cleanPrompt) {
    return normalizePersonaState(state);
  }
  const preset: PersonaPreset = {
    id: `custom-${now}`,
    name: cleanName,
    description: 'Your preset',
    systemPrompt: cleanPrompt,
    builtIn: false,
    createdAt: now,
  };
  return normalizePersonaState({
    ...state,
    presets: [...state.presets, preset],
    activeId: preset.id,
  });
}

export function updateCustomPreset(
  state: PersonaState,
  id: string,
  changes: { name?: string; systemPrompt?: string },
): PersonaState {
  const presets = state.presets.map(preset => {
    if (preset.id !== id) {
      return preset;
    }
    return {
      ...preset,
      name: clampPersonaName(changes.name ?? preset.name) || preset.name,
      systemPrompt:
        clampPersonaPrompt(changes.systemPrompt ?? preset.systemPrompt) ||
        preset.systemPrompt,
    };
  });
  return normalizePersonaState({ ...state, presets });
}

export function removeCustomPreset(state: PersonaState, id: string): PersonaState {
  const presets = state.presets.filter(preset => preset.id !== id);
  return normalizePersonaState({
    ...state,
    presets,
    activeId: state.activeId === id ? DEFAULT_PERSONA_ID : state.activeId,
  });
}

export function selectPreset(state: PersonaState, id: string): PersonaState {
  return normalizePersonaState({ ...state, activeId: id });
}

/**
 * The system prompt for the current selection. `custom` uses the typed prompt;
 * everything else uses a preset.
 */
export function activeSystemPrompt(state: PersonaState): string {
  const clean = normalizePersonaState(state);
  if (clean.activeId === CUSTOM_PERSONA_ID) {
    return clean.customPrompt;
  }
  return findPreset(clean.activeId, clean.presets).systemPrompt;
}
