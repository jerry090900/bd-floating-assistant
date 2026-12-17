export interface FloatingSettings {
  baseUrl: string;
  apiKey: string;
  model: string;
  favoriteModels: string[];
  systemPrompt: string;
  streaming: boolean;
}

export const MAX_FAVORITE_MODELS = 3;
export const MAX_NOTES = 50;
export const MAX_HISTORY_MESSAGES = 20;

export const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
export const DEFAULT_MODEL = 'gpt-4o-mini';

export const DEFAULT_SETTINGS: FloatingSettings = {
  baseUrl: DEFAULT_BASE_URL,
  apiKey: '',
  model: DEFAULT_MODEL,
  favoriteModels: [],
  systemPrompt: '',
  streaming: true,
};

export interface FloatingSettingsValidation {
  code: 'missing_settings' | 'invalid_url';
  message: string;
}

export function normalizeBaseUrl(input: string): string {
  let url = input.trim();
  if (!url) {
    return '';
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
    url = `https://${url}`;
  }
  return url.replace(/\/+$/, '');
}

/** Accepts a base URL (".../v1") or a full ".../chat/completions" URL. */
export function buildChatCompletionsUrl(baseUrl: string): string {
  const base = normalizeBaseUrl(baseUrl);
  if (!base) {
    return '';
  }
  if (/\/chat\/completions$/i.test(base)) {
    return base;
  }
  return `${base}/chat/completions`;
}

export function isLocalBaseUrl(baseUrl: string): boolean {
  const match = /^https?:\/\/([^/:?#]+)/i.exec(baseUrl.trim());
  if (!match) {
    return false;
  }
  const host = match[1].toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '10.0.2.2' ||
    host === '[::1]' ||
    host === '::1'
  ) {
    return true;
  }
  if (host.startsWith('192.168.') || host.startsWith('10.')) {
    return true;
  }
  const privateMatch = /^172\.(\d+)\./.exec(host);
  if (privateMatch) {
    const second = Number(privateMatch[1]);
    return second >= 16 && second <= 31;
  }
  return false;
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
    const clean = entry.trim();
    if (clean && !result.includes(clean)) {
      result.push(clean);
    }
    if (result.length >= MAX_FAVORITE_MODELS) {
      break;
    }
  }
  return result;
}

export function normalizeSettings(
  input: Partial<FloatingSettings> | null | undefined,
): FloatingSettings {
  const raw = input ?? {};
  const model =
    typeof raw.model === 'string' && raw.model.trim()
      ? raw.model.trim()
      : DEFAULT_SETTINGS.model;
  return {
    baseUrl: normalizeBaseUrl(
      typeof raw.baseUrl === 'string'
        ? raw.baseUrl
        : DEFAULT_SETTINGS.baseUrl,
    ),
    apiKey: typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '',
    model,
    favoriteModels: normalizeFavoriteModels(raw.favoriteModels),
    systemPrompt:
      typeof raw.systemPrompt === 'string' ? raw.systemPrompt.trim() : '',
    streaming:
      typeof raw.streaming === 'boolean'
        ? raw.streaming
        : DEFAULT_SETTINGS.streaming,
  };
}

export function validateSettings(
  input: FloatingSettings,
): FloatingSettingsValidation | null {
  const settings = normalizeSettings(input);
  if (!settings.baseUrl) {
    return {
      code: 'missing_settings',
      message: 'Add a Base URL in the app Settings.',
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
      message: 'Add a model name in the app Settings.',
    };
  }
  if (!settings.apiKey && !isLocalBaseUrl(settings.baseUrl)) {
    return {
      code: 'missing_settings',
      message: 'Add your API key in the app Settings.',
    };
  }
  return null;
}

export function maxFavoritesReached(
  settings: FloatingSettings,
  model?: string,
): boolean {
  const target = (model ?? settings.model).trim();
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
  const target = (modelOverride ?? settings.model).trim();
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
  const index = clean.indexOf(currentModel.trim());
  const nextIndex = index < 0 ? 0 : (index + 1) % clean.length;
  return clean[nextIndex];
}

export function maskApiKey(key: string): string {
  const clean = key.trim();
  if (!clean) {
    return '(none)';
  }
  if (clean.length <= 8) {
    return '••••';
  }
  return `${clean.slice(0, 3)}…${clean.slice(-4)}`;
}
