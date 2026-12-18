import { FloatingApiError } from '../../src/floating/errors';
import {
  createAutoModelFetcher,
  fetchAvailableModels,
  testProviderConnection,
  type FetchModelsParams,
  type FetchModelsResult,
} from '../../src/floating/modelDiscovery';

interface FakeCall {
  url: string;
  headers: Record<string, string>;
}

function fakeResponse(
  status: number,
  body: unknown,
): Response {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
  } as unknown as Response;
}

function fakeFetch(
  handler: (url: string, init?: RequestInit) => Response,
  calls: FakeCall[] = [],
): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({
      url,
      headers: ((init?.headers ?? {}) as Record<string, string>) ?? {},
    });
    return handler(url, init);
  }) as typeof fetch;
}

describe('fetchAvailableModels', () => {
  test('OpenRouter checks /models/user first and loads the filtered list', async () => {
    const calls: FakeCall[] = [];
    const fetchImpl = fakeFetch(url => {
      if (url.endsWith('/models/user')) {
        return fakeResponse(200, {
          data: [{ id: 'google/gemini-2.0-flash-exp:free', context_length: 1000000 }],
        });
      }
      return fakeResponse(200, { data: [{ id: 'public-model' }] });
    }, calls);
    const result = await fetchAvailableModels({
      baseUrl: 'https://openrouter.ai/api/v1/',
      apiKey: 'sk-or-test',
      fetchImpl,
    });
    expect(calls.map(call => call.url)).toEqual([
      'https://openrouter.ai/api/v1/models/user',
    ]);
    expect(calls[0].headers.Authorization).toBe('Bearer sk-or-test');
    expect(result.endpoint).toBe('https://openrouter.ai/api/v1/models/user');
    expect(result.models.map(model => model.id)).toEqual([
      'google/gemini-2.0-flash-exp:free',
    ]);
    expect(result.models[0].free).toBe(true);
  });

  test('OpenRouter invalid key fails immediately without falling back to public /models', async () => {
    const calls: FakeCall[] = [];
    const fetchImpl = fakeFetch(() => {
      return fakeResponse(401, { error: { message: 'No auth credentials found' } });
    }, calls);
    await expect(
      fetchAvailableModels({
        baseUrl: 'https://openrouter.ai/api/v1',
        apiKey: 'sk-or-bad',
        fetchImpl,
      }),
    ).rejects.toMatchObject({ code: 'auth', status: 401 });
    expect(calls.map(call => call.url)).toEqual([
      'https://openrouter.ai/api/v1/models/user',
    ]);
  });

  test('OpenRouter falls back to /models when /models/user is not supported', async () => {
    const calls: FakeCall[] = [];
    const fetchImpl = fakeFetch(url => {
      if (url.endsWith('/models/user')) {
        return fakeResponse(404, { error: 'not found' });
      }
      return fakeResponse(200, { data: [{ id: 'model-a' }] });
    }, calls);
    const result = await fetchAvailableModels({
      baseUrl: 'https://openrouter.ai/api/v1',
      apiKey: 'sk-or-test',
      fetchImpl,
    });
    expect(calls.map(call => call.url)).toEqual([
      'https://openrouter.ai/api/v1/models/user',
      'https://openrouter.ai/api/v1/models',
    ]);
    expect(result.endpoint).toBe('https://openrouter.ai/api/v1/models');
    expect(result.attempts).toHaveLength(2);
  });

  test('root host tries <base>/models then <base>/v1/models without /v1/v1', async () => {
    const calls: FakeCall[] = [];
    const fetchImpl = fakeFetch(url => {
      if (url === 'https://api.openai.com/v1/models') {
        return fakeResponse(200, { data: [{ id: 'gpt-4o-mini' }] });
      }
      return fakeResponse(404, { error: { message: 'not here' } });
    }, calls);
    const result = await fetchAvailableModels({
      baseUrl: 'https://api.openai.com',
      apiKey: 'sk-test',
      fetchImpl,
    });
    expect(calls.map(call => call.url)).toEqual([
      'https://api.openai.com/models',
      'https://api.openai.com/v1/models',
    ]);
    expect(calls.some(call => call.url.includes('/v1/v1'))).toBe(false);
    expect(result.models[0].id).toBe('gpt-4o-mini');
  });

  test('Ollama loads /api/tags without an API key', async () => {
    const calls: FakeCall[] = [];
    const fetchImpl = fakeFetch(() =>
      fakeResponse(200, {
        models: [{ name: 'llama3.2:latest' }, { name: 'qwen2.5:7b' }],
      }),
    calls);
    const result = await fetchAvailableModels({
      baseUrl: 'http://localhost:11434',
      protocol: 'ollama',
      apiKey: '',
      fetchImpl,
    });
    expect(calls[0].url).toBe('http://localhost:11434/api/tags');
    expect(calls[0].headers.Authorization).toBeUndefined();
    expect(result.models.map(model => model.id)).toEqual([
      'llama3.2:latest',
      'qwen2.5:7b',
    ]);
  });

  test('Anthropic sends x-api-key and anthropic-version headers', async () => {
    const calls: FakeCall[] = [];
    const fetchImpl = fakeFetch(() =>
      fakeResponse(200, {
        data: [{ id: 'claude-sonnet-4', display_name: 'Claude Sonnet 4' }],
      }),
    calls);
    const result = await fetchAvailableModels({
      baseUrl: 'https://api.anthropic.com/v1',
      apiKey: 'sk-ant-test',
      protocol: 'anthropic',
      fetchImpl,
    });
    expect(calls[0].url).toBe('https://api.anthropic.com/v1/models');
    expect(calls[0].headers['x-api-key']).toBe('sk-ant-test');
    expect(calls[0].headers['anthropic-version']).toBe('2023-06-01');
    expect(calls[0].headers.Authorization).toBeUndefined();
    expect(result.models[0].id).toBe('claude-sonnet-4');
  });

  test('reports malformed JSON clearly', async () => {
    const fetchImpl = fakeFetch(() => fakeResponse(200, '<html>oops</html>'));
    await expect(
      fetchAvailableModels({
        baseUrl: 'https://api.groq.com/openai/v1',
        apiKey: 'sk-test',
        fetchImpl,
      }),
    ).rejects.toMatchObject({ code: 'bad_response' });
  });

  test('surfaces cleartext HTTP blocked errors with a clear message', async () => {
    const fetchImpl = (async () => {
      throw new Error('Cleartext HTTP traffic to 192.168.1.20 not permitted');
    }) as typeof fetch;
    await expect(
      fetchAvailableModels({
        baseUrl: 'http://192.168.1.20:11434',
        protocol: 'ollama',
        fetchImpl,
      }),
    ).rejects.toMatchObject({ code: 'cleartext' });
  });
});

