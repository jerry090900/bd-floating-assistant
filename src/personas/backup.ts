/**
 * Local persona backup: one JSON file with the saved presets and the active
 * one. It is written and read on the phone only, and it never touches a
 * provider config export (API keys and profiles are a different file).
 *
 * Standalone: no `src/floating/` imports, so BD-ai can copy the folder.
 */

import { normalizePersonaState } from './personaStore';
import type { PersonaState } from './types';

export const PERSONA_BACKUP_APP = 'bd-floating-assistant';
export const PERSONA_BACKUP_KIND = 'local-personas';
export const PERSONA_BACKUP_VERSION = 1;

export interface PersonaStateBackup {
  app: typeof PERSONA_BACKUP_APP;
  kind: typeof PERSONA_BACKUP_KIND;
  version: typeof PERSONA_BACKUP_VERSION;
  exportedAt: string;
  state: PersonaState;
}

/** Build the JSON text for a local persona backup. */
export function buildPersonaStateBackup(
  state: PersonaState,
  now: Date = new Date(),
): string {
  const payload: PersonaStateBackup = {
    app: PERSONA_BACKUP_APP,
    kind: PERSONA_BACKUP_KIND,
    version: PERSONA_BACKUP_VERSION,
    exportedAt: now.toISOString(),
    state: normalizePersonaState(state),
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Read a persona backup. Throws a short, readable error when the file is not
 * a BD Assistant persona backup. Custom presets are cleaned and capped.
 */
export function parsePersonaStateBackup(jsonText: string): PersonaState {
  const text = typeof jsonText === 'string' ? jsonText.trim() : '';
  if (!text) {
    throw new Error('The persona backup file is empty.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('The persona backup file is not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('The persona backup must be a JSON object.');
  }
  const record = parsed as Record<string, unknown>;
  if (record.kind !== PERSONA_BACKUP_KIND) {
    throw new Error('This is not a BD Assistant persona backup.');
  }
  if (record.version !== PERSONA_BACKUP_VERSION) {
    throw new Error('Unsupported persona backup version. Expected version 1.');
  }
  return normalizePersonaState(record.state);
}
