import {
  buildMessages,
  buildRequestBody,
  composeSystemPrompt,
  DEFAULT_SYSTEM_PROMPT,
  sendChat,
  testConnection,
  trimHistory,
} from '../../src/floating/apiClient';
import {
  classifyHttpStatus,
  FloatingApiError,
  friendlyErrorMessage,
  isAbortError,
} from '../../src/floating/errors';
import { normalizeSettings, type FloatingSettings } from '../../src/floating/settings';
import type {
  ChatStreamHandlers,
  ChatStreamRequest,
  ChatTransport,
} from '../../src/floating/transport';
import type { FloatingNote } from '../../src/floating/types';

function makeSettings(
  overrides: Partial<FloatingSettings> = {},
): FloatingSettings {
  return normalizeSettings({
    baseUrl: 'https://api.example.com/v1',
    apiKey: 'sk-test-key',
    model: 'test-model',
    favoriteModels: [],
    systemPrompt: '',
    streaming: true,
    ...overrides,
  });
}

function fakeTransport(
  run: (request: ChatStreamRequest, handlers: ChatStreamHandlers) => void,
): ChatTransport {
  return {
    stream(request, handlers) {
      run(request, handlers);
      return {
        abort() {
          handlers.onError(new FloatingApiError('aborted', 'Stopped.'));
        },
      };
    },
  };
}

describe('apiClient request building', () => {
  test('builds messages with system prompt, trimmed history and new prompt', () => {
    const notes: FloatingNote[] = [
      { id: '1', text: 'Call me Jerry.', createdAt: 1 },
    ];
    const systemPrompt = composeSystemPrompt('Be brief.', notes);
    expect(systemPrompt).toContain('Be brief.');
    expect(systemPrompt).toContain('Call me Jerry.');

    const history = Array.from({ length: 30 }, (_, index) => ({
      role: index % 2 === 0 ? ('user' as const) : ('assistant' as const),
      content: `message ${index}`,
    }));
    const messages = buildMessages({
      history,
      prompt: '  New question  ',
      systemPrompt,
    });
    expect(messages[0]).toEqual({ role: 'system', content: systemPrompt });
    expect(messages).toHaveLength(22);
    expect(messages[1].content).toBe('message 10');
    expect(messages[messages.length - 1]).toEqual({
      role: 'user',
      content: 'New question',
    });
  });

  test('uses the default system prompt when persona and notes are empty', () => {
    expect(composeSystemPrompt('  ', [])).toBe(DEFAULT_SYSTEM_PROMPT);
    expect(DEFAULT_SYSTEM_PROMPT).toContain('BD Assistant');
    expect(trimHistory([{ role: 'user', content: '  ' }])).toEqual([]);
  });

  test('builds the chat completions body', () => {
    const body = buildRequestBody(
      makeSettings(),
      [{ role: 'user', content: 'hi' }],
      true,
    );
    expect(body).toEqual({
      model: 'test-model',
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
    });
  });

  test('rejects requests with missing settings before using the transport', async () => {
    let called = false;
    const transport = fakeTransport(() => {
      called = true;
    });
    const handle = sendChat({
      settings: makeSettings({ apiKey: '' }),
      history: [],
      prompt: 'Hello',
      systemPrompt: '',
      transport,
    });
    await expect(handle.promise).rejects.toMatchObject({
      code: 'missing_settings',
    });
    expect(called).toBe(false);
  });

  test('allows a local base URL without an API key', () => {
    const settings = makeSettings({
      baseUrl: 'http://192.168.1.20:8080/v1',
      apiKey: '',
    });
    expect(() =>
      buildMessages({ history: [], prompt: 'hi', systemPrompt: '' }),
    ).not.toThrow();
    let seenRequest: ChatStreamRequest | null = null;
    const transport = fakeTransport((request, handlers) => {
      seenRequest = request;
      handlers.onDone('local reply');
    });
    const handle = sendChat({
      settings,
      history: [],
      prompt: 'Hello',
      systemPrompt: '',
      transport,
    });
    return handle.promise.then(reply => {
      expect(reply).toBe('local reply');
      expect(seenRequest?.url).toBe(
        'http://192.168.1.20:8080/v1/chat/completions',
      );
      expect(seenRequest?.apiKey).toBe('');
    });
  });
});

