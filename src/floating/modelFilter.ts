/**
 * Model list filtering for the "Choose a model" modal.
 * Pure functions so the tabs are easy to test.
 */

import type { DiscoveredModelInfo } from './providerEndpoint';

export type ModelFilter = 'all' | 'free' | 'favorites' | 'recent';

export interface ModelFilterInput {
  filter: ModelFilter;
  query?: string;
  favorites?: string[];
  recent?: string[];
}

/** True when a model id or its metadata marks it free. */
export function isFreeModel(model: DiscoveredModelInfo): boolean {
  if (model.free === true) {
    return true;
  }
  return /(^|[/:-])free$/i.test(model.id) || /\bfree\b/i.test(model.label ?? '');
}

/** Apply the search box and the All / Free / Favorites / Recent tabs. */
export function filterModels(
  models: DiscoveredModelInfo[],
  input: ModelFilterInput,
): DiscoveredModelInfo[] {
  const query = (input.query ?? '').trim().toLowerCase();
  const favorites = input.favorites ?? [];
  const recent = input.recent ?? [];
  return models.filter(model => {
    if (input.filter === 'free' && !isFreeModel(model)) {
      return false;
    }
    if (input.filter === 'favorites' && !favorites.includes(model.id)) {
      return false;
    }
    if (input.filter === 'recent' && !recent.includes(model.id)) {
      return false;
    }
    if (!query) {
      return true;
    }
    return (
      model.id.toLowerCase().includes(query) ||
      (model.label ?? '').toLowerCase().includes(query)
    );
  });
}

/** Candidate models for the modal: live cache first, then preset hints. */
export function mergePickerModels(
  cached: DiscoveredModelInfo[],
  fallbackHints: DiscoveredModelInfo[],
): DiscoveredModelInfo[] {
  const seen = new Set<string>();
  const merged: DiscoveredModelInfo[] = [];
  for (const model of [...cached, ...fallbackHints]) {
    if (!model || typeof model.id !== 'string' || !model.id) {
      continue;
    }
    if (seen.has(model.id)) {
      continue;
    }
    seen.add(model.id);
    merged.push(model);
  }
  return merged;
}
