/**
 * Glue between the standalone character engine and the floating app.
 *
 * It keeps the active character, the Safe / Adult mode, the editable prompt
 * of each mode and the saved variants, then copies the composed character
 * prompt into the local persona that the request already uses.
 */

import {
  BUILT_IN_MANIFESTS,
  MAX_PROMPT_CHARS,
  composeCharacterPrompt,
  loadCharacterState,
  modeConfigFor,
  modeFor,
  promptOverrideFor,
  removeCustomVariant as removeVariantFromState,
  resetModePrompt as resetModePromptInState,
  saveCharacterState,
  saveCustomVariant as saveVariantInState,
  setActiveCharacter,
  setMode as setModeInState,
  setModePrompt as setModePromptInState,
  variantsFor,
  type CharacterMode,
  type CharacterStoreState,
  type CharacterStorage,
  type CharacterVariant,
} from '../characters';
import { floatingBridge } from './bridge';
import { useFloatingStore } from './floatingStore';
import { flushStorageWrites, readStorageValue, writeStorageValue } from './storage';

export const characterStorage: CharacterStorage = {
  read: readStorageValue,
  write: writeStorageValue,
};

/** Name of the active character, for labels and the card header. */
export function characterName(state: CharacterStoreState): string {
  const manifest = BUILT_IN_MANIFESTS[
    state.characterId as keyof typeof BUILT_IN_MANIFESTS
  ];
  return manifest?.name ?? 'Riya';
}

/** Built-in prompt for the active character and mode. */
export function builtInModePrompt(
  state: CharacterStoreState,
  mode?: CharacterMode,
): string {
  const useMode = mode ?? modeFor(state, state.characterId);
  return modeConfigFor(state.characterId, useMode)?.systemPrompt ?? '';
}

/** Edited prompt for the active character and mode, or '' when unused. */
export function modePromptOverride(state: CharacterStoreState): string {
  return promptOverrideFor(state, state.characterId, modeFor(state, state.characterId));
}

/** The full prompt for the provider: prompt + mode guard + local memory. */
export function composedCharacterPrompt(state: CharacterStoreState): string {
  const mode = modeFor(state, state.characterId);
  return composeCharacterPrompt({
    basePrompt: builtInModePrompt(state, mode),
    mode,
    override: promptOverrideFor(state, state.characterId, mode),
  });
}

/** Saved variants of the active character and mode. */
export function activeVariants(state: CharacterStoreState): CharacterVariant[] {
  return variantsFor(state, state.characterId, modeFor(state, state.characterId));
}

export function activeMode(state: CharacterStoreState): CharacterMode {
  return modeFor(state, state.characterId);
}

function currentState(): CharacterStoreState {
  return useFloatingStore.getState().character;
}

async function commit(next: CharacterStoreState): Promise<void> {
  useFloatingStore.getState().setCharacterState(next);
  try {
    await saveCharacterState(characterStorage, next);
  } catch {
    // The in-memory copy still holds the change for this session.
  }
}

/** Copy the composed character prompt into the local persona setting. */
export function applyCharacterPrompt(state = currentState()): string {
  const prompt = composedCharacterPrompt(state).slice(0, MAX_PROMPT_CHARS * 2);
  const store = useFloatingStore.getState();
  if (store.settings.systemPrompt !== prompt) {
    store.setSettings({ ...store.settings, systemPrompt: prompt });
  }
  return prompt;
}

/** Tell the overlay which character to draw. */
export function pushCharacterToOverlay(state = currentState()): void {
  try {
    floatingBridge.setCharacter(state.characterId, characterName(state));
  } catch {
    // The overlay is not running.
  }
}

export async function loadCharacterPreferences(): Promise<CharacterStoreState> {
  let state: CharacterStoreState;
  try {
    state = await loadCharacterState(characterStorage);
  } catch {
    state = currentState();
  }
  useFloatingStore.getState().setCharacterState(state);
  return state;
}

export async function selectCharacter(characterId: string): Promise<void> {
  const next = setActiveCharacter(currentState(), characterId);
  await commit(next);
  applyCharacterPrompt(next);
  pushCharacterToOverlay(next);
}

export async function selectMode(mode: CharacterMode): Promise<void> {
  const state = currentState();
  const next = setModeInState(state, state.characterId, mode);
  await commit(next);
  applyCharacterPrompt(next);
}

export async function saveModePrompt(prompt: string): Promise<void> {
  const state = currentState();
  const next = setModePromptInState(
    state,
    state.characterId,
    modeFor(state, state.characterId),
    prompt,
  );
  await commit(next);
  applyCharacterPrompt(next);
}

export async function resetModePrompt(): Promise<void> {
  const state = currentState();
  const next = resetModePromptInState(
    state,
    state.characterId,
    modeFor(state, state.characterId),
  );
  await commit(next);
  applyCharacterPrompt(next);
}

/** Save a named custom variant; it stays on this phone only. */
export async function saveVariant(name: string, prompt: string): Promise<boolean> {
  const state = currentState();
  const next = saveVariantInState(state, {
    characterId: state.characterId,
    mode: modeFor(state, state.characterId),
    name,
    prompt,
  });
  if (next.variants.length === state.variants.length) {
    const unchanged = next.variants.every(
      (item, index) => item.id === state.variants[index]?.id,
    );
    if (unchanged) {
      return false;
    }
  }
  await commit(next);
  await flushStorageWrites();
  return true;
}

export async function removeVariant(id: string): Promise<void> {
  await commit(removeVariantFromState(currentState(), id));
}
