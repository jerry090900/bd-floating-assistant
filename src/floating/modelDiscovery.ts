import { testConnection } from './apiClient';
import {
  classifyHttpStatus,
  FloatingApiError,
  friendlyErrorMessage,
  mapTransportError,
} from './errors';
import {
  buildAuthHeaders,
  buildModelEndpointCandidates,
  isOllamaLikeUrl,
  normalizeBaseUrl,
  parseModelList,
  redactSecrets,
  sanitizeToken,
  type DiscoveredModelInfo,
  type FloatingProtocol,
} from './providerEndpoint';

export interface FetchModelsParams {
  baseUrl: string;
  apiKey?: string;
  protocol?: FloatingProtocol;
  customHeaders?: Record<string, string>;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

export interface FetchModelsResult {
  models: DiscoveredModelInfo[];
  endpoint: string;
  attempts: string[];
}

const DEFAULT_MODELS_TIMEOUT_MS = 20000;

function isAbortLike(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const name = String((error as { name?: unknown }).name ?? '');
  const message = String((error as { message?: unknown }).message ?? '');
  return name === 'AbortError' || /\babort/i.test(message);
}

async function readBody(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return '';
  }
}

function parseJsonOrThrow(text: string, url: string): unknown {
  const clean = text.trim();
  if (!clean) {
    return { data: [] };
  }
  try {
    return JSON.parse(clean);
  } catch {
    throw new FloatingApiError(
      'bad_response',
      `Malformed JSON from ${url}. The server answered, but not with a model list. Check the Base URL.`,
      { url, detail: clean.slice(0, 200) },
    );
  }
}

/**
 * Find and load all models for an endpoint. Tries candidate URLs in order:
 * - OpenRouter prefers GET /models/user (verifies the key), then /models
 * - root hosts also try /v1/models
 * - Ollama tries /api/tags, then /v1/models
 * - Anthropic uses GET /v1/models with x-api-key + anthropic-version
 * Never throws away a useful server message. Never exposes the API key.
 */
export async function fetchAvailableModels(
  params: FetchModelsParams,
): Promise<FetchModelsResult> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const baseUrl = normalizeBaseUrl(params.baseUrl);
  const protocol: FloatingProtocol =
    params.protocol ??
    (isOllamaLikeUrl(baseUrl) ? 'ollama' : 'openai-compatible');
  const apiKey = sanitizeToken(params.apiKey ?? '');
  if (!baseUrl) {
    throw new FloatingApiError(
      'invalid_url',
      'Base URL must start with http:// or https:// and include a host.',
    );
  }
  const candidates = buildModelEndpointCandidates(baseUrl, protocol);
  if (candidates.length === 0) {
    throw new FloatingApiError(
      'invalid_url',
      'Base URL must start with http:// or https:// and include a host.',
    );
  }
  const attempts: string[] = [];
  let lastError: FloatingApiError | null = null;
  const timeoutMs = params.timeoutMs ?? DEFAULT_MODELS_TIMEOUT_MS;

  for (const candidate of candidates) {
    if (params.signal?.aborted) {
      throw new FloatingApiError('aborted', 'Stopped.');
    }
    attempts.push(candidate.url);
    const headers = buildAuthHeaders(
      candidate.kind === 'anthropic' ? 'anthropic' : 'openai-compatible',
      apiKey,
      params.customHeaders,
    );
    if (candidate.kind === 'ollama') {
      delete headers.Authorization;
      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }
    }
    headers.Accept = 'application/json';

    const controller =
      typeof AbortController === 'undefined' ? null : new AbortController();
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      try {
        controller?.abort();
      } catch {
        // Ignore abort failures.
      }
    }, timeoutMs);
    const onExternalAbort = (): void => {
      try {
        controller?.abort();
      } catch {
        // Ignore abort failures.
      }
    };
    params.signal?.addEventListener?.('abort', onExternalAbort);

    try {
      let response: Response;
      try {
        response = await fetchImpl(candidate.url, {
          method: 'GET',
          headers,
          signal: controller?.signal ?? params.signal,
        });
      } catch (error) {
        if (params.signal?.aborted) {
          throw new FloatingApiError('aborted', 'Stopped.');
        }
        if (timedOut || isAbortLike(error)) {
          throw new FloatingApiError(
            'timeout',
            `Timeout after ${Math.round(timeoutMs / 1000)} seconds at ${candidate.url}. Check the Base URL and your connection.`,
            { url: candidate.url, attemptedUrls: [...attempts] },
          );
        }
        const mapped = mapTransportError(error, candidate.url);
        throw new FloatingApiError(mapped.code, mapped.message, {
          status: mapped.status,
          detail: mapped.detail,
          url: candidate.url,
          attemptedUrls: [...attempts],
        });
      }

      const bodyText = await readBody(response);
      if (!response.ok) {
        const error = classifyHttpStatus(
          response.status,
          bodyText,
          candidate.url,
        );
        // 401/403 mean the key itself failed: stop and report immediately.
        if (response.status === 401 || response.status === 403) {
          throw new FloatingApiError(error.code, error.message, {
            status: error.status,
            detail: error.detail,
            url: candidate.url,
            attemptedUrls: [...attempts],
          });
        }
        // Path not found / method not allowed: try the next candidate.
        if (
          response.status === 404 ||
          response.status === 405 ||
          response.status === 400 ||
          response.status === 501
        ) {
          lastError = new FloatingApiError(error.code, error.message, {
            status: error.status,
            detail: error.detail,
            url: candidate.url,
            attemptedUrls: [...attempts],
          });
          continue;
        }
        throw new FloatingApiError(error.code, error.message, {
          status: error.status,
          detail: error.detail,
          url: candidate.url,
          attemptedUrls: [...attempts],
        });
      }

      let payload: unknown;
      try {
        payload = parseJsonOrThrow(bodyText, candidate.url);
      } catch (parseError) {
        lastError =
          parseError instanceof FloatingApiError
            ? parseError
            : new FloatingApiError(
                'bad_response',
                `Malformed JSON from ${candidate.url}.`,
                { url: candidate.url },
              );
        continue;
      }
      const models = parseModelList(payload, candidate.kind);
      if (models.length === 0 && candidates.length > 1) {
        // Some servers answer 200 with an empty list on the wrong path.
        lastError = new FloatingApiError(
          'not_found',
          `No models at ${candidate.url}.${bodyText.trim() ? ` Server said: ${bodyText.trim().slice(0, 200)}` : ''}`,
          { url: candidate.url, attemptedUrls: [...attempts] },
        );
        continue;
      }
      return { models, endpoint: candidate.url, attempts };
    } finally {
      clearTimeout(timeoutId);
      params.signal?.removeEventListener?.('abort', onExternalAbort);
    }
  }

  if (lastError) {
    throw new FloatingApiError(lastError.code, lastError.message, {
      status: lastError.status,
      detail: lastError.detail,
      url: lastError.url,
      attemptedUrls: attempts,
    });
  }
  throw new FloatingApiError(
    'not_found',
    `No model list endpoint answered at ${baseUrl}.`,
    { attemptedUrls: attempts },
  );
}