describe('debounced auto-fetch with race protection', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  test('waits ~700 ms after the last keystroke and fetches once', async () => {
    const calls: FetchModelsParams[] = [];
    const fetchModels = async (
      params: FetchModelsParams,
    ): Promise<FetchModelsResult> => {
      calls.push(params);
      return { models: [{ id: 'model-1' }], endpoint: 'https://x/models', attempts: [] };
    };
    const onModels = jest.fn();
    const fetcher = createAutoModelFetcher({
      debounceMs: 700,
      fetchModels,
      onModels,
    });
    fetcher.schedule({ baseUrl: 'https://x', apiKey: 's' });
    fetcher.schedule({ baseUrl: 'https://x', apiKey: 'sk' });
    fetcher.schedule({ baseUrl: 'https://x', apiKey: 'sk-1' });
    jest.advanceTimersByTime(699);
    await Promise.resolve();
    expect(calls).toHaveLength(0);
    jest.advanceTimersByTime(1);
    await Promise.resolve();
    await Promise.resolve();
    expect(calls).toHaveLength(1);
    expect(calls[0].apiKey).toBe('sk-1');
    expect(onModels).toHaveBeenCalledTimes(1);
    expect(onModels.mock.calls[0][0].models[0].id).toBe('model-1');
  });

  test('ignores stale out-of-order responses', async () => {
    const resolvers: Array<(value: FetchModelsResult) => void> = [];
    const fetchModels = () =>
      new Promise<FetchModelsResult>(resolve => {
        resolvers.push(resolve);
      });
    const onModels = jest.fn();
    const fetcher = createAutoModelFetcher({ debounceMs: 0, fetchModels, onModels });
    const first = fetcher.refresh({ baseUrl: 'https://x', apiKey: 'sk' });
    const second = fetcher.refresh({ baseUrl: 'https://y', apiKey: 'sk' });
    expect(resolvers).toHaveLength(2);
    // Second (newest) request finishes first.
    resolvers[1]({ models: [{ id: 'new-model' }], endpoint: 'https://y/models', attempts: [] });
    const secondResult = await second;
    expect(secondResult?.models[0].id).toBe('new-model');
    // Stale first request finishes later and must be ignored.
    resolvers[0]({ models: [{ id: 'old-model' }], endpoint: 'https://x/models', attempts: [] });
    const firstResult = await first;
    expect(firstResult).toBeNull();
    expect(onModels).toHaveBeenCalledTimes(1);
    expect(onModels.mock.calls[0][0].models[0].id).toBe('new-model');
  });

  test('cancel stops a pending debounce and clears loading', async () => {
    const fetchModels = jest.fn();
    const fetcher = createAutoModelFetcher({
      debounceMs: 700,
      fetchModels,
    });
    fetcher.schedule({ baseUrl: 'https://x', apiKey: 'sk' });
    fetcher.cancel();
    jest.advanceTimersByTime(2000);
    await Promise.resolve();
    expect(fetchModels).not.toHaveBeenCalled();
    expect(fetcher.isLoading()).toBe(false);
  });
});

