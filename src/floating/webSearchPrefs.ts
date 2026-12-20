/**
 * Web search preferences: Off / Auto / On and how many pages to read.
 * Auto is the default: casual greetings stay fast, live-fact questions search.
 */

import { readStorageValue, writeStorageValue } from './storage';

export type WebSearchMode = 'off' | 'auto' | 'on';

export const WEB_SEARCH_MODES: readonly WebSearchMode[] = ['off', 'auto', 'on'];

export interface WebSearchPrefs {
  mode: WebSearchMode;
  /** Pages to read as Markdown: 0, 1 or 2. */
  maxPages: number;
}

export const WEB_SEARCH_STORAGE_KEY = 'bd.floating.webSearch.v1';

export const DEFAULT_WEB_SEARCH_PREFS: WebSearchPrefs = {
  mode: 'auto',
  maxPages: 2,
};

export function isWebSearchMode(value: unknown): value is WebSearchMode {
  return WEB_SEARCH_MODES.includes(value as WebSearchMode);
}

export function normalizeWebSearchPrefs(value: unknown): WebSearchPrefs {
  if (!value || typeof value !== 'object') {
    return { ...DEFAULT_WEB_SEARCH_PREFS };
  }
  const record = value as Record<string, unknown>;
  // Older builds stored only { enabled }.
  const mode: WebSearchMode = isWebSearchMode(record.mode)
    ? record.mode
    : record.enabled === true
      ? 'on'
      : DEFAULT_WEB_SEARCH_PREFS.mode;
  const rawPages =
    typeof record.maxPages === 'number'
      ? record.maxPages
      : DEFAULT_WEB_SEARCH_PREFS.maxPages;
  const maxPages = Math.max(0, Math.min(Math.round(rawPages), 2));
  return { mode, maxPages };
}

/** Short label for chips and status lines. */
export function webModeLabel(mode: WebSearchMode): string {
  return mode === 'on' ? 'On' : mode === 'off' ? 'Off' : 'Auto';
}

/** Chip cycle: Off -> Auto -> On -> Off. */
export function nextWebMode(mode: WebSearchMode): WebSearchMode {
  if (mode === 'off') {
    return 'auto';
  }
  return mode === 'auto' ? 'on' : 'off';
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

export async function persistWebSearchPrefs(
  prefs: WebSearchPrefs,
): Promise<WebSearchPrefs> {
  const clean = normalizeWebSearchPrefs(prefs);
  await writeStorageValue(WEB_SEARCH_STORAGE_KEY, JSON.stringify(clean));
  return clean;
}
