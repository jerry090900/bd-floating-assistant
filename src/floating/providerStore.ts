import {
  buildAuthHeaders,
  normalizeBaseUrl,
  normalizeDiscoveredModels,
  normalizeModelId,
  sanitizeCustomHeaders,
  sanitizeInline,
  sanitizeToken,
  type DiscoveredModelInfo,
  type FloatingProtocol,
} from './providerEndpoint';
import {
  findProviderByBaseUrl,
  getProviderPreset,
  type FloatingProviderId,
} from './providers';
import {
  DEFAULT_TIMEOUT_MS,
  normalizeModel,
  normalizeReasoningEffort,
  normalizeTimeoutMs,
  type FloatingReasoningEffort,
  type FloatingSettings,
} from './settings';

export interface FloatingProviderProfile {
  id: string;
  name: string;
  presetId: FloatingProviderId;
  protocol: FloatingProtocol;
  baseUrl: string;
  model: string;
  /** Kept in memory only. Persisted separately in encrypted storage by id. */
  apiKey: string;
  customHeaders: Record<string, string>;
  reasoningEffort: FloatingReasoningEffort;
  timeoutMs: number;
  cachedModels: DiscoveredModelInfo[];
  lastCheckedAt: number | null;
  recentModels: string[];
}

export interface FloatingProviderState {
  profiles: FloatingProviderProfile[];
  activeProfileId: string;
  fallbackProfileId: string | null;
}

export const PROVIDER_STORAGE_KEYS = {
  state: 'bd.floating.providers.v2',
  profileKeyPrefix: 'bd.floating.providerKey.v1.',
} as const;

export const MAX_RECENT_MODELS = 8;
const MAX_CACHED_MODELS = 5000;

let idCounter = 0;

