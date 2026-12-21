import {
  classifyHttpStatus,
  FloatingApiError,
  friendlyErrorMessage,
  mapTransportError,
} from './errors';
import {
  buildAuthHeaders,
  buildChatCompletionsUrl,
  normalizeBaseUrl,
  normalizeModelId,
  sanitizeToken,
  type FloatingProtocol,
} from './providerEndpoint';
import {
  MAX_HISTORY_MESSAGES,
  normalizeSettings,
  validateSettings,
  type FloatingSettings,
} from './settings';
import { DEFAULT_SYSTEM_PROMPT, normalizeLocalPersona } from './persona';
import { extractPayloadContent, extractPayloadError } from './sse';
import type { ChatTransport } from './transport';
import type { FloatingChatMessage, FloatingNote } from './types';

export { DEFAULT_SYSTEM_PROMPT } from './persona';

/**
 * Combine the local persona, notes saved via "Remember" and optional screen
 * context into one system prompt. An empty persona uses the neutral default.
 */
export function composeSystemPrompt(
  persona: string,
  notes: FloatingNote[],
  screenContext = '',
): string {
  const custom = normalizeLocalPersona(persona);
  const parts: string[] = [custom || DEFAULT_SYSTEM_PROMPT];
  const noteLines = notes
    .map(note => note.text.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(-20);
  if (noteLines.length > 0) {
    parts.push(
      `Things the user asked you to remember:\n${noteLines
        .map(line => `- ${line}`)
        .join('\n')}`,
    );
  }
  const screen = (screenContext ?? '').trim();
  if (screen) {
    parts.push(screen);
  }
  return parts.join('\n\n');
}

/** Keep only real user/assistant turns, newest last, capped at 20 messages. */
export function trimHistory(
  messages: FloatingChatMessage[],
): FloatingChatMessage[] {
  return messages
    .filter(
      message =>
        (message.role === 'user' || message.role === 'assistant') &&
        message.content.trim().length > 0,
    )
    .slice(-MAX_HISTORY_MESSAGES)
    .map(message => ({ role: message.role, content: message.content }));
}

export function buildMessages(params: {
  history: FloatingChatMessage[];
  prompt: string;
  systemPrompt: string;
}): FloatingChatMessage[] {
  const messages: FloatingChatMessage[] = [];
  const system = params.systemPrompt.trim();
  if (system) {
    messages.push({ role: 'system', content: system });
  }
  messages.push(...trimHistory(params.history));
  messages.push({ role: 'user', content: params.prompt.trim() });
  return messages;
}

/** Convert messages to Anthropic's shape (separate system + user/assistant). */
export function buildAnthropicBody(params: {
  model: string;
  messages: FloatingChatMessage[];
  stream: boolean;
  reasoningEffort?: FloatingSettings['reasoningEffort'];
  maxTokens?: number;
  systemOverride?: string;
}): Record<string, unknown> {
  const systemParts: string[] = [];
  const chatMessages: Array<{ role: 'user' | 'assistant'; content: string }> =
    [];
  for (const message of params.messages) {
    if (message.role === 'system') {
      if (message.content.trim()) {
        systemParts.push(message.content.trim());
      }
      continue;
    }
    const role = message.role === 'assistant' ? 'assistant' : 'user';
    const content = message.content.trim();
    if (!content) {
      continue;
    }
    // Anthropic needs alternating roles; merge consecutive same-role turns.
    const previous = chatMessages[chatMessages.length - 1];
    if (previous && previous.role === role) {
      previous.content = `${previous.content}\n\n${content}`;
    } else {
      chatMessages.push({ role, content });
    }
  }
  if (params.systemOverride && params.systemOverride.trim()) {
    systemParts.unshift(params.systemOverride.trim());
  }
  if (chatMessages.length === 0) {
    chatMessages.push({ role: 'user', content: 'Hi' });
  }
  const body: Record<string, unknown> = {
    model: normalizeModelId(params.model, 'anthropic'),
    max_tokens: params.maxTokens ?? (params.stream ? 1024 : 512),
    messages: chatMessages,
    stream: params.stream,
  };
  const system = systemParts.join('\n\n').trim();
  if (system) {
    body.system = system;
  }
  return body;
}

/** Optional fields some OpenAI-compatible servers reject with HTTP 400. */
const OPTIONAL_REQUEST_FIELDS = ['reasoning_effort', 'max_tokens'] as const;

/** Remove optional fields that a strict server may not support. */
export function stripOptionalRequestFields(
  body: Record<string, unknown>,
): { body: Record<string, unknown>; stripped: string[] } {
  const next: Record<string, unknown> = { ...body };
  const stripped: string[] = [];
  for (const field of OPTIONAL_REQUEST_FIELDS) {
    if (field in next) {
      delete next[field];
      stripped.push(field);
    }
  }
  return { body: next, stripped };
}

/** True when an error says the server rejected an unsupported field. */
export function isUnsupportedFieldError(error: unknown): boolean {
  if (!(error instanceof FloatingApiError)) {
    return false;
  }
  if (error.code === 'aborted' || error.code === 'timeout') {
    return false;
  }
  const isBadRequest = error.code === 'bad_request' || error.status === 400;
  if (!isBadRequest) {
    return false;
  }
  const detail = `${error.message} ${error.detail ?? ''}`.toLowerCase();
  return /(unsupported|unknown|unrecognized|unrecognised|unexpected|extra|not allowed|not permitted|invalid)[\s\S]{0,60}(param|parameter|field|argument|property|input)|(param|parameter|field|argument)[\s\S]{0,30}(unsupported|unknown|unrecognized|not supported|not allowed)/.test(
    detail,
  );
}

/**
 * Build the request body for the selected protocol.
 * Only safe, widely supported fields are sent: never logprobs, logit_bias,
 * top_logprobs or messages[].name, so Groq/OpenRouter/DeepSeek/Gemini do not
 * reject the request with 400.
 */
export function buildRequestBody(
  settings: FloatingSettings,
  messages: FloatingChatMessage[],
  stream: boolean,
  options: { maxTokens?: number } = {},
): Record<string, unknown> {
  const clean = normalizeSettings(settings);
  if (clean.protocol === 'anthropic') {
    const body = buildAnthropicBody({
      model: clean.model,
      messages,
      stream,
      maxTokens: options.maxTokens,
    });
    return body;
  }
  const body: Record<string, unknown> = {
    model: normalizeModelId(clean.model, clean.protocol),
    messages: messages.map(message => ({
      role: message.role,
      content: message.content,
    })),
    stream,
  };
  if (typeof options.maxTokens === 'number') {
    body.max_tokens = options.maxTokens;
  }
  if (clean.reasoningEffort && clean.reasoningEffort !== 'default') {
    body.reasoning_effort = clean.reasoningEffort;
  }
  return body;
}

/** Headers for the selected protocol (auth + version + custom headers). */
export function buildRequestHeaders(
  settingsInput: Partial<FloatingSettings>,
): Record<string, string> {
  const settings = normalizeSettings(settingsInput);
  const headers = buildAuthHeaders(
    settings.protocol,
    settings.apiKey,
    settings.customHeaders,
  );
  headers['Content-Type'] = 'application/json';
  if (settings.protocol !== 'anthropic') {
    headers.Accept = 'text/event-stream, application/json';
  }
  return headers;
}

export interface SendChatParams {
  settings: FloatingSettings;
  history: FloatingChatMessage[];
  prompt: string;
  systemPrompt: string;
  transport: ChatTransport;
  onDelta?: (delta: string) => void;
}

export interface SendChatHandle {
  promise: Promise<string>;
  abort(): void;
}

/** Run one chat completion against the given transport. */
export function sendChat(params: SendChatParams): SendChatHandle {
  const settings = normalizeSettings(params.settings);
  const validation = validateSettings(settings);
  if (validation) {
    const promise = Promise.reject(
      new FloatingApiError(validation.code, validation.message),
    );
    return { promise, abort(): void {} };
  }

  let transportHandle: { abort(): void } | null = null;
  let settled = false;
  let aborted = false;
  let content = '';
  let resolvePromise!: (reply: string) => void;
  let rejectPromise!: (error: unknown) => void;
  const promise = new Promise<string>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });

  const settle = (action: () => void): void => {
    if (settled) {
      return;
    }
    settled = true;
    action();
  };
  const fail = (error: unknown): void => {
    settle(() => rejectPromise(error));
  };
  const succeed = (reply: string): void => {
    settle(() => resolvePromise(reply));
  };

  const url = buildChatCompletionsUrl(settings.baseUrl, settings.protocol);
  const messages = buildMessages({
    history: params.history,
    prompt: params.prompt,
    systemPrompt: params.systemPrompt,
  });
  const body = buildRequestBody(settings, messages, settings.streaming);
  const headers = buildRequestHeaders(settings);
  let retriedWithoutOptionalFields = false;

  const startAttempt = (attemptBody: Record<string, unknown>): void => {
    try {
      transportHandle = params.transport.stream(
        { url, apiKey: settings.apiKey, body: attemptBody, headers },
        {
          onDelta(delta) {
            if (settled || aborted || !delta) {
              return;
            }
            content += delta;
            params.onDelta?.(delta);
          },
          onDone(finalContent) {
            if (settled) {
              return;
            }
            const reply = (
              finalContent && finalContent.trim().length > 0
                ? finalContent
                : content
            ).trim();
            if (!reply) {
              fail(
                new FloatingApiError(
                  'empty_reply',
                  'The model returned an empty reply. Try again or check the model name.',
                ),
              );
              return;
            }
            succeed(reply);
          },
          onError(error) {
            if (settled) {
              return;
            }
            if (aborted) {
              fail(new FloatingApiError('aborted', 'Stopped.'));
              return;
            }
            const mapped =
              error instanceof FloatingApiError
                ? error
                : new FloatingApiError('unknown', friendlyErrorMessage(error));
            // Graceful retry: drop optional fields some strict
            // OpenAI-compatible servers reject with HTTP 400.
            if (
              !retriedWithoutOptionalFields &&
              settings.protocol !== 'anthropic' &&
              content.length === 0 &&
              isUnsupportedFieldError(mapped)
            ) {
              const stripped = stripOptionalRequestFields(attemptBody);
              if (stripped.stripped.length > 0) {
                retriedWithoutOptionalFields = true;
                startAttempt(stripped.body);
                return;
              }
            }
            fail(mapped);
          },
        },
      );
    } catch (error) {
      fail(
        error instanceof FloatingApiError
          ? error
          : new FloatingApiError('unknown', friendlyErrorMessage(error)),
      );
    }
  };

  startAttempt(body);

  return {
    promise,
    abort(): void {
      if (settled) {
        return;
      }
      aborted = true;
      fail(new FloatingApiError('aborted', 'Stopped.'));
      try {
        transportHandle?.abort();
      } catch {
        // Ignore abort failures.
      }
    },
  };
}

