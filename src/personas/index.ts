/**
 * Standalone persona presets module (no `src/floating/` imports).
 * Copy this folder into BD-ai as a whole.
 */

export {
  buildPersonaStateBackup,
  parsePersonaStateBackup,
  PERSONA_BACKUP_KIND,
} from './backup';
export {
  CUSTOM_PERSONA_ID,
  DEFAULT_PERSONA_STATE,
  activeSystemPrompt,
  addCustomPreset,
  loadPersonaState,
  normalizePersonaState,
  removeCustomPreset,
  savePersonaState,
  selectPreset,
  updateCustomPreset,
} from './personaStore';
export {
  BUILT_IN_PRESETS,
  REM_SYSTEM_PROMPT,
  allPresets,
  clampPersonaName,
  clampPersonaPrompt,
  findPreset,
  normalizeCustomPresets,
} from './presets';
export {
  MAX_CUSTOM_PRESETS,
  MAX_PERSONA_NAME,
  MAX_PERSONA_PROMPT,
  PERSONA_STORAGE_KEY,
  createMemoryPersonaStorage,
  type PersonaPreset,
  type PersonaState,
  type PersonaStorage,
} from './types';
