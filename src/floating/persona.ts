/**
 * Local persona (custom system prompt) helpers.
 *
 * The persona is a private, on-device setting. It is never shown in provider
 * config exports and it is empty by default, which selects the neutral
 * built-in BD Assistant prompt.
 */

export const DEFAULT_SYSTEM_PROMPT =
  'You are BD Assistant, a helpful, concise, and reliable AI assistant.';

export const MAX_PERSONA_CHARS = 4000;
export const PERSONA_BACKUP_APP = 'bd-floating-assistant';
export const PERSONA_BACKUP_KIND = 'local-persona';
export const PERSONA_BACKUP_VERSION = 1;

/** Trim and cap a local persona. Empty string means "use the neutral default". */
export function normalizeLocalPersona(value: unknown): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.replace(/\r\n/g, '\n').trim().slice(0, MAX_PERSONA_CHARS);
}

export interface PersonaBackup {
  app: typeof PERSONA_BACKUP_APP;
  kind: typeof PERSONA_BACKUP_KIND;
  version: typeof PERSONA_BACKUP_VERSION;
  exportedAt: string;
  systemPrompt: string;
}

/** Build a local persona backup JSON string (only the persona, no keys). */
export function buildPersonaBackup(persona: string): string {
  const payload: PersonaBackup = {
    app: PERSONA_BACKUP_APP,
    kind: PERSONA_BACKUP_KIND,
    version: PERSONA_BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    systemPrompt: normalizeLocalPersona(persona),
  };
  return JSON.stringify(payload, null, 2);
}

/** Strictly parse a local persona backup JSON string. Throws readable errors. */
export function parsePersonaBackup(jsonText: string): string {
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
    throw new Error('This file is not a BD Assistant persona backup.');
  }
  if (record.version !== PERSONA_BACKUP_VERSION) {
    throw new Error('Unsupported persona backup version. Expected version 1.');
  }
  if (typeof record.systemPrompt !== 'string') {
    throw new Error('The persona backup has no systemPrompt text.');
  }
  return normalizeLocalPersona(record.systemPrompt);
}
