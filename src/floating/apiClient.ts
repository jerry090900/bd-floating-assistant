import {
  classifyHttpStatus,
  FloatingApiError,
  friendlyErrorMessage,
} from './errors';
import {
  buildChatCompletionsUrl,
  MAX_HISTORY_MESSAGES,
  normalizeSettings,
  validateSettings,
  type FloatingSettings,
} from './settings';
import {
  extractPayloadContent,
  extractPayloadError,
} from './sse';
import type { ChatTransport } from './transport';
import type { FloatingChatMessage, FloatingNote } from './types';

export const DEFAULT_SYSTEM_PROMPT =
  'You are DeviG, a teasing, playful and flirty Indian demon girl assistant. Speak in English only. Be helpful but keep a light, teasing tone.';

/** Combine the user's persona prompt with notes saved via "Remember". */
export function composeSystemPrompt(
  persona: string,
  notes: FloatingNote[],
): string {
  const custom = persona.trim();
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

export function buildRequestBody(
  settings: FloatingSettings,
  messages: FloatingChatMessage[],
  stream: boolean,
): Record<string, unknown> {
  return {
    model: settings.model.trim(),
    messages,
    stream,
  };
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

/** Run one OpenAI-compatible chat completion against the given transport. */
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

  const url = buildChatCompletionsUrl(settings.baseUrl);
  const messages = buildMessages({
    history: params.history,
    prompt: params.prompt,
    systemPrompt: params.systemPrompt,
  });
  const body = buildRequestBody(settings, messages, settings.streaming);

  try {
    transportHandle = params.transport.stream(
      { url, apiKey: settings.apiKey, body },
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
          fail(
            error instanceof FloatingApiError
              ? error
              : new FloatingApiError('unknown', friendlyErrorMessage(error)),
          );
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
  const url = buildChatCompletionsUrl(settings.baseUrl);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (settings.apiKey) {
    headers.Authorization = `Bearer ${settings.apiKey}`;
  }
  let response: Response;
  const controller =
    typeof AbortController === 'undefined' ? null : new AbortController();
  const timeoutMs = 25000;
  const timeoutId = setTimeout(() => {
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
      body: JSON.stringify({
        model: settings.model,
        messages: [{ role: 'user', content: 'Reply with the single word OK.' }],
        stream: false,
      }),
      signal: controller?.signal,
    });
  } catch (error) {
    const aborted =
      error instanceof Error &&
      (error.name === 'AbortError' || /abort/i.test(error.message));
    throw new FloatingApiError(
      aborted ? 'timeout' : 'network',
      aborted
        ? `No reply from the provider after ${Math.round(
            timeoutMs / 1000,
          )} seconds. Check the Base URL and your connection, then try again.`
        : 'Network error. Check your connection and the Base URL.',
      { detail: error instanceof Error ? error.message : undefined },
    );
  } finally {
    clearTimeout(timeoutId);
  }
  let text = '';
  try {
    text = await response.text();
  } catch {
    text = '';
  }
  if (!response.ok) {
    throw classifyHttpStatus(response.status, text);
  }
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new FloatingApiError(
      'bad_response',
      'The provider sent a response this app could not read.',
    );
  }
  const providerError = extractPayloadError(payload);
  if (providerError) {
    throw new FloatingApiError(
      'bad_response',
      `Provider error: ${providerError}`,
    );
  }
  const content = extractPayloadContent(payload).trim();
  if (!content) {
    throw new FloatingApiError(
      'empty_reply',
      'Connected, but the model returned an empty reply. Check the model name.',
    );
  }
  return content.slice(0, 80);
}