/** Read text out of an Anthropic response payload. */
export function extractAnthropicText(payload: unknown): string {
  if (!payload || typeof payload !== 'object') {
    return '';
  }
  const content = (payload as { content?: unknown }).content;
  if (!Array.isArray(content)) {
    return '';
  }
  const parts: string[] = [];
  for (const block of content) {
    if (
      block &&
      typeof block === 'object' &&
      typeof (block as { text?: unknown }).text === 'string'
    ) {
      parts.push((block as { text: string }).text);
    }
  }
  return parts.join('');
}

/** The key/chat probe must answer quickly or report a clear timeout. */
const PROBE_TIMEOUT_MS = 8000;

/** Statuses worth a second, minimal probe attempt (bad optional fields). */
export function shouldRetryMinimalProbe(
  status: number,
  protocol: FloatingProtocol,
): boolean {
  if (protocol === 'anthropic') {
    return false;
  }
  return status === 400 || status === 415 || status === 422 || status === 500;
}

/** Smallest possible chat body: model, one message, no optional fields. */
export function buildMinimalProbeBody(
  model: string,
  anthropic = false,
): Record<string, unknown> {
  if (anthropic) {
    return {
      model,
      max_tokens: 16,
      messages: [{ role: 'user', content: 'Reply with OK.' }],
    };
  }
  return {
    model,
    max_tokens: 16,
    stream: false,
    messages: [{ role: 'user', content: 'Reply with the single word OK.' }],
  };
}

