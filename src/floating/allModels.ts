/**
 * One model list for the floating card header: every model of every saved
 * provider, plus local `.gguf` models.
 *
 * BD-AI MERGE HOOK: `hostController.ts` calls `getLocalGgufModels()` and
 * passes the result here. When this module is copied into BD-ai, that hook
 * returns the downloaded `.gguf` files, so they appear in the same picker as
 * the remote models.
 */

import type { FloatingProviderProfile } from './providerStore';

export const LOCAL_GGUF_PROVIDER_ID = 'local-gguf';
export const LOCAL_GGUF_PROVIDER_NAME = 'On-device (.gguf)';

export interface LocalGgufModel {
  /** Stable id, from the file name when missing. */
  id: string;
  name: string;
  path?: string;
  sizeBytes?: number;
}

export interface AllModelEntry {
  /** Stable id: `providerId::modelId`. */
  id: string;
  /** Text in the picker: `Provider · model`. */
  label: string;
  modelId: string;
  providerId: string;
  providerName: string;
  source: 'remote' | 'local';
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

/** Read local `.gguf` entries from anything a host sends. */
export function normalizeLocalGgufModels(input: unknown): LocalGgufModel[] {
  if (!Array.isArray(input)) {
    return [];
  }
  const seen = new Set<string>();
  const models: LocalGgufModel[] = [];
  input.forEach(item => {
    if (!item || typeof item !== 'object') {
      return;
    }
    const raw = item as Record<string, unknown>;
    const name = clean(raw.name) || clean(raw.label) || clean(raw.id);
    if (!name) {
      return;
    }
    const id = clean(raw.id) || name.toLowerCase().replace(/\s+/g, '-');
    const key = id.toLowerCase();
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    const model: LocalGgufModel = { id, name };
    const path = clean(raw.path);
    if (path) {
      model.path = path;
    }
    if (typeof raw.sizeBytes === 'number' && Number.isFinite(raw.sizeBytes)) {
      model.sizeBytes = raw.sizeBytes;
    }
    models.push(model);
  });
  return models;
}

/** Remote models of one profile: the active one, recent ones, cached ones. */
function profileModels(profile: FloatingProviderProfile): string[] {
  const list = [
    profile.model,
    ...(Array.isArray(profile.recentModels) ? profile.recentModels : []),
    ...(Array.isArray(profile.cachedModels)
      ? profile.cachedModels.map(item => item?.id ?? '')
      : []),
  ]
    .map(clean)
    .filter(Boolean);
  return Array.from(new Set(list));
}

/** Every model a tap can pick, in a stable order. */
export function listAllModels(
  profiles: readonly FloatingProviderProfile[],
  local: readonly LocalGgufModel[] = [],
): AllModelEntry[] {
  const entries: AllModelEntry[] = [];
  const seen = new Set<string>();
  profiles.forEach(profile => {
    if (!profile || !profile.id) {
      return;
    }
    const providerName = clean(profile.name) || 'Provider';
    profileModels(profile).forEach(modelId => {
      const id = `${profile.id}::${modelId}`;
      if (seen.has(id)) {
        return;
      }
      seen.add(id);
      entries.push({
        id,
        label: `${providerName} · ${modelId}`,
        modelId,
        providerId: profile.id,
        providerName,
        source: 'remote',
      });
    });
  });
  local.forEach(model => {
    const id = `${LOCAL_GGUF_PROVIDER_ID}::${model.id}`;
    if (seen.has(id)) {
      return;
    }
    seen.add(id);
    entries.push({
      id,
      label: `${LOCAL_GGUF_PROVIDER_NAME} · ${model.name}`,
      modelId: model.name,
      providerId: LOCAL_GGUF_PROVIDER_ID,
      providerName: LOCAL_GGUF_PROVIDER_NAME,
      source: 'local',
    });
  });
  return entries;
}

export function findModelEntry(
  entries: readonly AllModelEntry[],
  id: string,
): AllModelEntry | null {
  const cleanId = clean(id);
  if (!cleanId) {
    return null;
  }
  return entries.find(entry => entry.id === cleanId) ?? null;
}

export interface ModelTarget {
  profileId: string;
  model: string;
}

/**
 * The provider and model to activate for a picker id. Local `.gguf` entries
 * return null here: BD-ai handles those in its own loader.
 */
export function selectModelTarget(
  entries: readonly AllModelEntry[],
  id: string,
): ModelTarget | null {
  const entry = findModelEntry(entries, id);
  if (!entry || entry.source !== 'remote') {
    return null;
  }
  return { profileId: entry.providerId, model: entry.modelId };
}

/** JSON for the native model chooser. */
export function modelListJson(entries: readonly AllModelEntry[]): string {
  return JSON.stringify(
    entries.map(entry => ({
      id: entry.id,
      label: entry.label,
      model: entry.modelId,
      provider: entry.providerName,
      local: entry.source === 'local',
    })),
  );
}
