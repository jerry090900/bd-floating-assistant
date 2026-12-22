/**
 * On-device character settings: the active character, the Safe / Adult mode
 * of each character, the editable system prompt of each mode and the saved
 * custom variants.
 *
 * Everything lives on this phone under one private storage key. It is never
 * part of a provider config export. Storage is injected, so the engine stays
 * standalone and Jest can test it with memory storage.
 */

import {
  CHARACTER_MODES,
  DEFAULT_CHARACTER_MODE,
  MAX_CHARACTER_NAME,
  MAX_CHARACTER_PROMPT,
  isCharacterMode,
  toCharacterId,
  type CharacterMode,
  type CharacterStorage,
} from './types';
import { normalizeCharacterPrompt } from './promptComposer';

export const CHARACTER_STORAGE_KEY = 'bd.characters.state.v1';
export const MAX_CUSTOM_VARIANTS = 12;

export interface CharacterVariant {
  id: string;
  characterId: string;
  mode: CharacterMode;
  name: string;
  prompt: string;
  createdAt: number;
}

export interface CharacterStoreState {
  /** Active built-in character id: `rem` or `riya`. */
  characterId: string;
  /** Safe / Adult mode per character id. */
  modes: Record<string, CharacterMode>;
  /** Edited system prompt per `characterId:mode`. Empty means built-in. */
  prompts: Record<string, string>;
  /** Saved custom variants. Private to this phone. */
  variants: CharacterVariant[];
}

export function promptKey(characterId: string, mode: CharacterMode): string {
  return `${toCharacterId(characterId)}:${mode}`;
}

export function defaultCharacterState(): CharacterStoreState {
  return {
    characterId: 'rem',
    modes: {},
    prompts: {},
    variants: [],
  };
}

function cleanId(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim()
    ? toCharacterId(value)
    : fallback;
}

function cleanName(value: unknown): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.replace(/\s+/g, ' ').trim().slice(0, MAX_CHARACTER_NAME);
}

/** Keep only valid values; anything broken falls back to the defaults. */
export function normalizeCharacterState(value: unknown): CharacterStoreState {
  const base = defaultCharacterState();
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return base;
  }
  const raw = value as Record<string, unknown>;
  const modes: Record<string, CharacterMode> = {};
  if (raw.modes && typeof raw.modes === 'object') {
    for (const [key, mode] of Object.entries(
      raw.modes as Record<string, unknown>,
    )) {
      if (isCharacterMode(mode)) {
        modes[cleanId(key, 'rem')] = mode;
      }
    }
  }
  const prompts: Record<string, string> = {};
  if (raw.prompts && typeof raw.prompts === 'object') {
    for (const [key, prompt] of Object.entries(
      raw.prompts as Record<string, unknown>,
    )) {
      const clean = normalizeCharacterPrompt(prompt);
      if (clean) {
        prompts[key] = clean;
      }
    }
  }
  const variants: CharacterVariant[] = [];
  const seen = new Set<string>();
  if (Array.isArray(raw.variants)) {
    for (const item of raw.variants) {
      if (!item || typeof item !== 'object') {
        continue;
      }
      const record = item as Record<string, unknown>;
      const id = cleanId(record.id, '');
      const name = cleanName(record.name);
      const prompt = normalizeCharacterPrompt(record.prompt);
      if (!id || !name || !prompt || seen.has(id)) {
        continue;
      }
      seen.add(id);
      variants.push({
        id,
        characterId: cleanId(record.characterId, 'rem'),
        mode: isCharacterMode(record.mode) ? record.mode : DEFAULT_CHARACTER_MODE,
        name,
        prompt,
        createdAt:
          typeof record.createdAt === 'number' &&
          Number.isFinite(record.createdAt)
            ? Math.max(0, Math.round(record.createdAt))
            : 0,
      });
      if (variants.length >= MAX_CUSTOM_VARIANTS) {
        break;
      }
    }
  }
  return {
    characterId: cleanId(raw.characterId, base.characterId),
    modes,
    prompts,
    variants,
  };
}

export function parseCharacterState(raw: string | null): CharacterStoreState {
  if (!raw) {
    return defaultCharacterState();
  }
  try {
    return normalizeCharacterState(JSON.parse(raw));
  } catch {
    return defaultCharacterState();
  }
}