/** Small non-streaming request used by the "Test connection" button. */
export async function testConnection(
  settingsInput: Partial<FloatingSettings>,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const settings = normalizeSettings(settingsInput);
  const validation = validateSettings(settings);
  if (validation) {
    throw new FloatingApiError(validation.code, validation.message);
  }
  const url = buildChatCompletionsUrl(settings.baseUrl, settings.protocol);
  const headers = buildRequestHeaders(settings);
  // Reasoning models spend the first tokens on hidden reasoning. Give them
  // room for both the reasoning and the visible "OK" so the probe passes.
  const probeMaxTokens = 64;
  const body: Record<string, unknown> =
    settings.protocol === 'anthropic'
      ? buildAnthropicBody({
          model: settings.model,
          messages: [
            { role: 'user', content: 'Reply with the single word OK.' },
          ],
          stream: false,
          maxTokens: probeMaxTokens,
          systemOverride: 'Reply with OK.',
        })
      : buildRequestBody(
          settings,
          [{ role: 'user', content: 'Reply with the single word OK.' }],
          false,
          { maxTokens: probeMaxTokens },
        );
  let response: Response;
  const controller =
    typeof AbortController === 'undefined' ? null : new AbortController();
  const timeoutMs = Math.min(settings.timeoutMs, PROBE_TIMEOUT_MS);
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    try {
      controller?.abort();
    } catch {
      // Ignore abort failures.
    }
  }, timeoutMs);
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller?.signal,
    });
  } catch (error) {
    const aborted =
      timedOut ||
      (error instanceof Error &&
        (error.name === 'AbortError' || /abort/i.test(error.message)));
    if (aborted) {
      throw new FloatingApiError(
        'timeout',
        `Timeout after ${Math.round(
          timeoutMs / 1000,
        )} seconds at ${url}. Check the Base URL and your connection.`,
        { url },
      );
    }
    const mapped = mapTransportError(error, url);
    throw new FloatingApiError(mapped.code, mapped.message, {
      detail: mapped.detail,
      url,
    });
  } finally {
    clearTimeout(timeoutId);
  }
  // Some OpenAI-compatible gateways reject optional fields with HTTP 400.
  // Retry once with a tiny body so a valid provider is never called broken.
  if (shouldRetryMinimalProbe(response.status, settings.protocol)) {
    try {
      const retryController =
        typeof AbortController === 'undefined' ? null : new AbortController();
      const retryTimeout = setTimeout(() => {
        try {
          retryController?.abort();
        } catch {
          // Ignore abort failures.
        }
      }, timeoutMs);
      try {
        const retry = await fetchImpl(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(
            buildMinimalProbeBody(
              settings.model,
              settings.protocol === 'anthropic',
            ),
          ),
          signal: retryController?.signal,
        });
        if (retry.ok) {
          response = retry;
        }
      } finally {
        clearTimeout(retryTimeout);
      }
    } catch {
      // Keep the first response and its clear error message.
    }
  }
  let text = '';
  try {
    text = await response.text();
  } catch {
    text = '';
  }
  if (!response.ok) {
    throw classifyHttpStatus(response.status, text, url);
  }
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new FloatingApiError(
      'bad_response',
      `Malformed JSON from ${url}. The provider sent a response this app could not read.`,
      { url, detail: text.slice(0, 200) },
    );
  }
  const providerError = extractPayloadError(payload);
  if (providerError) {
    throw new FloatingApiError(
      'bad_response',
      `Provider error: ${providerError}`,
      { url },
    );
  }
  const content = (
    settings.protocol === 'anthropic'
      ? extractAnthropicText(payload)
      : extractPayloadContent(payload)
  ).trim();
  if (content) {
    return content.slice(0, 80);
  }
  // Reasoning models can answer with reasoning_content and no content, or hit
  // the token limit while thinking. A real HTTP 200 with a normal finish is a
  // working connection, so do not report it as a failure.
  const reasoning = extractProbeReasoning(payload);
  if (reasoning.usedReasoning || reasoning.finishReason === 'length') {
    return reasoning.usedReasoning ? 'Reasoning model replied (hidden reasoning)' : 'Reply hit the token limit';
  }
  throw new FloatingApiError(
    'empty_reply',
    'Connected, but the model returned an empty reply. Check the model name.',
    { url },
  );
}

