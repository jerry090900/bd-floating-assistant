/**
 * Built-in character presets. The app can switch between them at any time
 * without a rebuild, and a user can add a custom pack next to them.
 */

import {
  REM_CHARACTER_ID,
  REM_MANIFEST,
  REM_OUTFITS,
  REM_PACK,
  REM_SYSTEM_PROMPT,
} from '../rem';
import type {
  CharacterManifest,
  CharacterMode,
  CharacterModeConfig,
  CharacterPack,
} from '../types';
import { RIYA_CHARACTER_ID, RIYA_MANIFEST, RIYA_MODES, RIYA_PACK } from './riya';

export * from './riya';

export type BuiltInCharacterId = typeof REM_CHARACTER_ID | typeof RIYA_CHARACTER_ID;

export const BUILT_IN_CHARACTER_IDS: readonly BuiltInCharacterId[] = [
  REM_CHARACTER_ID,
  RIYA_CHARACTER_ID,
];

export const BUILT_IN_PACKS: readonly CharacterPack[] = [REM_PACK, RIYA_PACK];

export const BUILT_IN_MANIFESTS: Record<BuiltInCharacterId, CharacterManifest> = {
  [REM_CHARACTER_ID]: REM_MANIFEST,
  [RIYA_CHARACTER_ID]: RIYA_MANIFEST,
};

export function isBuiltInCharacterId(
  value: unknown,
): value is BuiltInCharacterId {
  return (
    value === REM_CHARACTER_ID || value === RIYA_CHARACTER_ID
  );
}

/** The next built-in character: a one-tap switch in the app and the overlay. */
export function nextBuiltInCharacter(
  current: string,
): BuiltInCharacterId {
  const index = BUILT_IN_CHARACTER_IDS.indexOf(
    current as BuiltInCharacterId,
  );
  return BUILT_IN_CHARACTER_IDS[(index + 1) % BUILT_IN_CHARACTER_IDS.length];
}

export function builtInManifest(id: string): CharacterManifest | null {
  return isBuiltInCharacterId(id) ? BUILT_IN_MANIFESTS[id] : null;
}

/** Rem keeps one clean prompt for both modes; Riya has a separate set. */
export const REM_MODES: Record<CharacterMode, CharacterModeConfig> = {
  safe: {
    systemPrompt: REM_SYSTEM_PROMPT,
    outfits: REM_OUTFITS,
    defaultOutfitId: 'maid-classic',
  },
  adult: {
    systemPrompt: REM_SYSTEM_PROMPT,
    outfits: REM_OUTFITS,
    defaultOutfitId: 'maid-classic',
  },
};

/** Mode config (prompt, outfits, expression overrides) for a character. */
export function modeConfigFor(
  characterId: string,
  mode: CharacterMode,
): CharacterModeConfig | null {
  if (characterId === RIYA_CHARACTER_ID) {
    return RIYA_MODES[mode];
  }
  if (characterId === REM_CHARACTER_ID) {
    return REM_MODES[mode];
  }
  return null;
}
