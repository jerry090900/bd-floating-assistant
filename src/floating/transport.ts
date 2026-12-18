import {
  addFloatingEventListener,
  FLOATING_EVENTS,
  floatingBridge,
} from './bridge';
import {
  classifyHttpStatus,
  FloatingApiError,
  mapTransportError,
} from './errors';
import {
  createSseParser,
  extractPayloadContent,
  extractPayloadError,
  parseSseData,
} from './sse';

export interface ChatStreamRequest {
  url: string;
  apiKey: string;
  body: Record<string, unknown>;
  /** Protocol headers (Anthropic x-api-key, custom headers, etc.). */
  headers?: Record<string, string>;
}

export interface ChatStreamHandlers {
  onDelta(delta: string): void;
  onDone(content: string): void;
  onError(error: FloatingApiError): void;
}

export interface ChatStreamHandle {
  abort(): void;
}

export interface ChatTransport {
  stream(
    request: ChatStreamRequest,
    handlers: ChatStreamHandlers,
  ): ChatStreamHandle;
}

interface StreamChunkEvent {
  requestId: string;
  delta?: string;
}

interface StreamDoneEvent {
  requestId: string;
  content?: string;
}

interface StreamErrorEvent {
  requestId: string;
  code?: string;
  status?: number;
  message?: string;
}

function mapNativeStreamError(event: StreamErrorEvent): FloatingApiError {
  const code = (event.code ?? '').toLowerCase();
  const message = event.message ?? '';
  if (code === 'aborted') {
    return new FloatingApiError('aborted', 'Stopped.');
  }
  if (code === 'timeout') {
    return new FloatingApiError('timeout', 'The request timed out. Try again.');
  }
  if (code === 'network') {
    return new FloatingApiError(
      'network',
      'Network error. Check your connection and the Base URL.',
    );
  }
  if (code === 'invalid_url') {
    return new FloatingApiError(
      'invalid_url',
      'Base URL must start with http:// or https:// and include a host.',
    );
  }
  if (code === 'empty_reply') {
    return new FloatingApiError(
      'empty_reply',
      'The model returned an empty reply. Try again or check the model name.',
    );
  }
  if (code === 'http') {
    return classifyHttpStatus(Number(event.status) || 0, message);
  }
  return new FloatingApiError(
    'unknown',
    message.trim() || 'The request failed. Try again.',
  );
}

/**
 * Default Android transport: streams through the Kotlin module so replies work
 * with plain HttpURLConnection streaming (React Native fetch has no streaming
 * body on most Android builds). Also supports non-streaming requests.
 */
export function createNativeTransport(): ChatTransport {
  let counter = 0;
  return {
    stream(request, handlers) {
      const requestId = `chat-${Date.now()}-${++counter}`;
      let settled = false;
      const subscriptions: Array<{ remove(): void }> = [];
      const cleanup = (): void => {
        subscriptions.forEach(subscription => subscription.remove());
        subscriptions.length = 0;
      };
      const settle = (action: () => void): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        action();
      };

      subscriptions.push(
        addFloatingEventListener<StreamChunkEvent>(
          FLOATING_EVENTS.streamChunk,
          event => {
            if (settled || event?.requestId !== requestId) {
              return;
            }
            const delta = typeof event.delta === 'string' ? event.delta : '';
            if (delta) {
              handlers.onDelta(delta);
            }
          },
        ),
      );
      subscriptions.push(
        addFloatingEventListener<StreamDoneEvent>(
          FLOATING_EVENTS.streamDone,
          event => {
            if (settled || event?.requestId !== requestId) {
              return;
            }
            const content =
              typeof event.content === 'string' ? event.content : '';
            settle(() => handlers.onDone(content));
          },
        ),
      );
      subscriptions.push(
        addFloatingEventListener<StreamErrorEvent>(
          FLOATING_EVENTS.streamError,
          event => {
            if (settled || event?.requestId !== requestId) {
              return;
            }
            settle(() => handlers.onError(mapNativeStreamError(event)));
          },
        ),
      );

      try {
        floatingBridge.streamChat(
          requestId,
          request.url,
          request.apiKey,
          JSON.stringify(request.body),
          JSON.stringify(request.headers ?? {}),
        );
      } catch (error) {
        settle(() => handlers.onError(mapTransportError(error)));
      }

      return {
        abort(): void {
          settle(() =>
            handlers.onError(new FloatingApiError('aborted', 'Stopped.')),
          );
          try {
            floatingBridge.abortStream(requestId);
          } catch {
            // Native module is not available.
          }
        },
      };
    },
  };
}

interface StreamReader {
  read(): Promise<{ done: boolean; value?: Uint8Array }>;
}

interface StreamBody {
  getReader(): StreamReader;
}

