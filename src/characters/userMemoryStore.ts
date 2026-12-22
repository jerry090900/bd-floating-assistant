/**
 * Local user memory: the user's name and a few simple preferences.
 *
 * It lives only on this phone, under its own storage key, and is never part
 * of a provider config export (`sanitizeProviderExport` removes it).
 */

import type { CharacterStorage } from './types';

export const USER_MEMORY_STORAGE_KEY = 'bd.characters.userMemory.v1';
export const MAX_USER_NAME = 40;
export const MAX_PREFERENCES = 20;
export const MAX_PREFERENCE_LENGTH = 120;

export interface UserMemory {
  name: string;
  preferences: string[];
  updatedAt: number;
}

export const EMPTY_USER_MEMORY: UserMemory = {
  name: '',
  preferences: [],
  updatedAt: 0,
};

/** Keys that must never leave the phone in a provider export. */
export const PRIVATE_MEMORY_KEYS = [
  'userMemory',
  'characterMemory',
  'characterState',
  'characterVariants',
  'characterPrompts',
  'memory',
] as const;

function clampName(value: unknown): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.replace(/\s+/g, ' ').trim().slice(0, MAX_USER_NAME);
}

function clampPreference(value: unknown): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.replace(/\s+/g, ' ').trim().slice(0, MAX_PREFERENCE_LENGTH);
}

export function normalizeUserMemory(value: unknown): UserMemory {
  if (!value || typeof value !== 'object') {
    return { ...EMPTY_USER_MEMORY, preferences: [] };
  }
  const raw = value as Partial<UserMemory>;
  const seen = new Set<string>();
  const preferences: string[] = [];
  for (const item of Array.isArray(raw.preferences) ? raw.preferences : []) {
    const clean = clampPreference(item);
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) {
      continue;
    }
    seen.add(key);
    preferences.push(clean);
    if (preferences.length >= MAX_PREFERENCES) {
      break;
    }
  }
  return {
    name: clampName(raw.name),
    preferences,
    updatedAt:
      typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
        ? Math.max(0, raw.updatedAt)
        : 0,
  };
}

export function parseUserMemory(raw: string | null): UserMemory {
  if (!raw) {
    return { ...EMPTY_USER_MEMORY, preferences: [] };
  }
  try {
    return normalizeUserMemory(JSON.parse(raw));
  } catch {
    return { ...EMPTY_USER_MEMORY, preferences: [] };
  }
}

export function serializeUserMemory(memory: UserMemory): string {
  return JSON.stringify(normalizeUserMemory(memory));
}

export async function loadUserMemory(
  storage: CharacterStorage,
): Promise<UserMemory> {
  const raw = await storage.read(USER_MEMORY_STORAGE_KEY);
  return parseUserMemory(raw);
}

export async function saveUserMemory(
  storage: CharacterStorage,
  memory: UserMemory,
  now = Date.now(),
): Promise<UserMemory> {
  const clean = normalizeUserMemory({ ...memory, updatedAt: now });
  await storage.write(USER_MEMORY_STORAGE_KEY, serializeUserMemory(clean));
  return clean;
}

export function rememberName(
  memory: UserMemory,
  name: string,
  now = Date.now(),
): UserMemory {
  return normalizeUserMemory({
    ...memory,
    name: clampName(name),
    updatedAt: now,
  });
}

export function addPreference(
  memory: UserMemory,
  preference: string,
): UserMemory {
  const clean = clampPreference(preference);
  if (!clean) {
    return memory;
  }
  return normalizeUserMemory({
    ...memory,
    preferences: [...memory.preferences, clean],
  });
}

export function removePreference(
  memory: UserMemory,
  preference: string,
): UserMemory {
  const key = clampPreference(preference).toLowerCase();
  return normalizeUserMemory({
    ...memory,
    preferences: memory.preferences.filter(item => item.toLowerCase() !== key),
  });
}

/** One short line for the assistant prompt. Empty when nothing is known. */
export function userMemoryPromptLine(memory: UserMemory): string {
  const clean = normalizeUserMemory(memory);
  const parts: string[] = [];
  if (clean.name) {
    parts.push(`The user's name is ${clean.name}.`);
  }
  if (clean.preferences.length > 0) {
    parts.push(`The user likes: ${clean.preferences.join('; ')}.`);
  }
  return parts.join(' ');
}

/** Remove local memory from anything that leaves the phone. */
export function sanitizeProviderExport<T extends Record<string, unknown>>(
  value: T,
): T {
  const copy: Record<string, unknown> = { ...value };
  for (const key of PRIVATE_MEMORY_KEYS) {
    delete copy[key];
  }
  return copy as T;
}
