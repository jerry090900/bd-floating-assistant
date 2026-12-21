/**
 * Saved model list per endpoint.
 *
 * The provider profile already caches models, but a slow or failed profile
 * write must never reset `Models: Connected · N models loaded` to zero. This
 * small cache is written next to the profile and read at startup.
 */

import {
  normalizeDiscoveredModels,
  sanitizeToken,
  type DiscoveredModelInfo,
  type FloatingProtocol,
} from './providerEndpoint';

export const MODEL_CACHE_STORAGE_KEY = 'bd.floating.models.v1';
export const MODEL_CACHE_MAX_MODELS = 500;

export interface ModelCacheEntry {
  baseUrl: string;
  protocol: FloatingProtocol;
  models: DiscoveredModelInfo[];
  checkedAt: number;
}

export function modelCacheKey(
  baseUrl: string,
  protocol: FloatingProtocol = 'openai-compatible',
): string {
  return `${sanitizeToken(baseUrl).toLowerCase()}|${protocol}`;
}

export function normalizeModelCacheEntry(
  input: unknown,
): ModelCacheEntry | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return null;
  }
  const record = input as Record<string, unknown>;
  const baseUrl = typeof record.baseUrl === 'string' ? record.baseUrl.trim() : '';
  if (!baseUrl) {
    return null;
  }
  const protocol =
    record.protocol === 'anthropic' || record.protocol === 'ollama'
      ? record.protocol
      : 'openai-compatible';
  const models = normalizeDiscoveredModels(record.models).slice(
    0,
    MODEL_CACHE_MAX_MODELS,
  );
  return {
    baseUrl,
    protocol,
    models,
    checkedAt:
      typeof record.checkedAt === 'number' && Number.isFinite(record.checkedAt)
        ? record.checkedAt
        : 0,
  };
}

/** Parse the saved `{ entries: [...] }` JSON. Broken data returns []. */
export function parseModelCache(raw: string | null): ModelCacheEntry[] {
  if (!raw) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object'
        ? (parsed as { entries?: unknown }).entries
        : [];
    if (!Array.isArray(list)) {
      return [];
    }
    return list
      .map(normalizeModelCacheEntry)
      .filter((entry): entry is ModelCacheEntry => entry !== null);
  } catch {
    return [];
  }
}

/** Add or replace one endpoint entry, newest first, at most 20 endpoints. */
export function upsertModelCacheEntry(
  entries: ModelCacheEntry[],
  next: ModelCacheEntry,
): ModelCacheEntry[] {
  const key = modelCacheKey(next.baseUrl, next.protocol);
  const rest = entries.filter(
    entry => modelCacheKey(entry.baseUrl, entry.protocol) !== key,
  );
  return [next, ...rest].slice(0, 20);
}

export function findModelCacheEntry(
  entries: ModelCacheEntry[],
  baseUrl: string,
  protocol: FloatingProtocol = 'openai-compatible',
): ModelCacheEntry | null {
  const key = modelCacheKey(baseUrl, protocol);
  return (
    entries.find(
      entry => modelCacheKey(entry.baseUrl, entry.protocol) === key,
    ) ?? null
  );
}

export type ModelCacheStorage = {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
};

export async function loadModelCache(
  storage: ModelCacheStorage,
): Promise<ModelCacheEntry[]> {
  try {
    return parseModelCache(await storage.read(MODEL_CACHE_STORAGE_KEY));
  } catch {
    return [];
  }
}

export async function saveModelCacheEntry(
  storage: ModelCacheStorage,
  entry: ModelCacheEntry,
): Promise<ModelCacheEntry[]> {
  const entries = await loadModelCache(storage);
  const next = upsertModelCacheEntry(entries, entry);
  try {
    await storage.write(
      MODEL_CACHE_STORAGE_KEY,
      JSON.stringify({ entries: next }),
    );
  } catch {
    // The profile cache still holds the models for this session.
  }
  return next;
}