describe('apiClient streaming', () => {
  test('streams deltas and resolves with the final content', async () => {
    const deltas: string[] = [];
    const transport = fakeTransport((request, handlers) => {
      expect(request.url).toBe('https://api.example.com/v1/chat/completions');
      expect(request.apiKey).toBe('sk-test-key');
      expect(request.body.stream).toBe(true);
      handlers.onDelta('Hel');
      handlers.onDelta('lo');
      handlers.onDone('Hello');
    });
    const handle = sendChat({
      settings: makeSettings(),
      history: [],
      prompt: 'Hi',
      systemPrompt: '',
      transport,
      onDelta: delta => deltas.push(delta),
    });
    await expect(handle.promise).resolves.toBe('Hello');
    expect(deltas).toEqual(['Hel', 'lo']);
  });

  test('uses accumulated deltas when onDone has empty content', async () => {
    const transport = fakeTransport((_request, handlers) => {
      handlers.onDelta('part one ');
      handlers.onDelta('part two');
      handlers.onDone('');
    });
    const handle = sendChat({
      settings: makeSettings(),
      history: [],
      prompt: 'Hi',
      systemPrompt: '',
      transport,
    });
    await expect(handle.promise).resolves.toBe('part one part two');
  });

  test('rejects an empty reply with a friendly error', async () => {
    const transport = fakeTransport((_request, handlers) => {
      handlers.onDone('   ');
    });
    const handle = sendChat({
      settings: makeSettings(),
      history: [],
      prompt: 'Hi',
      systemPrompt: '',
      transport,
    });
    await expect(handle.promise).rejects.toMatchObject({
      code: 'empty_reply',
    });
    await expect(handle.promise).rejects.toThrow('empty reply');
  });

  test('abort stops generation and rejects with aborted', async () => {
    const transport = fakeTransport(() => {
      // Keep the stream open until abort is called.
    });
    const handle = sendChat({
      settings: makeSettings(),
      history: [],
      prompt: 'Hi',
      systemPrompt: '',
      transport,
    });
    handle.abort();
    const error = await handle.promise.catch((caught: unknown) => caught);
    expect(isAbortError(error)).toBe(true);
  });

  test('maps transport errors to FloatingApiError', async () => {
    const transport = fakeTransport((_request, handlers) => {
      handlers.onError(
        new FloatingApiError('rate_limit', 'Slow down (429).', { status: 429 }),
      );
    });
    const handle = sendChat({
      settings: makeSettings(),
      history: [],
      prompt: 'Hi',
      systemPrompt: '',
      transport,
    });
    await expect(handle.promise).rejects.toMatchObject({
      code: 'rate_limit',
    });
  });

  test('switches off streaming when the setting is false', async () => {
    let seenStream: unknown = null;
    const transport = fakeTransport((request, handlers) => {
      seenStream = request.body.stream;
      handlers.onDelta('plain');
      handlers.onDone('plain');
    });
    const handle = sendChat({
      settings: makeSettings({ streaming: false }),
      history: [],
      prompt: 'Hi',
      systemPrompt: '',
      transport,
    });
    await handle.promise;
    expect(seenStream).toBe(false);
  });
});

describe('error classification and test connection', () => {
  test('classifies common HTTP status codes', () => {
    expect(classifyHttpStatus(401).code).toBe('auth');
    expect(classifyHttpStatus(403).code).toBe('auth');
    expect(classifyHttpStatus(404).code).toBe('not_found');
    expect(classifyHttpStatus(429).code).toBe('rate_limit');
    expect(classifyHttpStatus(503).code).toBe('server');
    const bad = classifyHttpStatus(400, '{"error":{"message":"bad model"}}');
    expect(bad.code).toBe('bad_request');
    expect(bad.message).toContain('bad model');
  });

  test('friendlyErrorMessage returns clear text for unknown errors', () => {
    expect(friendlyErrorMessage(new TypeError('Network request failed'))).toContain(
      'Network error',
    );
    expect(friendlyErrorMessage('plain')).toBe('plain');
    expect(friendlyErrorMessage(null)).toContain('Something went wrong');
  });

  test('testConnection returns the model reply', async () => {
    const fetchImpl = (async () =>
      ({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            choices: [{ message: { content: 'OK' } }],
          }),
      }) as unknown as Response) as typeof fetch;
    await expect(testConnection(makeSettings(), fetchImpl)).resolves.toBe('OK');
  });

  test('testConnection surfaces provider errors', async () => {
    const fetchImpl = (async () =>
      ({
        ok: false,
        status: 401,
        text: async () => '{"error":{"message":"invalid api key"}}',
      }) as unknown as Response) as typeof fetch;
    await expect(testConnection(makeSettings(), fetchImpl)).rejects.toMatchObject(
      { code: 'auth' },
    );
    await expect(testConnection(makeSettings(), fetchImpl)).rejects.toThrow(
      'Invalid API key (401)',
    );
  });

  test('error messages include status, sanitized URL and server message', () => {
    const auth = classifyHttpStatus(
      401,
      '{"error":{"message":"bad key"}}',
      'https://api.example.com/v1/models',
    );
    expect(auth.message).toContain('401');
    expect(auth.message).toContain('https://api.example.com/v1/models');
    expect(auth.message).toContain('bad key');
    expect(classifyHttpStatus(403).message).toContain('Forbidden (403)');
    expect(classifyHttpStatus(404).message).toContain('Wrong Base URL');
    expect(classifyHttpStatus(429).message).toContain('Rate limited (429)');
    expect(
      friendlyErrorMessage(
        new Error('Cleartext HTTP traffic to 192.168.1.4 not permitted'),
      ),
    ).toContain('cleartext HTTP blocked');
  });
});

