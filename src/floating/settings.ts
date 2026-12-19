import {
  isFloatingProtocol,
  isLocalBaseUrl,
  normalizeBaseUrl,
  sanitizeCustomHeaders,
  sanitizeInline,
  sanitizeToken,
  type FloatingProtocol,
} from './providerEndpoint';
import { normalizeLocalPersona } from './persona';
import { findProviderByBaseUrl, getProviderPreset } from './providers';

export {
  buildChatCompletionsUrl,
  isLocalBaseUrl,
  normalizeBaseUrl,
} from './providerEndpoint';

export type FloatingReasoningEffort =
  | 'default'
  | 'none'
  | 'low'
  | 'medium'
  | 'high';

export const FLOATING_REASONING_EFFORTS: readonly FloatingReasoningEffort[] = [
  'default',
  'none',
  'low',
  'medium',
  'high',
];

export interface FloatingSettings {
  baseUrl: string;
  apiKey: string;
  model: string;
  favoriteModels: string[];
  systemPrompt: string;
  streaming: boolean;
  protocol: FloatingProtocol;
  reasoningEffort: FloatingReasoningEffort;
  timeoutMs: number;
  customHeaders: Record<string, string>;
}

export const MAX_FAVORITE_MODELS = 3;
export const MAX_NOTES = 50;
export const MAX_HISTORY_MESSAGES = 20;

export const DEFAULT_TIMEOUT_MS = 25000;
export const MIN_TIMEOUT_MS = 5000;
export const MAX_TIMEOUT_MS = 180000;

export const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
export const DEFAULT_MODEL = 'gpt-4o-mini';

export const DEFAULT_SETTINGS: FloatingSettings = {
  baseUrl: DEFAULT_BASE_URL,
  apiKey: '',
  model: DEFAULT_MODEL,
  favoriteModels: [],
  systemPrompt: '',
  streaming: true,
  protocol: 'openai-compatible',
  reasoningEffort: 'default',
  timeoutMs: DEFAULT_TIMEOUT_MS,
  customHeaders: {},
};

export interface FloatingSettingsValidation {
  code: 'missing_settings' | 'invalid_url';
  message: string;
}

export function normalizeModel(value: unknown): string {
  return sanitizeToken(value);
}

export function normalizeFavoriteModels(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const result: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') {
      continue;
    }
    const clean = sanitizeToken(entry);
    if (clean && !result.includes(clean)) {
      result.push(clean);
    }
    if (result.length >= MAX_FAVORITE_MODELS) {
      break;
    }
  }
  return result;
}

export function normalizeReasoningEffort(
  value: unknown,
): FloatingReasoningEffort {
  return FLOATING_REASONING_EFFORTS.includes(value as FloatingReasoningEffort)
    ? (value as FloatingReasoningEffort)
    : 'default';
}

export function normalizeTimeoutMs(value: unknown): number {
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+$/.test(value.trim())
        ? Number(value.trim())
        : NaN;
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_TIMEOUT_MS;
  }
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.round(parsed)));
}

export function normalizeSettings(
  input: Partial<FloatingSettings> | null | undefined,
): FloatingSettings {
  const raw = input ?? {};
  const baseUrl = normalizeBaseUrl(
    typeof raw.baseUrl === 'string'
      ? raw.baseUrl
      : DEFAULT_SETTINGS.baseUrl,
  );
  const rawModel = normalizeModel(raw.model);
  const model = rawModel || DEFAULT_SETTINGS.model;
  const protocol: FloatingProtocol = isFloatingProtocol(raw.protocol)
    ? raw.protocol
    : baseUrl
      ? getProviderPreset(findProviderByBaseUrl(baseUrl)).protocol
      : DEFAULT_SETTINGS.protocol;
  return {
    baseUrl,
    apiKey: sanitizeToken(raw.apiKey),
    model,
    favoriteModels: normalizeFavoriteModels(raw.favoriteModels),
    systemPrompt: normalizeLocalPersona(raw.systemPrompt),
    streaming:
      typeof raw.streaming === 'boolean'
        ? raw.streaming
        : DEFAULT_SETTINGS.streaming,
    protocol,
    reasoningEffort: normalizeReasoningEffort(raw.reasoningEffort),
    timeoutMs: normalizeTimeoutMs(raw.timeoutMs),
    customHeaders: sanitizeCustomHeaders(raw.customHeaders),
  };
}

export function validateSettings(
  input: FloatingSettings,
): FloatingSettingsValidation | null {
  const settings = normalizeSettings(input);
  if (!settings.baseUrl) {
    return {
      code: 'missing_settings',
      message: 'Add a Base URL in the API settings.',
    };
  }
  const match = /^https?:\/\/([^/?#\s]+)/i.exec(settings.baseUrl);
  const hostPart = match ? match[1] : '';
  const hostIsValid =
    /^[A-Za-z0-9.-]+(:\d{1,5})?$/.test(hostPart) ||
    /^\[[0-9a-fA-F:]+\](:\d{1,5})?$/.test(hostPart);
  if (!match || !hostIsValid) {
    return {
      code: 'invalid_url',
      message:
        'Base URL must start with http:// or https:// and include a host.',
    };
  }
  if (!settings.model) {
    return {
      code: 'missing_settings',
      message: 'Add or pick a model in the API settings.',
    };
  }
  const keyOptional =
    isLocalBaseUrl(settings.baseUrl) || settings.protocol === 'ollama';
  if (!settings.apiKey && !keyOptional) {
    return {
      code: 'missing_settings',
      message: 'Add your API key in the API settings.',
    };
  }
  if (!settings.apiKey && !isLocalBaseUrl(settings.baseUrl)) {
    // Remote Ollama servers may still ask for a key; warn clearly on use.
  }
  return null;
}

export function maxFavoritesReached(
  settings: FloatingSettings,
  model?: string,
): boolean {
  const target = sanitizeToken(model ?? settings.model);
  if (!target || settings.favoriteModels.includes(target)) {
    return false;
  }
  return settings.favoriteModels.length >= MAX_FAVORITE_MODELS;
}

export function toggleFavoriteModel(
  input: FloatingSettings,
  modelOverride?: string,
): FloatingSettings {
  const settings = normalizeSettings(input);
  const target = sanitizeToken(modelOverride ?? settings.model);
  if (!target) {
    return settings;
  }
  const favorites = [...settings.favoriteModels];
  const existing = favorites.indexOf(target);
  if (existing >= 0) {
    favorites.splice(existing, 1);
  } else {
    if (favorites.length >= MAX_FAVORITE_MODELS) {
      return settings;
    }
    favorites.push(target);
  }
  return normalizeSettings({ ...settings, favoriteModels: favorites });
}

export function cycleFavoriteModel(
  currentModel: string,
  favorites: string[],
): string {
  const clean = normalizeFavoriteModels(favorites);
  if (clean.length === 0) {
    return currentModel;
  }
  const index = clean.indexOf(sanitizeToken(currentModel));
  const nextIndex = index < 0 ? 0 : (index + 1) % clean.length;
  return clean[nextIndex];
}

export function maskApiKey(key: string): string {
  const clean = sanitizeToken(key);
  if (!clean) {
    return '(none)';
  }
  if (clean.length <= 8) {
    return '••••';
  }
  return `${clean.slice(0, 3)}…${clean.slice(-4)}`;
}

export { sanitizeInline };