/* -------------------------------------------------------------------------- */
/* Debounced auto loader with race protection                                  */
/* -------------------------------------------------------------------------- */

export interface AutoFetchCallbacks {
  onLoading?: (loading: boolean) => void;
  onModels?: (result: FetchModelsResult) => void;
  onError?: (error: FloatingApiError) => void;
}

export interface AutoFetchOptions extends AutoFetchCallbacks {
  debounceMs?: number;
  fetchModels?: (params: FetchModelsParams) => Promise<FetchModelsResult>;
}

export interface AutoModelFetcher {
  /** Schedule a fetch after the debounce delay. Restarts on every call. */
  schedule(params: FetchModelsParams): void;
  /** Run now, cancel any pending timer and abort an in-flight request. */
  refresh(params: FetchModelsParams): Promise<FetchModelsResult | null>;
  /** Cancel timer and abort in-flight request. */
  cancel(): void;
  isLoading(): boolean;
  destroy(): void;
}

/**
 * Auto model loader:
 * - waits ~700 ms after the last keystroke (debounce)
 * - aborts the previous request
 * - ignores stale out-of-order responses (request id check)
 */
export function createAutoModelFetcher(
  options: AutoFetchOptions = {},
): AutoModelFetcher {
  const debounceMs = options.debounceMs ?? 700;
  const runFetch = options.fetchModels ?? fetchAvailableModels;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let controller: AbortController | null = null;
  let requestId = 0;
  let loading = false;

  const setLoading = (next: boolean): void => {
    if (loading !== next) {
      loading = next;
      options.onLoading?.(next);
    }
  };

  const abortInFlight = (): void => {
    if (controller) {
      try {
        controller.abort();
      } catch {
        // Ignore abort failures.
      }
      controller = null;
    }
  };

  const clearTimer = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const run = async (
    params: FetchModelsParams,
    id: number,
  ): Promise<FetchModelsResult | null> => {
    if (id !== requestId) {
      return null;
    }
    setLoading(true);
    let localController: AbortController | null = null;
    if (typeof AbortController !== 'undefined') {
      localController = new AbortController();
      controller = localController;
    }
    try {
      const result = await runFetch({
        ...params,
        signal: localController?.signal ?? params.signal,
      });
      if (id !== requestId) {
        // A newer request started while this one was in flight. Ignore it.
        return null;
      }
      setLoading(false);
      options.onModels?.(result);
      return result;
    } catch (error) {
      if (id !== requestId) {
        return null;
      }
      setLoading(false);
      const apiError =
        error instanceof FloatingApiError
          ? error
          : new FloatingApiError('unknown', friendlyErrorMessage(error));
      options.onError?.(apiError);
      return null;
    } finally {
      if (controller === localController) {
        controller = null;
      }
    }
  };

  return {
    schedule(params: FetchModelsParams): void {
      clearTimer();
      abortInFlight();
      const id = ++requestId;
      timer = setTimeout(() => {
        timer = null;
        run(params, id).catch(() => undefined);
      }, debounceMs);
    },
    refresh(params: FetchModelsParams): Promise<FetchModelsResult | null> {
      clearTimer();
      abortInFlight();
      const id = ++requestId;
      return run(params, id);
    },
    cancel(): void {
      clearTimer();
      requestId += 1;
      abortInFlight();
      setLoading(false);
    },
    isLoading(): boolean {
      return loading;
    },
    destroy(): void {
      this.cancel();
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Two-step connection test                                                    */
/* -------------------------------------------------------------------------- */

export interface ProviderConnectionTestInput {
  baseUrl: string;
  apiKey?: string;
  model: string;
  protocol?: FloatingProtocol;
  customHeaders?: Record<string, string>;
  /** Budget for the models check and the chat ping. */
  timeoutMs?: number;
  /** Override for the models check only. */
  modelsTimeoutMs?: number;
  /** Override for the small chat ping only. */
  chatTimeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface ProviderConnectionTestResult {
  models: DiscoveredModelInfo[];
  modelsEndpoint: string;
  modelsStatus: 'ok';
  keyCheck: 'ok' | 'failed';
  chatReply?: string;
  chatError?: string;
  chatStatus?: number;
  attemptedUrls: string[];
  /** Wall time of the whole test, so the app can show it was quick. */
  elapsedMs?: number;
}

async function chatPing(
  input: ProviderConnectionTestInput,
  timeoutMs: number,
): Promise<string> {
  return testConnection(
    {
      baseUrl: input.baseUrl,
      apiKey: input.apiKey ?? '',
      model: input.model,
      protocol: input.protocol,
      customHeaders: input.customHeaders,
      timeoutMs,
    },
    input.fetchImpl,
  );
}

/**
 * Two clear checks:
 * 1. Models check: GET the models endpoint (count + parsed models).
 * 2. Key/chat ping: tiny max_tokens:1 chat call, so invalid keys are caught
 *    even on gateways where /models is public.
 */
export async function testProviderConnection(
  input: ProviderConnectionTestInput,
  fetchImpl: typeof fetch = fetch,
): Promise<ProviderConnectionTestResult> {
  const startedAt = Date.now();
  // Keep the test short: a valid provider answers in a second or two. The
  // models check and the chat ping get their own budgets, so a slow chat
  // endpoint never hides a good model list.
  const budgetMs = input.timeoutMs ?? 12000;
  const modelsTimeoutMs = input.modelsTimeoutMs ?? Math.min(budgetMs, 10000);
  const chatTimeoutMs = input.chatTimeoutMs ?? Math.min(budgetMs, 8000);
  const apiKey = (input.apiKey ?? '').trim();
  const modelsResult = await fetchAvailableModels({
    baseUrl: input.baseUrl,
    apiKey,
    protocol: input.protocol,
    customHeaders: input.customHeaders,
    timeoutMs: modelsTimeoutMs,
    fetchImpl,
  });
  if (!apiKey && input.protocol !== 'anthropic') {
    // A keyless local profile cannot run a key check that means anything.
    return {
      models: modelsResult.models,
      modelsEndpoint: modelsResult.endpoint,
      modelsStatus: 'ok',
      keyCheck: 'ok',
      chatReply: 'Keyless profile',
      chatStatus: 200,
      attemptedUrls: modelsResult.attempts,
      elapsedMs: Date.now() - startedAt,
    };
  }
  try {
    const reply = await chatPing(
      { ...input, protocol: input.protocol, fetchImpl },
      chatTimeoutMs,
    );
    return {
      models: modelsResult.models,
      modelsEndpoint: modelsResult.endpoint,
      modelsStatus: 'ok',
      keyCheck: 'ok',
      chatReply: reply,
      chatStatus: 200,
      attemptedUrls: modelsResult.attempts,
      elapsedMs: Date.now() - startedAt,
    };
  } catch (error) {
    const apiError =
      error instanceof FloatingApiError
        ? error
        : new FloatingApiError('unknown', friendlyErrorMessage(error));
    if (apiError.code === 'auth') {
      // A rejected key must always surface as an invalid key.
      throw new FloatingApiError('auth', apiError.message, {
        status: apiError.status,
        detail: apiError.detail,
        url: apiError.url,
        attemptedUrls: modelsResult.attempts,
      });
    }
    const suffix =
      apiError.code === 'timeout'
        ? ' The model list loaded, so the Base URL is right. Raise the timeout or try another model.'
        : ' The model list loaded, so the Base URL is right.';
    return {
      models: modelsResult.models,
      modelsEndpoint: modelsResult.endpoint,
      modelsStatus: 'ok',
      keyCheck: 'failed',
      chatError: `${redactSecrets(apiError.message, apiKey)}${suffix}`,
      chatStatus: apiError.status,
      attemptedUrls: modelsResult.attempts,
      elapsedMs: Date.now() - startedAt,
    };
  }
}