export function serializeCharacterState(state: CharacterStoreState): string {
  return JSON.stringify(normalizeCharacterState(state));
}

export async function loadCharacterState(
  storage: CharacterStorage,
): Promise<CharacterStoreState> {
  return parseCharacterState(await storage.read(CHARACTER_STORAGE_KEY));
}

export async function saveCharacterState(
  storage: CharacterStorage,
  state: CharacterStoreState,
): Promise<CharacterStoreState> {
  const clean = normalizeCharacterState(state);
  await storage.write(CHARACTER_STORAGE_KEY, serializeCharacterState(clean));
  return clean;
}

export function setActiveCharacter(
  state: CharacterStoreState,
  characterId: string,
): CharacterStoreState {
  return normalizeCharacterState({ ...state, characterId });
}

export function modeFor(
  state: CharacterStoreState,
  characterId: string,
): CharacterMode {
  const clean = toCharacterId(characterId);
  const mode = state.modes[clean];
  return isCharacterMode(mode) ? mode : DEFAULT_CHARACTER_MODE;
}

export function setMode(
  state: CharacterStoreState,
  characterId: string,
  mode: CharacterMode,
): CharacterStoreState {
  const clean = toCharacterId(characterId);
  const next = isCharacterMode(mode) ? mode : DEFAULT_CHARACTER_MODE;
  return normalizeCharacterState({
    ...state,
    modes: { ...state.modes, [clean]: next },
  });
}

export function promptOverrideFor(
  state: CharacterStoreState,
  characterId: string,
  mode: CharacterMode,
): string {
  return state.prompts[promptKey(characterId, mode)] ?? '';
}

export function setModePrompt(
  state: CharacterStoreState,
  characterId: string,
  mode: CharacterMode,
  prompt: string,
): CharacterStoreState {
  const key = promptKey(characterId, mode);
  const clean = normalizeCharacterPrompt(prompt);
  const prompts = { ...state.prompts };
  if (clean) {
    prompts[key] = clean;
  } else {
    delete prompts[key];
  }
  return normalizeCharacterState({ ...state, prompts });
}

export function resetModePrompt(
  state: CharacterStoreState,
  characterId: string,
  mode: CharacterMode,
): CharacterStoreState {
  return setModePrompt(state, characterId, mode, '');
}

/** Save a named custom variant of the current character and mode. */
export function saveCustomVariant(
  state: CharacterStoreState,
  input: {
    characterId: string;
    mode: CharacterMode;
    name: string;
    prompt: string;
  },
  now = Date.now(),
): CharacterStoreState {
  const name = cleanName(input.name);
  const prompt = normalizeCharacterPrompt(input.prompt);
  if (!name || !prompt) {
    return state;
  }
  const characterId = toCharacterId(input.characterId);
  const mode = isCharacterMode(input.mode) ? input.mode : DEFAULT_CHARACTER_MODE;
  const id = `variant-${toCharacterId(name)}-${mode}`;
  const variant: CharacterVariant = {
    id,
    characterId,
    mode,
    name,
    prompt,
    createdAt: now,
  };
  const rest = state.variants.filter(item => item.id !== id);
  const variants = [...rest, variant].slice(-MAX_CUSTOM_VARIANTS);
  return normalizeCharacterState({ ...state, variants });
}

export function removeCustomVariant(
  state: CharacterStoreState,
  id: string,
): CharacterStoreState {
  return normalizeCharacterState({
    ...state,
    variants: state.variants.filter(item => item.id !== id),
  });
}

export function variantsFor(
  state: CharacterStoreState,
  characterId: string,
  mode: CharacterMode,
): CharacterVariant[] {
  const clean = toCharacterId(characterId);
  return state.variants.filter(
    item => item.characterId === clean && item.mode === mode,
  );
}

export function isValidMode(value: unknown): value is CharacterMode {
  return isCharacterMode(value);
}

export const CHARACTER_MODE_OPTIONS: readonly CharacterMode[] = CHARACTER_MODES;
export const MAX_PROMPT_CHARS = MAX_CHARACTER_PROMPT;
