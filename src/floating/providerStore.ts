import {
  isFloatingProtocol,
  isLocalBaseUrl,
  normalizeBaseUrl,
  parseModelList,
  sanitizeCustomHeaders,
  sanitizeInline,
  sanitizeToken,
  trimBaseUrl,
  type DiscoveredModelInfo,
  type FloatingProtocol,
} from './providerEndpoint';
import {
  DEFAULT_PROTOCOL,
  normalizeSettings,
  validateSettings,
  type FloatingSettings,
} from './settings';
import type { FloatingModelSwitchTarget } from './types';

export const PROVIDER_STORE_VERSION = 2;
export const MAX_PROFILES = { value: 12 };
export const MAX_DISCOVERED_MODELS = { value: 200 };

export interface ProviderProfile {
  id: string;
  name: string;
  protocol: FloatingProtocol;
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  customHeaders: Record<string, string>;
  favoriteModels: string[];
  discoveredModels: DiscoveredModelInfo[];
  /** 
   * Local provider system prompt / persona for this profile. Never exported
   * by default: exportProviderConfig strips it unless explicitly kept out.
   */
  systemPrompt?: string;
}

export interface ProviderState {
  version: number;
  activeProfileId: string;
  fallbackProfileId: string | null;
  profiles: ProviderProfile[];
  recentModels: Record<string, string[]>;
}

export interface ProviderConfigExport {
  format: 'bd-floating-assistant-provider-config';
  version: number;
  exportedAt: string;
  activeProfileId: string;
  fallbackProfileId: string | null;
  profiles: Array<Record<string, unknown>>;
}

/** Profile fields safe to write into provider config backup files. */
const EXPORTABLE_PROFILE_FIELDS = [
  'id',
  'name',
  'protocol',
  'baseUrl',
  'apiKey',
  'model',
  'timeoutMs',
  'customHeaders',
  'favoriteModels',
  'discoveredModels',
] as const;

/**
 * Return a copy of a profile safe for export. The local persona/systemPrompt
 * is never included. API keys are cleared unless includeApiKeys is true.
 */
export function exportableProfile(
  profile: ProviderProfile,
  includeApiKeys: boolean,
): Record<string, unknown> {
  const source = profile as unknown as Record<string, unknown>;
  const output: Record<string, unknown> = {};
  for (const field of EXPORTABLE_PROFILE_FIELDS) {
    output[field] = source[field];
  }
  output.apiKey = includeApiKeys ? profile.apiKey : '';
  return output;
}

