/**
 * URL, key and endpoint helpers for every supported API protocol.
 *
 * Pure TypeScript only (no React Native imports) so Jest can test it directly.
 */

export type FloatingProtocol = 'openai-compatible' | 'anthropic' | 'ollama';

export const FLOATING_PROTOCOLS: readonly FloatingProtocol[] = [
  'openai-compatible',
  'anthropic',
  'ollama',
];

export function isFloatingProtocol(value: unknown): value is FloatingProtocol {
  return (
    value === 'openai-compatible' ||
    value === 'anthropic' ||
    value === 'ollama'
  );
}

const INVISIBLE_CHARS = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF\u00A0]/g;

/** Remove invisible characters, newlines and outer spaces. Keeps inner spaces. */
export function sanitizeInline(input: unknown): string {
  if (typeof input !== 'string') {
    return '';
  }
  return input
    .replace(INVISIBLE_CHARS, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Remove all spaces too. Used for Base URLs, API keys and model IDs. */
export function sanitizeToken(input: unknown): string {
  return sanitizeInline(input).replace(/\s+/g, '');
}

/**
 * Normalize a Base URL:
 * - trim spaces, invisible characters and newlines
 * - add https:// when the scheme is missing
 * - strip trailing slashes and collapse double slashes
 * - strip a pasted /chat/completions, /messages or /models suffix
 * - collapse repeated /v1/v1 to /v1
 */
export function normalizeBaseUrl(input: string): string {
  let url = sanitizeToken(input);
  if (!url) {
    return '';
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
    url = `https://${url}`;
  }
  const match = /^(https?):\/\/([^/?#]+)([^?#]*)(\?[^#]*)?$/i.exec(url);
  if (!match) {
    return url.replace(/\/+$/, '');
  }
  // Enforce HTTPS for non-local hosts. Cleartext HTTP stays only for local
  // test servers (localhost, 10.0.2.2, private LAN addresses).
  const requestedScheme = match[1].toLowerCase();
  const host = match[2];
  const scheme =
    requestedScheme === 'http' && !isLocalHost(host) ? 'https' : requestedScheme;
  const query = match[4] ?? '';
  let path = (match[3] ?? '').replace(/\/{2,}/g, '/').replace(/\/+$/, '');
  path = path.replace(/\/chat\/completions$/i, '');
  path = path.replace(/\/messages$/i, '');
  path = path.replace(/\/models(?:\/user)?$/i, '');
  path = path.replace(/(?:\/v\d+(?:beta)?)+(?=\/|$)/i, segment => {
    const first = /\/v\d+(?:beta)?/i.exec(segment);
    return first ? first[0].toLowerCase() : segment;
  });
  path = path.replace(/\/{2,}/g, '/').replace(/\/+$/, '');
  return `${scheme}://${host}${path}${query}`;
}

/** Re-exported for settings.ts so the URL rules live in one place. */
export const trimBaseUrl = normalizeBaseUrl;

function isLocalHost(hostInput: string): boolean {
  // Drop an optional :port suffix; keep IPv6 brackets.
  const host = hostInput.trim().toLowerCase().replace(/:\d+$/, '');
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

export function isLocalBaseUrl(baseUrl: string): boolean {
  const match = /^https?:\/\/([^/:?#]+)/i.exec(baseUrl.trim());
  if (!match) {
    return false;
  }
  return isLocalHost(match[1]);
}

export function isOpenRouterBase(baseUrl: string): boolean {
  const clean = normalizeBaseUrl(baseUrl).toLowerCase();
  return /^https?:\/\/openrouter\.ai(\/|$)/.test(clean);
}

export function isOllamaLikeUrl(baseUrl: string): boolean {
  const clean = normalizeBaseUrl(baseUrl).toLowerCase();
  return /:11434(\/|$)/.test(clean) || /\/api\/tags/.test(clean);
}

export function isAnthropicBase(baseUrl: string): boolean {
  const clean = normalizeBaseUrl(baseUrl).toLowerCase();
  return /^https?:\/\/api\.anthropic\.com(\/|$)/.test(clean);
}

function basePath(baseUrl: string): string {
  const match = /^https?:\/\/[^/]+(\/[^?#]*)?/i.exec(baseUrl);
  return (match?.[1] ?? '').replace(/\/+$/, '');
}

/**
 * Anthropic base URL with /v1. "https://api.anthropic.com" becomes
 * "https://api.anthropic.com/v1"; ".../v1" stays as is.
 */
export function anthropicApiBase(baseUrl: string): string {
  const base = normalizeBaseUrl(baseUrl);
  if (!base) {
    return '';
  }
  const path = basePath(base);
  if (/\/v1$/i.test(path)) {
    return base;
  }
  return `${base}/v1`;
}

/**
 * Message endpoint for the selected protocol.
 * - openai-compatible: "<base>/chat/completions" (adds /v1 when base has no path)
 * - ollama: "<base>/v1/chat/completions" (OpenAI-compatible Ollama endpoint)
 * - anthropic: "<base>/v1/messages"
 */
export function buildChatCompletionsUrl(
  baseUrl: string,
  protocol: FloatingProtocol = 'openai-compatible',
): string {
  const base = normalizeBaseUrl(baseUrl);
  if (!base) {
    return '';
  }
  if (/\/chat\/completions$/i.test(base)) {
    return base;
  }
  if (protocol === 'anthropic') {
    return `${anthropicApiBase(base)}/messages`;
  }
  if (protocol === 'ollama') {
    return `${base}/v1/chat/completions`;
  }
  if (!basePath(base)) {
    return `${base}/v1/chat/completions`;
  }
  return `${base}/chat/completions`;
}

export type ModelEndpointKind = 'openai' | 'anthropic' | 'ollama';

export interface ModelEndpointCandidate {
  url: string;
  kind: ModelEndpointKind;
  verifiesKey: boolean;
}

/**
 * Candidate model-list URLs in priority order. The app tries each one until
 * one answers, so pasted root hosts and missing /v1 do not break discovery.
 */
export function buildModelEndpointCandidates(
  baseUrl: string,
  protocol: FloatingProtocol = 'openai-compatible',
): ModelEndpointCandidate[] {
  const base = normalizeBaseUrl(baseUrl);
  if (!base) {
    return [];
  }
  const candidates: ModelEndpointCandidate[] = [];
  const add = (
    url: string,
    kind: ModelEndpointKind,
    verifiesKey = false,
  ): void => {
    if (!candidates.some(item => item.url === url)) {
      candidates.push({ url, kind, verifiesKey });
    }
  };
  const path = basePath(base);

  if (protocol === 'ollama' || isOllamaLikeUrl(base)) {
    if (/\/v1$/i.test(path)) {
      add(`${base}/models`, 'openai');
      add(`${base.slice(0, -3)}/api/tags`, 'ollama');
    } else {
      add(`${base}/api/tags`, 'ollama');
      add(`${base}/v1/models`, 'openai');
      add(`${base}/models`, 'openai');
    }
    return candidates;
  }

  if (protocol === 'anthropic') {
    const apiBase = anthropicApiBase(base);
    add(`${apiBase}/models`, 'anthropic');
    if (apiBase !== base) {
      add(`${base}/models`, 'anthropic');
    }
    return candidates;
  }

  if (isOpenRouterBase(base)) {
    add(`${base}/models/user`, 'openai', true);
    add(`${base}/models`, 'openai');
    return candidates;
  }

  const hasVersionPath = /\/v\d+(?:beta)?(?:\/|$)/i.test(path);
  add(`${base}/models`, 'openai');
  if (!hasVersionPath) {
    add(`${base}/v1/models`, 'openai');
  } else if (/^\/api\/v\d+(?:beta)?$/i.test(path)) {
    // Gateways such as https://host/api/v1 often serve the list one level up,
    // so try the version-free path too before giving up.
    const withoutVersion = base.replace(/\/v\d+(?:beta)?(?:\/|$)/i, '');
    if (withoutVersion && withoutVersion !== base) {
      add(`${withoutVersion}/models`, 'openai');
      add(`${withoutVersion}/v1/models`, 'openai');
    }
  }
  return candidates;
}

/** Normalize a model ID for the chat call (never breaks IDs that need a prefix). */
export function normalizeModelId(
  model: string,
  protocol: FloatingProtocol = 'openai-compatible',
): string {
  const clean = sanitizeToken(model);
  if (!clean) {
    return '';
  }
  if (protocol === 'openai-compatible' && /^models\//i.test(clean)) {
    return clean.replace(/^models\//i, '');
  }
  return clean;
}

/** Build request headers for the selected protocol. Never logs the key. */
export function buildAuthHeaders(
  protocol: FloatingProtocol,
  apiKey: string,
  customHeaders: Record<string, string> = {},
): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(customHeaders)) {
    const name = sanitizeInline(key);
    const cleanValue = sanitizeInline(value);
    if (name && cleanValue) {
      headers[name] = cleanValue;
    }
  }
  const key = sanitizeToken(apiKey);
  if (protocol === 'anthropic') {
    headers['anthropic-version'] = '2023-06-01';
    if (key) {
      headers['x-api-key'] = key;
    }
    if (!headers.accept && !headers.Accept) {
      headers.Accept = 'application/json';
    }
    return headers;
  }
  if (key) {
    headers.Authorization = `Bearer ${key}`;
  }
  if (!headers.Accept && !headers.accept) {
    headers.Accept = 'application/json';
  }
  return headers;
}

export function sanitizeCustomHeaders(
  input: unknown,
): Record<string, string> {
  const result: Record<string, string> = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return result;
  }
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (typeof value !== 'string') {
      continue;
    }
    const name = sanitizeInline(key).replace(/[^A-Za-z0-9-_]/g, '');
    const cleanValue = sanitizeInline(value);
    if (name && cleanValue) {
      result[name] = cleanValue;
    }
  }
  return result;
}

export function parseCustomHeadersJson(
  text: string,
): { headers: Record<string, string>; error: string | null } {
  const clean = text.trim();
  if (!clean) {
    return { headers: {}, error: null };
  }
  try {
    const parsed: unknown = JSON.parse(clean);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        headers: {},
        error: 'Custom headers must be a JSON object, for example {"HTTP-Referer":"https://app.example"}.',
      };
    }
    for (const value of Object.values(parsed as Record<string, unknown>)) {
      if (typeof value !== 'string') {
        return {
          headers: {},
          error: 'Every custom header value must be a string.',
        };
      }
    }
    return { headers: sanitizeCustomHeaders(parsed), error: null };
  } catch {
    return {
      headers: {},
      error: 'Custom headers are not valid JSON.',
    };
  }
}

/* -------------------------------------------------------------------------- */
/* Model list parsing                                                          */
/* -------------------------------------------------------------------------- */

export interface DiscoveredModelInfo {
  id: string;
  label?: string;
  contextLength?: number;
  free?: boolean;
  /** Images in the input. Kept for older saved lists. */
  vision?: boolean;
  /** `/models` metadata said the model can reason. */
  reasoning?: boolean;
  /** `/models` metadata said the model can call tools. */
  tools?: boolean;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function readString(record: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return '';
}

function readNumber(record: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      return value;
    }
    if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
      const parsed = Number(value.trim());
      if (parsed > 0) {
        return parsed;
      }
    }
  }
  return undefined;
}

function isFreeModel(
  id: string,
  record: Record<string, unknown>,
): boolean | undefined {
  if (/:free$/i.test(id) || /\(free\)$/i.test(id)) {
    return true;
  }
  const pricing = asRecord(record.pricing);
  if (pricing) {
    const prompt = pricing.prompt;
    const completion = pricing.completion;
    const zero = (value: unknown): boolean =>
      value === 0 || value === '0' || value === '0.0' || value === '0.00';
    if (zero(prompt) && (completion === undefined || zero(completion))) {
      return true;
    }
    if (prompt !== undefined && completion !== undefined) {
      return false;
    }
  }
  return undefined;
}

function supportedParameters(record: Record<string, unknown>): string[] {
  const list = record.supported_parameters ?? record.supportedParameters;
  return Array.isArray(list)
    ? list.map(item => String(item).toLowerCase())
    : [];
}

function hasVision(
  id: string,
  record: Record<string, unknown>,
): boolean | undefined {
  const architecture = asRecord(record.architecture);
  const modalities =
    (architecture?.input_modalities as unknown) ??
    record.input_modalities ??
    record.modalities;
  if (Array.isArray(modalities)) {
    const list = modalities.map(item => String(item).toLowerCase());
    if (list.some(item => item === 'image' || item === 'vision')) {
      return true;
    }
  }
  if (record.vision === true) {
    return true;
  }
  const capabilities = asRecord(record.capabilities);
  if (capabilities?.vision === true || capabilities?.images === true) {
    return true;
  }
  if (/:free$/i.test(id)) {
    return undefined;
  }
  return undefined;
}

/** `supported_parameters` / `capabilities` say the model reasons. */
function hasReasoning(record: Record<string, unknown>): boolean | undefined {
  const capabilities = asRecord(record.capabilities);
  if (record.reasoning === true || capabilities?.reasoning === true) {
    return true;
  }
  const params = supportedParameters(record);
  if (
    params.some(
      item =>
        item === 'reasoning' ||
        item === 'include_reasoning' ||
        item === 'reasoning_effort',
    )
  ) {
    return true;
  }
  return undefined;
}

/** `supported_parameters` / `capabilities` say the model can call tools. */
function hasTools(record: Record<string, unknown>): boolean | undefined {
  const capabilities = asRecord(record.capabilities);
  if (record.tools === true || capabilities?.tools === true) {
    return true;
  }
  const params = supportedParameters(record);
  if (params.some(item => item === 'tools' || item === 'tool_choice')) {
    return true;
  }
  return undefined;
}

function modelFromEntry(
  entry: unknown,
  kind: ModelEndpointKind,
): DiscoveredModelInfo | null {
  if (typeof entry === 'string') {
    const id = entry.trim();
    return id ? { id: stripModelPrefix(id, kind) } : null;
  }
  const record = asRecord(entry);
  if (!record) {
    return null;
  }
  const rawId = readString(record, ['id', 'name', 'model', 'key', 'slug']);
  if (!rawId) {
    return null;
  }
  const id = stripModelPrefix(rawId, kind);
  const label = readString(record, ['display_name', 'displayName', 'label']);
  const contextLength = readNumber(record, [
    'context_length',
    'context_window',
    'max_context_length',
    'max_input_tokens',
    'inputTokenLimit',
  ]);
  const topProvider = asRecord(record.top_provider);
  const resolvedContext =
    contextLength ??
    (topProvider
      ? readNumber(topProvider, ['context_length', 'context_window'])
      : undefined);
  const info: DiscoveredModelInfo = { id };
  if (label && label !== id) {
    info.label = label;
  }
  if (resolvedContext) {
    info.contextLength = resolvedContext;
  }
  const free = isFreeModel(rawId, record);
  if (free !== undefined) {
    info.free = free;
  }
  const vision = hasVision(rawId, record);
  if (vision !== undefined) {
    info.vision = vision;
  }
  const reasoning = hasReasoning(record);
  if (reasoning !== undefined) {
    info.reasoning = reasoning;
  }
  const tools = hasTools(record);
  if (tools !== undefined) {
    info.tools = tools;
  }
  return info;
}

function stripModelPrefix(id: string, kind: ModelEndpointKind): string {
  if (kind === 'openai' && /^models\//i.test(id)) {
    return id.replace(/^models\//i, '');
  }
  return id;
}

/**
 * Parse every common model list shape:
 * - { data: [{ id, name, context_length, ... }] }
 * - { models: [{ name | id, ... }] } (Ollama /api/tags, Gemini)
 * - raw array [ ... ]
 * Deduplicates by id and sorts by id.
 */
export function parseModelList(
  payload: unknown,
  kind: ModelEndpointKind = 'openai',
): DiscoveredModelInfo[] {
  let entries: unknown[] = [];
  if (Array.isArray(payload)) {
    entries = payload;
  } else {
    const record = asRecord(payload);
    if (!record) {
      return [];
    }
    if (Array.isArray(record.data)) {
      entries = record.data;
    } else if (Array.isArray(record.models)) {
      entries = record.models;
    } else if (Array.isArray(record.result)) {
      entries = record.result;
    }
  }
  const seen = new Set<string>();
  const models: DiscoveredModelInfo[] = [];
  for (const entry of entries) {
    const info = modelFromEntry(entry, kind);
    if (!info || !info.id || seen.has(info.id)) {
      continue;
    }
    seen.add(info.id);
    models.push(info);
  }
  models.sort((a, b) => a.id.localeCompare(b.id));
  return models;
}

/** Keep only metadata-only entries, safe to store in profile cache. */
export function normalizeDiscoveredModels(
  input: unknown,
): DiscoveredModelInfo[] {
  if (!Array.isArray(input)) {
    return [];
  }
  const seen = new Set<string>();
  const result: DiscoveredModelInfo[] = [];
  for (const entry of input) {
    const record = asRecord(entry);
    const id = record ? sanitizeToken(record.id) : '';
    if (!id || seen.has(id)) {
      continue;
    }
    seen.add(id);
    const info: DiscoveredModelInfo = { id };
    if (typeof record?.label === 'string' && record.label.trim()) {
      info.label = record.label.trim();
    }
    if (
      typeof record?.contextLength === 'number' &&
      Number.isFinite(record.contextLength) &&
      record.contextLength > 0
    ) {
      info.contextLength = Math.round(record.contextLength);
    }
    if (typeof record?.free === 'boolean') {
      info.free = record.free;
    }
    if (typeof record?.vision === 'boolean') {
      info.vision = record.vision;
    }
    if (typeof record?.reasoning === 'boolean') {
      info.reasoning = record.reasoning;
    }
    if (typeof record?.tools === 'boolean') {
      info.tools = record.tools;
    }
    result.push(info);
  }
  return result;
}

export function formatContextLength(tokens: number): string {
  const short = (value: number): string =>
    value.toFixed(1).replace(/\.0$/, '');
  if (tokens >= 1_000_000) {
    return `${short(tokens / 1_000_000)}M`;
  }
  if (tokens >= 1000) {
    return `${short(tokens / 1000)}k`;
  }
  return String(tokens);
}

/* -------------------------------------------------------------------------- */
/* Secret redaction + diagnostics                                              */
/* -------------------------------------------------------------------------- */

export function maskApiKeyForLogs(key: string): string {
  const clean = sanitizeToken(key);
  if (!clean) {
    return '(none)';
  }
  if (clean.length <= 8) {
    return '••••';
  }
  return `${clean.slice(0, 3)}…${clean.slice(-4)}`;
}

/** Remove API keys and tokens from any text before it is shown or copied. */
export function redactSecrets(text: string, apiKey = ''): string {
  let output = typeof text === 'string' ? text : String(text ?? '');
  const key = sanitizeToken(apiKey);
  if (key.length >= 4) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    output = output.replace(new RegExp(escaped, 'g'), '[redacted]');
  }
  output = output.replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [redacted]');
  output = output.replace(
    /\b(sk|gsk|pk|rk|xai|hf|AIza|pplx|or)[-_A-Za-z0-9]{10,}\b/g,
    '[redacted]',
  );
  output = output.replace(
    /([?&](?:key|api_key|api-key|access_token|token)=)[^&\s]+/gi,
    '$1[redacted]',
  );
  output = output.replace(
    /\b(x-api-key|authorization)\s*[:=]\s*[^\s,;]+/gi,
    '$1: [redacted]',
  );
  return output;
}

export interface ConnectionDiagnosticsInput {
  errorMessage: string;
  protocol: FloatingProtocol;
  baseUrl: string;
  apiKey?: string;
  model?: string;
  status?: number;
  detail?: string;
  attemptedUrls?: string[];
  providerName?: string;
}

/** Plain-text diagnostics for the "Copy error details" button. No API keys. */
export function formatConnectionDiagnostics(
  input: ConnectionDiagnosticsInput,
): string {
  const lines: string[] = [];
  lines.push('BD Floating Assistant — connection details');
  if (input.providerName) {
    lines.push(`Provider: ${sanitizeInline(input.providerName)}`);
  }
  lines.push(`Protocol: ${input.protocol}`);
  lines.push(`Base URL: ${redactSecrets(normalizeBaseUrl(input.baseUrl) || '(empty)', input.apiKey)}`);
  if (input.model) {
    lines.push(`Model: ${sanitizeToken(input.model)}`);
  }
  lines.push(`API key: ${maskApiKeyForLogs(input.apiKey ?? '')}`);
  if (typeof input.status === 'number' && input.status > 0) {
    lines.push(`HTTP status: ${input.status}`);
  }
  if (input.attemptedUrls && input.attemptedUrls.length > 0) {
    lines.push('Tried URLs:');
    input.attemptedUrls.forEach(url => {
      lines.push(`- ${redactSecrets(url, input.apiKey)}`);
    });
  }
  lines.push(`Error: ${redactSecrets(input.errorMessage, input.apiKey)}`);
  if (input.detail) {
    lines.push(`Server said: ${redactSecrets(input.detail, input.apiKey)}`);
  }
  return lines.join('\n');
}
