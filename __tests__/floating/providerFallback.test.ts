import { createNativeAdapter } from '../../src/floating/nativeAdapter';
import { FloatingApiError } from '../../src/floating/errors';
import {
  normalizeSettings,
  type FloatingSettings,
} from '../../src/floating/settings';
import type {
  ChatStreamHandlers,
  ChatStreamRequest,
  ChatTransport,
} from '../../src/floating/transport';

function settings(overrides: Partial<FloatingSettings>): FloatingSettings {
  return normalizeSettings({
    baseUrl: 'https://primary.example.com/v1',
    apiKey: 'sk-primary',
    model: 'primary-model',
    ...overrides,
  });
}

function scriptedTransport(
  script: Array<
    (request: ChatStreamRequest, handlers: ChatStreamHandlers) => void
  >,
): { transport: ChatTransport; requests: ChatStreamRequest[] } {
  let index = 0;
  const requests: ChatStreamRequest[] = [];
  return {
    requests,
    transport: {
      stream(request, handlers) {
        requests.push(request);
        const run = script[Math.min(index, script.length - 1)];
        index += 1;
        run(request, handlers);
        return { abort() {} };
      },
    },
  };
}

describe('backup provider fallback', () => {
  const primary = settings({});
  const backup = settings({
    baseUrl: 'https://backup.example.com/v1',
    apiKey: 'sk-backup',
    model: 'backup-model',
  });

  test('uses the backup provider on 429 rate limit', async () => {
    const { transport, requests } = scriptedTransport([
      (_request, handlers) => {
        handlers.onError(
          new FloatingApiError('rate_limit', 'Rate limited (429).', {
            status: 429,
          }),
        );
      },
      (_request, handlers) => {
        handlers.onDelta('backup reply');
        handlers.onDone('backup reply');
      },
    ]);
    const onFallback = jest.fn();
    const adapter = createNativeAdapter({
      transport,
      getSettings: () => primary,
      getFallbackSettings: () => backup,
      onFallback,
    });
    const reply = await adapter.onAsk('Hello', undefined, {
      history: [],
      systemPrompt: '',
    });
    expect(reply).toBe('backup reply');
    expect(requests).toHaveLength(2);
    expect(requests[0].url).toBe(
      'https://primary.example.com/v1/chat/completions',
    );
    expect(requests[1].url).toBe(
      'https://backup.example.com/v1/chat/completions',
    );
    expect(requests[1].apiKey).toBe('sk-backup');
    expect(requests[1].body.model).toBe('backup-model');
    expect(onFallback).toHaveBeenCalledTimes(1);
  });

  test('uses the backup provider on network error and 5xx', async () => {
    for (const error of [
      new FloatingApiError('network', 'Network error.'),
      new FloatingApiError('server', 'Server error (503).', { status: 503 }),
      new FloatingApiError('timeout', 'Timeout.'),
    ]) {
      const { transport, requests } = scriptedTransport([
        (_request, handlers) => handlers.onError(error),
        (_request, handlers) => handlers.onDone('ok from backup'),
      ]);
      const adapter = createNativeAdapter({
        transport,
        getSettings: () => primary,
        getFallbackSettings: () => backup,
      });
      await expect(
        adapter.onAsk('Hi', undefined, { history: [], systemPrompt: '' }),
      ).resolves.toBe('ok from backup');
      expect(requests).toHaveLength(2);
    }
  });

  test('does not use the backup provider on an invalid key (401)', async () => {
    const { transport, requests } = scriptedTransport([
      (_request, handlers) => {
        handlers.onError(
          new FloatingApiError('auth', 'Invalid API key (401).', {
            status: 401,
          }),
        );
      },
      (_request, handlers) => handlers.onDone('should not run'),
    ]);
    const onFallback = jest.fn();
    const adapter = createNativeAdapter({
      transport,
      getSettings: () => primary,
      getFallbackSettings: () => backup,
      onFallback,
    });
    await expect(
      adapter.onAsk('Hi', undefined, { history: [], systemPrompt: '' }),
    ).rejects.toMatchObject({ code: 'auth' });
    expect(requests).toHaveLength(1);
    expect(onFallback).not.toHaveBeenCalled();
  });

  test('does not switch providers after a partial stream was already shown', async () => {
    const { transport, requests } = scriptedTransport([
      (_request, handlers) => {
        handlers.onDelta('partial ');
        handlers.onError(
          new FloatingApiError('server', 'Server error (500).', { status: 500 }),
        );
      },
      (_request, handlers) => handlers.onDone('backup'),
    ]);
    const adapter = createNativeAdapter({
      transport,
      getSettings: () => primary,
      getFallbackSettings: () => backup,
    });
    await expect(
      adapter.onAsk('Hi', undefined, { history: [], systemPrompt: '' }),
    ).rejects.toMatchObject({ code: 'server' });
    expect(requests).toHaveLength(1);
  });

  test('no backup configured keeps the original error', async () => {
    const { transport, requests } = scriptedTransport([
      (_request, handlers) => {
        handlers.onError(new FloatingApiError('network', 'Network error.'));
      },
    ]);
    const adapter = createNativeAdapter({
      transport,
      getSettings: () => primary,
      getFallbackSettings: () => null,
    });
    await expect(
      adapter.onAsk('Hi', undefined, { history: [], systemPrompt: '' }),
    ).rejects.toMatchObject({ code: 'network' });
    expect(requests).toHaveLength(1);
  });
});