describe('protocol support', () => {
  test('Anthropic sends x-api-key + anthropic-version and converts messages', async () => {
    let seenHeaders: Record<string, string> = {};
    let seenBody: Record<string, unknown> = {};
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      seenHeaders = (init?.headers ?? {}) as Record<string, string>;
      seenBody = JSON.parse(String(init?.body ?? '{}'));
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({ content: [{ type: 'text', text: 'OK' }] }),
      } as unknown as Response;
    }) as unknown as typeof fetch;
    const settings = makeSettings({
      baseUrl: 'https://api.anthropic.com/v1',
      apiKey: 'sk-ant-test',
      model: 'claude-sonnet-4',
      protocol: 'anthropic',
    });
    await expect(testConnection(settings, fetchImpl)).resolves.toBe('OK');
    expect(seenHeaders['x-api-key']).toBe('sk-ant-test');
    expect(seenHeaders['anthropic-version']).toBe('2023-06-01');
    expect(seenHeaders.Authorization).toBeUndefined();
    expect(seenBody.model).toBe('claude-sonnet-4');
    // Reasoning models need room for hidden reasoning plus the visible reply.
    expect(seenBody.max_tokens).toBe(64);
    expect(seenBody.stream).toBe(false);
    expect(seenBody.messages).toEqual([
      { role: 'user', content: 'Reply with the single word OK.' },
    ]);
  });

  test('Anthropic chat request converts system prompt and merges roles', async () => {
    const seen: { request: ChatStreamRequest | null } = { request: null };
    const transport = fakeTransport((request, handlers) => {
      seen.request = request;
      handlers.onDone('hello');
    });
    const handle = sendChat({
      settings: makeSettings({
        baseUrl: 'https://api.anthropic.com/v1',
        apiKey: 'sk-ant-test',
        model: 'claude-sonnet-4',
        protocol: 'anthropic',
      }),
      history: [
        { role: 'user', content: 'first' },
        { role: 'user', content: 'second' },
      ],
      prompt: 'next',
      systemPrompt: 'You are a local persona.',
      transport,
    });
    await expect(handle.promise).resolves.toBe('hello');
    const request = seen.request as unknown as ChatStreamRequest;
    expect(request.url).toBe('https://api.anthropic.com/v1/messages');
    expect(request.headers?.['x-api-key']).toBe('sk-ant-test');
    expect(request.headers?.['anthropic-version']).toBe('2023-06-01');
    const body = request.body as {
      system?: string;
      messages?: Array<{ role: string; content: string }>;
    };
    expect(body.system).toBe('You are a local persona.');
    expect(body.messages).toEqual([
      { role: 'user', content: 'first\n\nsecond\n\nnext' },
    ]);
  });

  test('Ollama and LM Studio work without an API key', async () => {
    const seen: { request: ChatStreamRequest | null } = { request: null };
    const transport = fakeTransport((request, handlers) => {
      seen.request = request;
      handlers.onDone('local ok');
    });
    const handle = sendChat({
      settings: makeSettings({
        baseUrl: 'http://localhost:11434',
        apiKey: '',
        model: 'llama3.2:latest',
        protocol: 'ollama',
      }),
      history: [],
      prompt: 'Hi',
      systemPrompt: '',
      transport,
    });
    await expect(handle.promise).resolves.toBe('local ok');
    const request = seen.request as unknown as ChatStreamRequest;
    expect(request.url).toBe(
      'http://localhost:11434/v1/chat/completions',
    );
    expect(request.body.model).toBe('llama3.2:latest');
    expect(request.headers?.Authorization).toBeUndefined();
  });

  test('request body never sends unsupported params and omits default reasoning', () => {
    const body = buildRequestBody(
      makeSettings(),
      [{ role: 'user', content: 'hi' }],
      false,
    );
    expect(Object.keys(body).sort()).toEqual(['messages', 'model', 'stream']);
    expect(body).not.toHaveProperty('logprobs');
    expect(body).not.toHaveProperty('logit_bias');
    expect(body).not.toHaveProperty('top_logprobs');
    expect(body).not.toHaveProperty('reasoning_effort');
    const withReasoning = buildRequestBody(
      makeSettings({ reasoningEffort: 'high' }),
      [{ role: 'user', content: 'hi' }],
      false,
    );
    expect(withReasoning.reasoning_effort).toBe('high');
  });
});
