/**
 * Standalone anime character engine (no `src/floating/` imports).
 * Copy this folder into BD-ai as a whole.
 */

export {
  CHARACTER_MANIFEST_SCHEMA_VERSION,
  CHARACTER_STATES,
  CHARACTER_STATE_LABELS,
  DEFAULT_CHARACTER_ACCENT,
  MAX_CHARACTER_ANIMATIONS,
  MAX_CHARACTER_DESCRIPTION,
  MAX_CHARACTER_EXPRESSIONS,
  MAX_CHARACTER_NAME,
  MAX_CHARACTER_OUTFITS,
  MAX_CHARACTER_PROMPT,
  createMemoryCharacterStorage,
  isCharacterState,
  toCharacterId,
  type CharacterAnimationClip,
  type CharacterEvent,
  type CharacterExpression,
  type CharacterManifest,
  type CharacterOutfit,
  type CharacterPack,
  type CharacterState,
  type CharacterStorage,
} from './types';
export {
  BORED_AFTER_MS,
  CharacterStateMachine,
  SLEEP_AFTER_MS,
  reduceCharacterState,
  type CharacterStateListener,
} from './stateMachine';
export {
  REM_ANIMATIONS,
  REM_CHARACTER_ID,
  REM_EXPRESSIONS,
  REM_LINES,
  REM_MANIFEST,
  REM_OUTFITS,
  REM_PACK,
  REM_SYSTEM_PROMPT,
  remGreeting,
  remLine,
  remSystemPrompt,
} from './rem';
export {
  AnimatorRegistry,
  proceduralAnimator,
  type AnimatorContext,
  type CharacterFrame,
  type ICharacterAnimator,
} from './animator';
export {
  BUILT_IN_HOOKS,
  BehaviorHookRegistry,
  createHookRegistry,
  remGreetingHook,
  remIdleLinesHook,
  type BehaviorHookEvent,
  type BehaviorHookResult,
  type ICharacterBehaviorHook,
} from './behaviorHooks';
export {
  EMPTY_USER_MEMORY,
  MAX_PREFERENCES,
  MAX_PREFERENCE_LENGTH,
  MAX_USER_NAME,
  PRIVATE_MEMORY_KEYS,
  USER_MEMORY_STORAGE_KEY,
  addPreference,
  loadUserMemory,
  normalizeUserMemory,
  parseUserMemory,
  rememberName,
  removePreference,
  sanitizeProviderExport,
  saveUserMemory,
  serializeUserMemory,
  userMemoryPromptLine,
  type UserMemory,
} from './userMemoryStore';
export {
  MANIFEST_NAME,
  MAX_PACK_BYTES,
  MAX_PACK_ENTRIES,
  importCharacterPack,
  isSafePackPath,
  manifestFromSingleImage,
  validateCharacterManifest,
  type CharacterPackImportOptions,
  type ImportedCharacterPack,
  type ManifestCheck,
} from './packImporter';
export {
  buildCharacterManifest,
  buildCharacterManifestJson,
  packFilePlan,
  type AiCharacterDraft,
  type PackFilePlan,
} from './aiCharacterCreator';