export function makeProfileId(): string {
  idCounter += 1;
  return `p-${Date.now().toString(36)}-${idCounter}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

function cleanProfileName(value: unknown, fallback: string): string {
  const clean = sanitizeInline(value).slice(0, 60);
  return clean || fallback;
}

export function normalizeProfile(
  input: Partial<FloatingProviderProfile> | null | undefined,
): FloatingProviderProfile {
  const raw = input ?? {};
  const baseUrl = normalizeBaseUrl(
    typeof raw.baseUrl === 'string' ? raw.baseUrl : '',
  );
  const presetId: FloatingProviderId =
    typeof raw.presetId === 'string' && raw.presetId === 'custom'
      ? 'custom'
      : getProviderPreset(
          typeof raw.presetId === 'string' ? raw.presetId : 'custom',
        ).id;
  const matchedPreset =
    presetId !== 'custom' && baseUrl ? presetId : findProviderByBaseUrl(baseUrl);
  const preset = getProviderPreset(
    baseUrl ? (matchedPreset === 'custom' ? 'custom' : matchedPreset) : presetId,
  );
  const protocol: FloatingProtocol =
    raw.protocol === 'anthropic' ||
    raw.protocol === 'ollama' ||
    raw.protocol === 'openai-compatible'
      ? raw.protocol
      : preset.protocol;
  const model = normalizeModel(raw.model) || preset.models[0] || '';
  const cachedModels = normalizeDiscoveredModels(raw.cachedModels).slice(
    0,
    MAX_CACHED_MODELS,
  );
  const recent = Array.isArray(raw.recentModels)
    ? Array.from(
        new Set(
          raw.recentModels.map(item => sanitizeToken(item)).filter(Boolean),
        ),
      ).slice(0, MAX_RECENT_MODELS)
    : [];
  const fallbackName =
    presetId === 'custom'
      ? baseUrl
        ? providerLabelForUrl(baseUrl)
        : 'Custom provider'
      : preset.name;
  return {
    id:
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim().replace(/[^A-Za-z0-9_-]/g, '')
        : makeProfileId(),
    name: cleanProfileName(raw.name, fallbackName),
    presetId,
    protocol,
    baseUrl,
    model,
    apiKey: sanitizeToken(raw.apiKey),
    customHeaders: sanitizeCustomHeaders(raw.customHeaders),
    reasoningEffort: normalizeReasoningEffort(raw.reasoningEffort),
    timeoutMs: normalizeTimeoutMs(raw.timeoutMs),
    cachedModels,
    lastCheckedAt:
      typeof raw.lastCheckedAt === 'number' &&
      Number.isFinite(raw.lastCheckedAt) &&
      raw.lastCheckedAt > 0
        ? raw.lastCheckedAt
        : null,
    recentModels: recent,
  };
}

function providerLabelForUrl(baseUrl: string): string {
  const match = /^https?:\/\/([^/?#]+)/i.exec(baseUrl);
  return match ? match[1] : 'Custom provider';
}

export function createProfile(
  input: Partial<FloatingProviderProfile> = {},
): FloatingProviderProfile {
  const id = makeProfileId();
  return normalizeProfile({ ...input, id });
}

export function createDefaultProviderState(): FloatingProviderState {
  const profile = normalizeProfile({
    id: 'default-openai',
    name: 'OpenAI',
    presetId: 'openai',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    apiKey: '',
    timeoutMs: DEFAULT_TIMEOUT_MS,
  });
  return {
    profiles: [profile],
    activeProfileId: profile.id,
    fallbackProfileId: null,
  };
}

export function normalizeProviderState(
  input: Partial<FloatingProviderState> | null | undefined,
): FloatingProviderState {
  const raw = input ?? {};
  const profiles: FloatingProviderProfile[] = [];
  const seen = new Set<string>();
  if (Array.isArray(raw.profiles)) {
    for (const entry of raw.profiles) {
      if (!entry || typeof entry !== 'object') {
        continue;
      }
      const profile = normalizeProfile(entry);
      if (seen.has(profile.id)) {
        continue;
      }
      seen.add(profile.id);
      profiles.push(profile);
    }
  }
  if (profiles.length === 0) {
    return createDefaultProviderState();
  }
  const activeProfileId =
    typeof raw.activeProfileId === 'string' &&
    profiles.some(profile => profile.id === raw.activeProfileId)
      ? raw.activeProfileId
      : profiles[0].id;
  const fallbackProfileId =
    typeof raw.fallbackProfileId === 'string' &&
    raw.fallbackProfileId !== activeProfileId &&
    profiles.some(profile => profile.id === raw.fallbackProfileId)
      ? raw.fallbackProfileId
      : null;
  return { profiles, activeProfileId, fallbackProfileId };
}

export function getActiveProfile(
  state: FloatingProviderState,
): FloatingProviderProfile {
  return (
    state.profiles.find(profile => profile.id === state.activeProfileId) ??
    state.profiles[0]
  );
}

export function getFallbackProfile(
  state: FloatingProviderState,
): FloatingProviderProfile | null {
  if (!state.fallbackProfileId) {
    return null;
  }
  const fallback =
    state.profiles.find(profile => profile.id === state.fallbackProfileId) ??
    null;
  if (!fallback || fallback.id === state.activeProfileId) {
    return null;
  }
  return fallback;
}

export function updateProfile(
  state: FloatingProviderState,
  id: string,
  patch: Partial<FloatingProviderProfile>,
): FloatingProviderState {
  return {
    ...state,
    profiles: state.profiles.map(profile =>
      profile.id === id
        ? normalizeProfile({ ...profile, ...patch, id: profile.id })
        : profile,
    ),
  };
}

export function addProfile(
  state: FloatingProviderState,
  input: Partial<FloatingProviderProfile>,
): FloatingProviderState {
  const profile = createProfile(input);
  return {
    ...state,
    profiles: [...state.profiles, profile],
  };
}

export function duplicateProfile(
  state: FloatingProviderState,
  id: string,
): FloatingProviderState {
  const source = state.profiles.find(profile => profile.id === id);
  if (!source) {
    return state;
  }
  const copy = createProfile({
    ...source,
    id: undefined,
    name: `${source.name} copy`.slice(0, 60),
    apiKey: source.apiKey,
  });
  return { ...state, profiles: [...state.profiles, copy] };
}

export function renameProfile(
  state: FloatingProviderState,
  id: string,
  name: string,
): FloatingProviderState {
  const clean = cleanProfileName(name, '');
  if (!clean) {
    return state;
  }
  return updateProfile(state, id, { name: clean });
}

export function deleteProfile(
  state: FloatingProviderState,
  id: string,
): FloatingProviderState {
  if (state.profiles.length <= 1) {
    return state;
  }
  const profiles = state.profiles.filter(profile => profile.id !== id);
  const activeProfileId =
    state.activeProfileId === id ? profiles[0].id : state.activeProfileId;
  const fallbackProfileId =
    state.fallbackProfileId === id || state.fallbackProfileId === activeProfileId
      ? null
      : state.fallbackProfileId;
  return { profiles, activeProfileId, fallbackProfileId };
}

export function setActiveProfile(
  state: FloatingProviderState,
  id: string,
): FloatingProviderState {
  if (!state.profiles.some(profile => profile.id === id)) {
    return state;
  }
  return {
    ...state,
    activeProfileId: id,
    fallbackProfileId:
      state.fallbackProfileId === id ? null : state.fallbackProfileId,
  };
}

export function setFallbackProfile(
  state: FloatingProviderState,
  id: string | null,
): FloatingProviderState {
  if (!id || id === state.activeProfileId) {
    return { ...state, fallbackProfileId: null };
  }
  if (!state.profiles.some(profile => profile.id === id)) {
    return state;
  }
  return { ...state, fallbackProfileId: id };
}

export function cacheProfileModels(
  state: FloatingProviderState,
  id: string,
  models: DiscoveredModelInfo[],
  checkedAt: number = Date.now(),
): FloatingProviderState {
  return updateProfile(state, id, {
    cachedModels: normalizeDiscoveredModels(models).slice(0, MAX_CACHED_MODELS),
    lastCheckedAt: checkedAt,
  });
}

export function rememberRecentModel(
  state: FloatingProviderState,
  id: string,
  model: string,
): FloatingProviderState {
  const clean = sanitizeToken(model);
  const profile = state.profiles.find(item => item.id === id);
  if (!clean || !profile) {
    return state;
  }
  const recentModels = [
    clean,
    ...profile.recentModels.filter(item => item !== clean),
  ].slice(0, MAX_RECENT_MODELS);
  return updateProfile(state, id, { recentModels });
}

export function profileSupportsKeyless(profile: FloatingProviderProfile): boolean {
  return (
    profile.protocol === 'ollama' ||
    getProviderPreset(profile.presetId).keyOptional
  );
}

/** Convert a profile into the runtime chat settings. */
export function profileToSettings(
  profile: FloatingProviderProfile,
  base: Partial<FloatingSettings> = {},
): FloatingSettings {
  return {
    baseUrl: profile.baseUrl,
    apiKey: profile.apiKey,
    model: normalizeModelId(profile.model, profile.protocol),
    favoriteModels: base.favoriteModels ?? [],
    systemPrompt: typeof base.systemPrompt === 'string' ? base.systemPrompt : '',
    streaming: base.streaming ?? true,
    protocol: profile.protocol,
    reasoningEffort: profile.reasoningEffort,
    timeoutMs: profile.timeoutMs,
    customHeaders: profile.customHeaders,
  };
}

export interface ModelSwitchTarget {
  profileId: string;
  model: string;
  label: string;
}

/**
 * Entries that the floating card model chip cycles through:
 * active profile favorites, then the active model, then every other saved
 * provider profile ("Provider · Model").
 */
export function buildModelSwitchTargets(
  state: FloatingProviderState,
  favoriteModels: string[],
): ModelSwitchTarget[] {
  const active = getActiveProfile(state);
  const targets: ModelSwitchTarget[] = [];
  const seen = new Set<string>();
  const add = (profile: FloatingProviderProfile, model: string): void => {
    const clean = sanitizeToken(model);
    if (!clean) {
      return;
    }
    const key = `${profile.id}::${clean}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    targets.push({
      profileId: profile.id,
      model: clean,
      label: profile.id === active.id ? clean : `${profile.name} · ${clean}`,
    });
  };
  favoriteModels.forEach(model => add(active, model));
  if (active.model) {
    add(active, active.model);
  }
  for (const profile of state.profiles) {
    if (profile.id === active.id) {
      continue;
    }
    if (profile.model) {
      add(profile, profile.model);
    }
  }
  return targets;
}