function newProfileId(): string {
  return `profile-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

function normalizeProtocol(
  value: unknown,
  baseUrl: string,
): FloatingProtocol {
  if (isFloatingProtocol(value)) {
    return value;
  }
  return isLocalBaseUrl(baseUrl) ? 'ollama' : DEFAULT_PROTOCOL;
}

export function normalizeTimeoutMs(value: unknown): number {
  const numeric = typeof value === 'string' ? Number(value.trim()) : value;
  if (typeof numeric === 'number' && Number.isFinite(numeric)) {
    return Math.min(180_000, Math.max(5_000, Math.round(numeric)));
  }
  return 0;
}

export function sanitizeFavoriteModels(input: unknown): string[] {
  if (!Array.isArray(input)) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of input) {
    const id = sanitizeToken(item);
    if (!id || seen.has(id)) {
      continue;
    }
    seen.add(id);
    result.push(id);
  }
  return result.slice(0, 40);
}

export function normalizeProfile(
  input: Partial<ProviderProfile>,
  index = 0,
): ProviderProfile {
  const baseUrl = normalizeBaseUrl(String(input.baseUrl ?? ''));
  const protocol = normalizeProtocol(input.protocol, baseUrl);
  const timeoutMs = normalizeTimeoutMs(input.timeoutMs);
  const name =
    sanitizeInline(input.name).slice(0, 60) ||
    `Provider ${index + 1}`;
  const id = sanitizeToken(input.id) || newProfileId();
  const profile: ProviderProfile = {
    id,
    name,
    protocol,
    baseUrl,
    apiKey: sanitizeToken(input.apiKey),
    model: sanitizeToken(input.model),
    timeoutMs: timeoutMs > 0 ? timeoutMs : 0,
    customHeaders: sanitizeCustomHeaders(input.customHeaders),
    favoriteModels: sanitizeFavoriteModels(input.favoriteModels),
    discoveredModels: Array.isArray(input.discoveredModels)
      ? input.discoveredModels.slice(0, MAX_DISCOVERED_MODELS.value)
      : [],
  };
  if (typeof input.systemPrompt === 'string' && input.systemPrompt.trim()) {
    profile.systemPrompt = input.systemPrompt;
  }
  return profile;
}

export function validateProfile(
  profile: ProviderProfile,
  options: { allowMissingModel?: boolean; allowMissingKey?: boolean } = {},
): string | null {
  const baseUrl = trimBaseUrl(profile.baseUrl);
  if (!baseUrl) {
    return 'Base URL is required.';
  }
  if (!/^https?:\/\/[^\s/]+/i.test(baseUrl)) {
    return 'Base URL must start with https:// (for example https://api.openai.com/v1).';
  }
  const isLocal = isLocalBaseUrl(baseUrl);
  if (/^http:\/\//i.test(baseUrl) && !isLocal) {
    return 'Base URL must use HTTPS. Use http only for localhost or a local test server.';
  }
  if (profile.protocol === 'anthropic' && !isLocal && !/anthropic\.com/i.test(baseUrl)) {
    return 'Protocol Anthropic works with https://api.anthropic.com (or a local test server).';
  }
  const key = sanitizeToken(profile.apiKey);
  if (!key && profile.protocol !== 'ollama' && !isLocal && !options.allowMissingKey) {
    return 'API key is required for this provider.';
  }
  const model = sanitizeToken(profile.model);
  if (!model && !options.allowMissingModel) {
    return 'Model name is required.';
  }
  return null;
}

export function profileToSettings(
  profile: ProviderProfile,
  current: FloatingSettings,
): FloatingSettings {
  return normalizeSettings({
    ...current,
    protocol: profile.protocol,
    baseUrl: profile.baseUrl,
    apiKey: profile.apiKey,
    model: profile.model,
    timeoutMs: profile.timeoutMs > 0 ? profile.timeoutMs : current.timeoutMs,
    customHeaders: profile.customHeaders,
    favoriteModels: profile.favoriteModels,
    systemPrompt: profile.systemPrompt ?? current.systemPrompt,
  });
}

export function fallbackProfileToSettings(
  profile: ProviderProfile,
  current: FloatingSettings,
): FloatingSettings {
  return normalizeSettings({
    ...profileToSettings(profile, current),
    systemPrompt: current.systemPrompt,
  });
}

/** Read-only settings for a fallback profile, never using the active key for another host. */
export function fallbackProfileForRequest(
  profile: ProviderProfile,
  current: FloatingSettings,
): FloatingSettings {
  const settings = profileToSettings(profile, current);
  // Fallback must carry its own key unless it points at the same Base URL.
  if (
    profile.protocol !== 'ollama' &&
    !isLocalBaseUrl(settings.baseUrl) &&
    normalizeBaseUrl(profile.baseUrl).toLowerCase() !==
      normalizeBaseUrl(current.baseUrl).toLowerCase()
  ) {
    settings.apiKey = profile.apiKey.trim();
  }
  return settings;
}

export function createDefaultProfile(
  input: {
    protocol?: FloatingProtocol;
    baseUrl: string;
    apiKey?: string;
    model: string;
    timeoutMs?: number;
  },
  name = 'My provider',
): ProviderProfile {
  return normalizeProfile({
    name,
    protocol: input.protocol ?? DEFAULT_PROTOCOL,
    baseUrl: input.baseUrl,
    apiKey: input.apiKey ?? '',
    model: input.model,
    timeoutMs: input.timeoutMs,
  });
}

export function createDefaultProviderState(
  settingsInput: FloatingSettings,
): ProviderState {
  const settings = normalizeSettings(settingsInput);
  const profile = normalizeProfile(
    {
      name: profileNameFor(settings),
      protocol: settings.protocol,
      baseUrl: settings.baseUrl,
      apiKey: settings.apiKey,
      model: settings.model,
      timeoutMs: settings.timeoutMs,
      customHeaders: settings.customHeaders,
      favoriteModels: settings.favoriteModels,
      systemPrompt: settings.systemPrompt,
    },
    0,
  );
  return {
    version: PROVIDER_STORE_VERSION,
    activeProfileId: profile.id,
    fallbackProfileId: null,
    profiles: [profile],
    recentModels: {},
  };
}

export function profileNameFor(settings: FloatingSettings): string {
  if (settings.protocol === 'anthropic') {
    return 'Anthropic';
  }
  if (settings.protocol === 'ollama') {
    return 'Ollama (local)';
  }
  const base = settings.baseUrl.toLowerCase();
  if (base.includes('openrouter.ai')) {
    return 'OpenRouter';
  }
  if (base.includes('groq.com')) {
    return 'Groq';
  }
  if (base.includes('deepseek.com')) {
    return 'DeepSeek';
  }
  if (base.includes('generativelanguage.googleapis.com')) {
    return 'Google Gemini';
  }
  if (base.includes('localhost') || base.includes('10.0.2.2')) {
    return 'Local server';
  }
  return 'OpenAI-compatible';
}

export function getActiveProfile(state: ProviderState): ProviderProfile | undefined {
  return state.profiles.find(profile => profile.id === state.activeProfileId);
}

export function getFallbackProfile(
  state: ProviderState,
): ProviderProfile | undefined {
  if (!state.fallbackProfileId) {
    return undefined;
  }
  const fallback = state.profiles.find(
    profile => profile.id === state.fallbackProfileId,
  );
  if (!fallback || fallback.id === state.activeProfileId) {
    return undefined;
  }
  return fallback;
}

export function setActiveProfile(
  state: ProviderState,
  profileId: string,
): ProviderState {
  if (!state.profiles.some(profile => profile.id === profileId)) {
    return state;
  }
  if (profileId === state.activeProfileId) {
    return state;
  }
  const fallbackProfileId =
    state.fallbackProfileId === profileId ? null : state.fallbackProfileId;
  return { ...state, activeProfileId: profileId, fallbackProfileId };
}

export function setFallbackProfile(
  state: ProviderState,
  profileId: string | null,
): ProviderState {
  if (profileId === null) {
    return state.fallbackProfileId === null
      ? state
      : { ...state, fallbackProfileId: null };
  }
  if (
    profileId === state.activeProfileId ||
    !state.profiles.some(profile => profile.id === profileId)
  ) {
    return state;
  }
  return state.fallbackProfileId === profileId
    ? state
    : { ...state, fallbackProfileId: profileId };
}

export function addProfile(
  state: ProviderState,
  profileInput: Partial<ProviderProfile>,
): { state: ProviderState; profile: ProviderProfile } {
  const profile = normalizeProfile(profileInput, state.profiles.length);
  if (state.profiles.length >= MAX_PROFILES.value) {
    return { state, profile };
  }
  return {
    state: { ...state, profiles: [...state.profiles, profile] },
    profile,
  };
}

export function updateProfile(
  state: ProviderState,
  profileId: string,
  patch: Partial<ProviderProfile>,
): ProviderState {
  let changed = false;
  const profiles = state.profiles.map(profile => {
    if (profile.id !== profileId) {
      return profile;
    }
    const merged: Partial<ProviderProfile> = { ...profile, ...patch, id: profile.id };
    if (patch.systemPrompt !== undefined) {
      merged.systemPrompt = patch.systemPrompt.trim()
        ? patch.systemPrompt
        : undefined;
    }
    const next = normalizeProfile(merged);
    if (JSON.stringify(next) !== JSON.stringify(profile)) {
      changed = true;
    }
    return next;
  });
  return changed ? { ...state, profiles } : state;
}

export function removeProfile(
  state: ProviderState,
  profileId: string,
): ProviderState {
  if (state.profiles.length <= 1) {
    return state;
  }
  const remaining = state.profiles.filter(profile => profile.id !== profileId);
  if (remaining.length === state.profiles.length) {
    return state;
  }
  const activeProfileId =
    state.activeProfileId === profileId
      ? remaining[0].id
      : state.activeProfileId;
  const fallbackProfileId =
    state.fallbackProfileId === profileId ? null : state.fallbackProfileId;
  const recentModels = { ...state.recentModels };
  delete recentModels[profileId];
  return {
    ...state,
    activeProfileId,
    fallbackProfileId,
    profiles: remaining,
    recentModels,
  };
}

export function rememberRecentModel(
  state: ProviderState,
  profileId: string,
  modelId: string,
): ProviderState {
  const clean = sanitizeToken(modelId);
  if (!clean || !state.profiles.some(profile => profile.id === profileId)) {
    return state;
  }
  const existing = state.recentModels[profileId] ?? [];
  const next = [clean, ...existing.filter(item => item !== clean)].slice(0, 8);
  if (
    existing.length === next.length &&
    existing.every((item, index) => item === next[index])
  ) {
    return state;
  }
  return {
    ...state,
    recentModels: { ...state.recentModels, [profileId]: next },
  };
}

export function normalizeProviderState(
  input: unknown,
  settingsFallback: FloatingSettings,
): ProviderState {
  const raw =
    input && typeof input === 'object'
      ? (input as Partial<ProviderState>)
      : null;
  if (!raw || !Array.isArray(raw.profiles) || raw.profiles.length === 0) {
    return createDefaultProviderState(settingsFallback);
  }
  const seen = new Set<string>();
  const profiles: ProviderProfile[] = [];
  for (const item of raw.profiles) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const profile = normalizeProfile(item as Partial<ProviderProfile>, profiles.length);
    if (seen.has(profile.id)) {
      continue;
    }
    seen.add(profile.id);
    profiles.push(profile);
    if (profiles.length >= MAX_PROFILES.value) {
      break;
    }
  }
  if (profiles.length === 0) {
    return createDefaultProviderState(settingsFallback);
  }
  const activeProfileId = profiles.some(
    profile => profile.id === raw.activeProfileId,
  )
    ? (raw.activeProfileId as string)
    : profiles[0].id;
  const fallbackProfileId =
    typeof raw.fallbackProfileId === 'string' &&
    raw.fallbackProfileId !== activeProfileId &&
    profiles.some(profile => profile.id === raw.fallbackProfileId)
      ? raw.fallbackProfileId
      : null;
  const recentModels: Record<string, string[]> = {};
  if (raw.recentModels && typeof raw.recentModels === 'object') {
    for (const [profileId, models] of Object.entries(raw.recentModels)) {
      if (!profiles.some(profile => profile.id === profileId)) {
        continue;
      }
      const clean = sanitizeFavoriteModels(models).slice(0, 8);
      if (clean.length > 0) {
        recentModels[profileId] = clean;
      }
    }
  }
  return {
    version: PROVIDER_STORE_VERSION,
    activeProfileId,
    fallbackProfileId,
    profiles,
    recentModels,
  };
}

export function exportProviderConfig(
  state: ProviderState,
  options: { includeApiKeys?: boolean } = {},
): ProviderConfigExport {
  const includeApiKeys = options.includeApiKeys === true;
  return {
    format: 'bd-floating-assistant-provider-config',
    version: PROVIDER_STORE_VERSION,
    exportedAt: new Date().toISOString(),
    activeProfileId: state.activeProfileId,
    fallbackProfileId: state.fallbackProfileId,
    profiles: state.profiles.map(profile =>
      exportableProfile(profile, includeApiKeys),
    ),
  };
}

export interface ImportResult {
  state: ProviderState;
  importedProfiles: number;
  error: string | null;
}

export function importProviderConfig(
  text: string,
  current: ProviderState,
): ImportResult {
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return { state: current, importedProfiles: 0, error: 'Invalid JSON.' };
  }
  if (!payload || typeof payload !== 'object') {
    return { state: current, importedProfiles: 0, error: 'Invalid config.' };
  }
  const raw = payload as Partial<ProviderConfigExport>;
  if (!Array.isArray(raw.profiles)) {
    return { state: current, importedProfiles: 0, error: 'Invalid config.' };
  }
  const seen = new Set<string>();
  const incoming: ProviderProfile[] = [];
  raw.profiles.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object') {
      return;
    }
    const profile = normalizeProfile(entry as Partial<ProviderProfile>, index);
    if (seen.has(profile.id)) {
      profile.id = newProfileId();
    }
    seen.add(profile.id);
    incoming.push(profile);
  });
  if (incoming.length === 0) {
    return { state: current, importedProfiles: 0, error: 'Invalid config.' };
  }
  const existingIds = new Set(current.profiles.map(profile => profile.id));
  let profiles = [...current.profiles];
  let importedProfiles = 0;
  for (const profile of incoming) {
    if (profiles.length >= MAX_PROFILES.value) {
      break;
    }
    if (existingIds.has(profile.id)) {
      profiles = profiles.map(item => (item.id === profile.id ? profile : item));
    } else {
      profiles.push(profile);
      existingIds.add(profile.id);
    }
    importedProfiles += 1;
  }
  if (importedProfiles === 0) {
    return {
      state: current,
      importedProfiles: 0,
      error: `The profile limit (${MAX_PROFILES.value}) is reached.`,
    };
  }
  const activeProfileId = profiles.some(
    profile => profile.id === raw.activeProfileId,
  )
    ? (raw.activeProfileId as string)
    : current.activeProfileId;
  const fallbackProfileId =
    typeof raw.fallbackProfileId === 'string' &&
    raw.fallbackProfileId !== activeProfileId &&
    profiles.some(profile => profile.id === raw.fallbackProfileId)
      ? raw.fallbackProfileId
      : current.fallbackProfileId;
  return {
    state: {
      ...current,
      activeProfileId,
      fallbackProfileId,
      profiles,
    },
    importedProfiles,
    error: null,
  };
}

export interface ModelSwitchTarget {
  profileId: string;
  profileName: string;
  model: string;
  label: string;
}

/** Build the ordered list of models that the bubble can cycle through. */
export function buildModelSwitchTargets(
  state: ProviderState,
  extraModels: string[] = [],
): ModelSwitchTarget[] {
  const targets: ModelSwitchTarget[] = [];
  const seen = new Set<string>();
  const add = (profile: ProviderProfile, modelInput: string): void => {
    const model = sanitizeToken(modelInput);
    if (!model) {
      return;
    }
    const key = `${profile.id}\u0000${model}`;
    if (seen.has(key)) {
      return;
    }
    // Only the active profile can be switched to, because switching
    // profiles silently would change the provider and API key.
    if (profile.id !== state.activeProfileId) {
      return;
    }
    seen.add(key);
    const label = model;
    targets.push({
      profileId: profile.id,
      profileName: profile.name,
      model,
      label,
    });
  };
  const active = getActiveProfile(state);
  if (active) {
    add(active, active.model);
    for (const model of active.favoriteModels) {
      add(active, model);
    }
    for (const model of state.recentModels[active.id] ?? []) {
      add(active, model);
    }
    for (const model of extraModels) {
      add(active, model);
    }
  }
  return targets;
}

export function nextModelSwitchTarget(
  targets: FloatingModelSwitchTarget[],
  activeProfileId: string,
  currentModel: string,
): FloatingModelSwitchTarget | null {
  if (targets.length === 0) {
    return null;
  }
  const current = sanitizeToken(currentModel);
  const index = targets.findIndex(
    target =>
      target.profileId === activeProfileId && target.model === current,
  );
  if (index === -1) {
    return targets[0];
  }
  return targets[(index + 1) % targets.length];
}

export function parseDiscoveredModelsPayload(
  payload: unknown,
  kind: 'openai' | 'anthropic' | 'ollama',
): DiscoveredModelInfo[] {
  return parseModelList(payload, kind);
}

export function isProfileUsable(profile: ProviderProfile): boolean {
  if (validateProfile(profile, { allowMissingModel: true })) {
    return false;
  }
  const settings = normalizeSettings({
    protocol: profile.protocol,
    baseUrl: profile.baseUrl,
    apiKey: profile.apiKey,
    model: profile.model || 'placeholder',
    timeoutMs: profile.timeoutMs || 30_000,
    customHeaders: profile.customHeaders,
    favoriteModels: profile.favoriteModels,
  });
  return validateSettings(settings) === null;
}
