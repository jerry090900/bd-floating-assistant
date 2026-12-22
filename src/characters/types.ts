/**
 * Shared types for the standalone anime character engine.
 *
 * This folder imports nothing from `src/floating/`, so BD-ai can copy
 * `src/characters/` as a whole and keep it independent.
 *
 * A character pack is a folder:
 *
 * ```
 * my-character/
 *   manifest.json     (CharacterManifest)
 *   expressions/      idle.gif, happy.png, ...
 *   outfits/          maid.png, ...
 *   animations/       idle.gif, speaking.gif, ...
 * ```
 */

export const CHARACTER_STATES = [
  'idle',
  'thinking',
  'speaking',
  'happy',
  'playful',
  'surprised',
  'bored',
  'sleeping',
  'error',
] as const;

export type CharacterState = (typeof CHARACTER_STATES)[number];

export const CHARACTER_STATE_LABELS: Record<CharacterState, string> = {
  idle: 'Idle',
  thinking: 'Thinking',
  speaking: 'Speaking',
  happy: 'Happy',
  playful: 'Teasing',
  surprised: 'Surprised',
  bored: 'Bored',
  sleeping: 'Sleepy',
  error: 'Error',
};

/** Each character has one conscience mode. `safe` is the default. */
export type CharacterMode = 'safe' | 'adult';

export const CHARACTER_MODES: readonly CharacterMode[] = ['safe', 'adult'];
export const DEFAULT_CHARACTER_MODE: CharacterMode = 'safe';

export function isCharacterMode(value: unknown): value is CharacterMode {
  return value === 'safe' || value === 'adult';
}

/** Real assistant activity, reduced to what the character needs. */
export type CharacterEvent =
  | 'ask'
  | 'think'
  | 'speak-start'
  | 'speak-done'
  | 'reply-done'
  | 'action-done'
  | 'error'
  | 'tap'
  | 'surprise'
  | 'stop'
  | 'reset'
  | 'idle-tick';

export interface CharacterExpression {
  id: string;
  label: string;
  /** Relative pack path, for example `expressions/happy.gif`. */
  asset: string;
  /** State that shows this expression. */
  state: CharacterState;
}

export interface CharacterOutfit {
  id: string;
  label: string;
  asset: string;
  default?: boolean;
}

export interface CharacterAnimationClip {
  id: string;
  state: CharacterState;
  asset: string;
  loop: boolean;
  durationMs?: number;
}

export interface CharacterModeConfig {
  /** The built-in, editable system prompt for this mode. */
  systemPrompt: string;
  /** Outfits for this mode, under `assets/characters/<id>/modes/<mode>/outfits/`. */
  outfits: CharacterOutfit[];
  /** Outfit id used when nothing is picked. */
  defaultOutfitId: string;
  /** Optional per-state expression override for this mode. */
  expressions?: Partial<Record<CharacterState, string>>;
}

export interface CharacterManifest {
  schemaVersion: typeof CHARACTER_MANIFEST_SCHEMA_VERSION;
  /** Lowercase letters, numbers and single dashes. */
  id: string;
  name: string;
  description: string;
  systemPrompt: string;
  /** Hex accent colour, for example `#7FC8F8`. */
  accentColor: string;
  expressions: CharacterExpression[];
  outfits: CharacterOutfit[];
  animations: CharacterAnimationClip[];
  /** Behaviour hook ids this pack wants to use. */
  behaviors?: string[];
  author?: string;
  createdAt?: number;
}

export interface CharacterPack {
  manifest: CharacterManifest;
  source: 'builtin' | 'custom';
  /** Pack folder name, when the pack came from a file. */
  folder?: string;
}

/** Injectable storage, so the engine has no app imports. */
export interface CharacterStorage {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
}

export function createMemoryCharacterStorage(): CharacterStorage & {
  dump(): Record<string, string>;
} {
  const map = new Map<string, string>();
  return {
    async read(key: string): Promise<string | null> {
      return map.get(key) ?? null;
    },
    async write(key: string, value: string): Promise<void> {
      map.set(key, value);
    },
    dump(): Record<string, string> {
      return Object.fromEntries(map.entries());
    },
  };
}

export const CHARACTER_MANIFEST_SCHEMA_VERSION = 1;

export const MAX_CHARACTER_NAME = 48;
export const MAX_CHARACTER_DESCRIPTION = 240;
export const MAX_CHARACTER_PROMPT = 4000;
export const MAX_CHARACTER_EXPRESSIONS = 32;
export const MAX_CHARACTER_OUTFITS = 16;
export const MAX_CHARACTER_ANIMATIONS = 32;
export const DEFAULT_CHARACTER_ACCENT = '#7FC8F8';

export function isCharacterState(value: unknown): value is CharacterState {
  return (
    typeof value === 'string' &&
    (CHARACTER_STATES as readonly string[]).includes(value)
  );
}

/**
 * Folder for one mode's character assets. Images are never bundled in the
 * repository: the app reads them from the private on-device folder.
 *
 * `assets/characters/<id>/modes/<mode>/outfits/<outfitId>.png`
 */
export function characterModeFolder(
  characterId: string,
  mode: CharacterMode,
): string {
  return `assets/characters/${toCharacterId(characterId)}/modes/${mode}`;
}

export function outfitAssetPath(
  characterId: string,
  mode: CharacterMode,
  outfitId: string,
): string {
  return `${characterModeFolder(characterId, mode)}/outfits/${toCharacterId(
    outfitId,
  )}.png`;
}

export function expressionAssetPath(
  characterId: string,
  mode: CharacterMode,
  state: CharacterState,
): string {
  return `${characterModeFolder(characterId, mode)}/expressions/${state}.gif`;
}

export function animationAssetPath(
  characterId: string,
  mode: CharacterMode,
  state: CharacterState,
): string {
  return `${characterModeFolder(characterId, mode)}/animations/${state}.gif`;
}

/** Lowercase slug: letters, numbers and single dashes. */
export function toCharacterId(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug || 'character';
}