type TextDecoderCtor = new () => {
  decode(input?: Uint8Array, options?: { stream?: boolean }): string;
};

function getTextDecoder(): TextDecoderCtor | null {
  const candidate = (
    globalThis as unknown as { TextDecoder?: TextDecoderCtor }
  ).TextDecoder;
  return typeof candidate === 'function' ? candidate : null;
}

function getStreamBody(response: Response): StreamBody | null {
  const body: unknown = (response as unknown as { body?: unknown }).body;
  if (body && typeof (body as StreamBody).getReader === 'function') {
    return body as StreamBody;
  }
  return null;
}

/**
 * Fetch transport for tests and non-Android hosts. Uses streaming when the
 * runtime supports response.body readers, otherwise falls back to the full
 * non-streaming JSON reply.
 */
export function createFetchTransport(
  fetchImpl: typeof fetch = fetch,
): ChatTransport {
  return {
    stream(request, handlers) {
      const controller =
        typeof AbortController === 'undefined' ? null : new AbortController();
      let settled = false;
      const settle = (action: () => void): void => {
        if (settled) {
          return;
        }
        settled = true;
        action();
      };

      const run = async (): Promise<void> => {
        try {
          const headers: Record<string, string> = {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream, application/json',
          };
          if (request.apiKey) {
            headers.Authorization = `Bearer ${request.apiKey}`;
          }
          if (request.headers) {
            Object.assign(headers, request.headers);
          }
          headers['Content-Type'] = 'application/json';
          const response = await fetchImpl(request.url, {
            method: 'POST',
            headers,
            body: JSON.stringify(request.body),
            signal: controller?.signal,
          });
          if (!response.ok) {
            let errorBody = '';
            try {
              errorBody = await response.text();
            } catch {
              // Ignore: the status code is enough to classify the error.
            }
            settle(() =>
              handlers.onError(
                classifyHttpStatus(response.status, errorBody, request.url),
              ),
            );
            return;
          }

          const contentType = (
            response.headers?.get?.('content-type') ?? ''
          ).toLowerCase();
          const body = getStreamBody(response);
          if (
            request.body.stream !== false &&
            contentType.includes('text/event-stream') &&
            body
          ) {
            const TextDecoderImpl = getTextDecoder();
            if (!TextDecoderImpl) {
              settle(() =>
                handlers.onError(
                  new FloatingApiError(
                    'bad_response',
                    'This runtime cannot read streaming replies.',
                  ),
                ),
              );
              return;
            }
            const reader = body.getReader();
            const decoder = new TextDecoderImpl();
            let content = '';
            let streamEnded = false;
            let streamFailed = false;
            const parser = createSseParser(data => {
              if (streamEnded || streamFailed) {
                return;
              }
              const parsed = parseSseData(data);
              if (parsed.error) {
                streamFailed = true;
                settle(() =>
                  handlers.onError(
                    new FloatingApiError(
                      'bad_response',
                      `Provider error: ${parsed.error}`,
                    ),
                  ),
                );
                return;
              }
              if (parsed.done) {
                streamEnded = true;
                return;
              }
              if (parsed.content) {
                content += parsed.content;
                handlers.onDelta(parsed.content);
              }
            });
            while (!streamEnded && !streamFailed) {
              const chunk = await reader.read();
              if (chunk.done) {
                break;
              }
              if (chunk.value) {
                parser.push(decoder.decode(chunk.value, { stream: true }));
              }
            }
            parser.flush();
            if (!streamFailed) {
              settle(() => handlers.onDone(content));
            }
            return;
          }

          const text = await response.text();
          let payload: unknown;
          try {
            payload = JSON.parse(text);
          } catch {
            settle(() =>
              handlers.onError(
                new FloatingApiError(
                  'bad_response',
                  `Malformed JSON from ${request.url}. The provider sent a response this app could not read.`,
                  { url: request.url },
                ),
              ),
            );
            return;
          }
          const providerError = extractPayloadError(payload);
          if (providerError) {
            settle(() =>
              handlers.onError(
                new FloatingApiError(
                  'bad_response',
                  `Provider error: ${providerError}`,
                ),
              ),
            );
            return;
          }
          const content = extractPayloadContent(payload);
          if (content) {
            handlers.onDelta(content);
          }
          settle(() => handlers.onDone(content));
        } catch (error) {
          if (settled) {
            return;
          }
          settle(() =>
            handlers.onError(mapTransportError(error, request.url)),
          );
        }
      };

      run().catch(() => undefined);
      return {
        abort(): void {
          try {
            controller?.abort();
          } catch {
            // Ignore abort failures.
          }
          settle(() =>
            handlers.onError(new FloatingApiError('aborted', 'Stopped.')),
          );
        },
      };
    },
  };
}
