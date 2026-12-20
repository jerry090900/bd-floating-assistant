/**
 * Web search preferences: on/off and how many pages to read.
 * Off by default so normal chats stay fast and never touch the network twice.
 */

import { readStorageValue, writeStorageValue } from './storage';

export interface WebSearchPrefs {
  enabled: boolean;
  /** Pages to read as Markdown: 0, 1 or 2. */
  maxPages: number;
}

export const WEB_SEARCH_STORAGE_KEY = 'bd.floating.webSearch.v1';

export const DEFAULT_WEB_SEARCH_PREFS: WebSearchPrefs = {
  enabled: false,
  maxPages: 2,
};

export function normalizeWebSearchPrefs(value: unknown): WebSearchPrefs {
  if (!value || typeof value !== 'object') {
    return { ...DEFAULT_WEB_SEARCH_PREFS };
  }
  const record = value as Record<string, unknown>;
  const enabled = record.enabled === true;
  const rawPages = typeof record.maxPages === 'number' ? record.maxPages : DEFAULT_WEB_SEARCH_PREFS.maxPages;
  const maxPages = Math.max(0, Math.min(Math.round(rawPages), 2));
  return { enabled, maxPages };
}

export async function loadWebSearchPrefs(): Promise<WebSearchPrefs> {
  const raw = await readStorageValue(WEB_SEARCH_STORAGE_KEY);
  if (!raw) {
    return { ...DEFAULT_WEB_SEARCH_PREFS };
  }
  try {
    return normalizeWebSearchPrefs(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_WEB_SEARCH_PREFS };
  }
}

export async function persistWebSearchPrefs(prefs: WebSearchPrefs): Promise<WebSearchPrefs> {
  const clean = normalizeWebSearchPrefs(prefs);
  await writeStorageValue(WEB_SEARCH_STORAGE_KEY, JSON.stringify(clean));
  return clean;
}