describe('two-step provider connection test', () => {
  test('models check + key/chat ping both pass', async () => {
    const calls: FakeCall[] = [];
    const fetchImpl = fakeFetch((url, init) => {
      if ((init?.method ?? 'GET') === 'GET') {
        return fakeResponse(200, {
          data: [{ id: 'm1' }, { id: 'm2' }],
        });
      }
      return fakeResponse(200, {
        choices: [{ message: { content: 'OK' } }],
      });
    }, calls);
    const result = await testProviderConnection(
      {
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'sk-test',
        model: 'm1',
        protocol: 'openai-compatible',
      },
      fetchImpl,
    );
    expect(result.models).toHaveLength(2);
    expect(result.keyCheck).toBe('ok');
    expect(result.chatReply).toBe('OK');
    expect(calls[0].url).toBe('https://api.example.com/v1/models');
    expect(calls[1].url).toBe(
      'https://api.example.com/v1/chat/completions',
    );
    expect(calls[1].headers.Authorization).toBe('Bearer sk-test');
  });

  test('invalid key is caught by the chat ping even when /models is public', async () => {
    const fetchImpl = fakeFetch((_url, init) => {
      if ((init?.method ?? 'GET') === 'GET') {
        return fakeResponse(200, { data: [{ id: 'm1' }] });
      }
      return fakeResponse(401, { error: { message: 'invalid api key' } });
    });
    await expect(
      testProviderConnection(
        {
          baseUrl: 'https://api.example.com/v1',
          apiKey: 'sk-bad',
          model: 'm1',
        },
        fetchImpl,
      ),
    ).rejects.toMatchObject({ code: 'auth', status: 401 });
  });

  test('chat ping failure (non-auth) keeps the loaded models', async () => {
    const fetchImpl = fakeFetch((_url, init) => {
      if ((init?.method ?? 'GET') === 'GET') {
        return fakeResponse(200, { data: [{ id: 'm1' }] });
      }
      return fakeResponse(500, { error: { message: 'boom' } });
    });
    const result = await testProviderConnection(
      {
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'sk-test',
        model: 'm1',
      },
      fetchImpl,
    );
    expect(result.models).toHaveLength(1);
    expect(result.keyCheck).toBe('failed');
    expect(result.chatError).toContain('500');
  });

  test('models failure throws FloatingApiError with status', async () => {
    const fetchImpl = fakeFetch(() =>
      fakeResponse(401, { error: { message: 'bad key sk-secret-value' } }),
    );
    const error = await testProviderConnection(
      {
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'sk-secret-value',
        model: 'm1',
      },
      fetchImpl,
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(FloatingApiError);
    expect((error as FloatingApiError).code).toBe('auth');
    expect((error as FloatingApiError).message).toContain('401');
  });
});
