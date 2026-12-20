/**
 * Persona presets: types shared by the standalone `src/personas/` module.
 *
 * This folder imports nothing from `src/floating/`, so BD-ai can copy it as-is.
 */

export interface PersonaPreset {
  /** Stable id: `default`, `concise`, `coder`, or `custom-<timestamp>`. */
  id: string;
  name: string;
  description: string;
  systemPrompt: string;
  /** Built-in presets can be used but not deleted. */
  builtIn: boolean;
  createdAt: number;
}

export interface PersonaState {
  /** Selected preset id, or `custom` when the user typed their own prompt. */
  activeId: string;
  presets: PersonaPreset[];
  /** The user's own prompt text, applied when `activeId` is `custom`. */
  customPrompt: string;
}

/** Injectable storage so the module stays free of app imports. */
export interface PersonaStorage {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
}

/** In-memory storage for tests and previews. */
export function createMemoryPersonaStorage(): PersonaStorage & {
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

export const PERSONA_STORAGE_KEY = 'bd.personas.v1';
export const MAX_PERSONA_NAME = 40;
export const MAX_PERSONA_PROMPT = 4000;
export const MAX_CUSTOM_PRESETS = 12;