export function nextModelSwitchTarget(
  targets: ModelSwitchTarget[],
  currentProfileId: string,
  currentModel: string,
): ModelSwitchTarget | null {
  if (targets.length === 0) {
    return null;
  }
  const cleanModel = sanitizeToken(currentModel);
  const index = targets.findIndex(
    target =>
      target.profileId === currentProfileId && target.model === cleanModel,
  );
  return targets[(index + 1) % targets.length];
}

/* -------------------------------------------------------------------------- */
/* JSON import / export                                                        */
/* -------------------------------------------------------------------------- */

export interface ExportedProviderProfile
  extends Omit<FloatingProviderProfile, 'apiKey'> {
  apiKey?: string;
}

export interface ExportedProviderConfig {
  app: 'bd-floating-assistant';
  version: 1;
  exportedAt: string;
  includesApiKeys: boolean;
  activeProfileId: string;
  fallbackProfileId: string | null;
  profiles: ExportedProviderProfile[];
}

export function exportProviderConfig(
  state: FloatingProviderState,
  includeApiKeys = false,
): string {
  const safe = normalizeProviderState(state);
  const payload: ExportedProviderConfig = {
    app: 'bd-floating-assistant',
    version: 1,
    exportedAt: new Date().toISOString(),
    includesApiKeys: includeApiKeys,
    activeProfileId: safe.activeProfileId,
    fallbackProfileId: safe.fallbackProfileId,
    profiles: safe.profiles.map(profile =>
      exportableProfile(profile, includeApiKeys),
    ),
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Fields that are allowed in an exported profile. Everything else, including
 * any custom system prompt / persona field and API keys, is stripped so a
 * private persona never leaves the phone through a provider config export.
 */
const EXPORTABLE_PROFILE_FIELDS = [
  'id',
  'name',
  'presetId',
  'protocol',
  'baseUrl',
  'model',
  'customHeaders',
  'reasoningEffort',
  'timeoutMs',
  'cachedModels',
  'lastCheckedAt',
  'recentModels',
] as const;

export function exportableProfile(
  profile: FloatingProviderProfile,
  includeApiKeys: boolean,
): ExportedProviderProfile {
  const source = profile as unknown as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const field of EXPORTABLE_PROFILE_FIELDS) {
    result[field] = source[field];
  }
  if (includeApiKeys) {
    result.apiKey = profile.apiKey;
  }
  return result as unknown as ExportedProviderProfile;
}

export interface ImportResult {
  state: FloatingProviderState;
  importedCount: number;
  includesApiKeys: boolean;
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function assertPlainObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be a JSON object.`);
  }
  return value as Record<string, unknown>;
}

function requireString(
  record: Record<string, unknown>,
  key: string,
  label: string,
): string {
  const value = record[key];
  if (typeof value !== 'string') {
    throw new Error(`${label}.${key} must be a string.`);
  }
  return value;
}

/**
 * Strictly validate an exported provider JSON string. Throws a readable error
 * for malformed JSON or invalid fields. Never accepts unknown key styles.
 */
export function parseProviderConfig(
  jsonText: string,
  baseState?: FloatingProviderState,
): ImportResult {
  const text = typeof jsonText === 'string' ? jsonText.trim() : '';
  if (!text) {
    throw new Error('Paste the exported JSON first.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('That is not valid JSON. Paste the full exported config.');
  }
  const root = assertPlainObject(parsed, 'Config');
  const version = root.version;
  if (version !== 1) {
    throw new Error('Unsupported config version. Expected version 1.');
  }
  if (!Array.isArray(root.profiles) || root.profiles.length === 0) {
    throw new Error('Config has no profiles array.');
  }
  if (root.profiles.length > 100) {
    throw new Error('Config has too many profiles (max 100).');
  }
  const importedProfiles: FloatingProviderProfile[] = [];
  let includesApiKeys = false;
  const seenIds = new Set<string>();
  root.profiles.forEach((entry, index) => {
    const label = `profiles[${index}]`;
    const record = assertPlainObject(entry, label);
    for (const key of Object.keys(record)) {
      if (FORBIDDEN_KEYS.has(key)) {
        throw new Error(`${label} has a forbidden key.`);
      }
    }
    const name = requireString(record, 'name', label);
    const baseUrl = requireString(record, 'baseUrl', label);
    const model = requireString(record, 'model', label);
    if (!sanitizeInline(name)) {
      throw new Error(`${label}.name cannot be empty.`);
    }
    if (!normalizeBaseUrl(baseUrl)) {
      throw new Error(`${label}.baseUrl must be a valid URL.`);
    }
    if (record.protocol !== undefined && record.protocol !== null) {
      if (
        record.protocol !== 'openai-compatible' &&
        record.protocol !== 'anthropic' &&
        record.protocol !== 'ollama'
      ) {
        throw new Error(`${label}.protocol is not supported.`);
      }
    }
    if (record.timeoutMs !== undefined) {
      if (
        typeof record.timeoutMs !== 'number' ||
        !Number.isFinite(record.timeoutMs) ||
        record.timeoutMs < 1000 ||
        record.timeoutMs > 600000
      ) {
        throw new Error(`${label}.timeoutMs must be a number between 1000 and 600000.`);
      }
    }
    if (record.customHeaders !== undefined) {
      assertPlainObject(record.customHeaders, `${label}.customHeaders`);
    }
    if (record.cachedModels !== undefined && !Array.isArray(record.cachedModels)) {
      throw new Error(`${label}.cachedModels must be an array.`);
    }
    if (record.apiKey !== undefined && typeof record.apiKey !== 'string') {
      throw new Error(`${label}.apiKey must be a string when present.`);
    }
    if (typeof record.apiKey === 'string' && record.apiKey.trim()) {
      includesApiKeys = true;
    }
    let profile = normalizeProfile({
      ...(record as Partial<FloatingProviderProfile>),
      model,
      id: undefined,
    });
    if (seenIds.has(profile.id)) {
      profile = normalizeProfile({ ...profile, id: makeProfileId() });
    }
    seenIds.add(profile.id);
    importedProfiles.push(profile);
  });
  const state = normalizeProviderState({
    profiles: importedProfiles,
    activeProfileId: importedProfiles[0].id,
    fallbackProfileId: null,
  });
  let merged = state;
  if (baseState) {
    // Merge with existing profiles. Existing ids are kept; imported profiles
    // get fresh ids when they collide, so nothing is overwritten.
    const existingIds = new Set(baseState.profiles.map(profile => profile.id));
    const mapped = importedProfiles.map(profile =>
      existingIds.has(profile.id)
        ? normalizeProfile({ ...profile, id: makeProfileId() })
        : profile,
    );
    merged = normalizeProviderState({
      profiles: [...baseState.profiles, ...mapped],
      activeProfileId: baseState.activeProfileId,
      fallbackProfileId: baseState.fallbackProfileId,
    });
  }
  return {
    state: merged,
    importedCount: importedProfiles.length,
    includesApiKeys,
  };
}

/** Cheap check used by the settings UI to enable/disable the Import button. */
export function isValidProviderConfig(jsonText: string): boolean {
  try {
    parseProviderConfig(jsonText);
    return true;
  } catch {
    return false;
  }
}

export function headersForProfile(
  profile: FloatingProviderProfile,
): Record<string, string> {
  return buildAuthHeaders(profile.protocol, profile.apiKey, profile.customHeaders);
}