export interface ProbeReasoningInfo {
  usedReasoning: boolean;
  finishReason: string;
}

/** Detect reasoning text or a length stop in a non-streaming chat reply. */
export function extractProbeReasoning(payload: unknown): ProbeReasoningInfo {
  const empty: ProbeReasoningInfo = { usedReasoning: false, finishReason: '' };
  if (!payload || typeof payload !== 'object') {
    return empty;
  }
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    return empty;
  }
  const first = choices[0] as Record<string, unknown> | null;
  if (!first || typeof first !== 'object') {
    return empty;
  }
  const message = (first.message ?? {}) as Record<string, unknown>;
  const candidates = [
    message.reasoning_content,
    message.reasoning,
    (message as { analysis?: unknown }).analysis,
    first.reasoning_content,
  ];
  const usedReasoning = candidates.some(
    value => typeof value === 'string' && value.trim().length > 0,
  );
  const finishReason =
    typeof first.finish_reason === 'string' ? first.finish_reason : '';
  return { usedReasoning, finishReason };
}

/** Ensure a URL is safe to show: never include a key query parameter. */
export function sanitizeUrlForDisplay(url: string, apiKey = ''): string {
  const clean = normalizeBaseUrl(url);
  const key = sanitizeToken(apiKey);
  if (!key) {
    return clean;
  }
  return clean.split(key).join('[redacted]');
}
