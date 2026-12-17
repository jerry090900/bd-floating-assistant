/* eslint-disable no-bitwise */
import { createFetchTransport } from '../../src/floating/transport';
import type { FloatingApiError } from '../../src/floating/errors';

function utf8(text: string): Uint8Array {
  const bytes: number[] = [];
  for (const char of Array.from(text)) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      bytes.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return Uint8Array.from(bytes);
}

function streamResponse(
  chunks: string[],
  contentType = 'text/event-stream',
): Response {
  let index = 0;
  const reader = {
    async read() {
      if (index >= chunks.length) {
        return { done: true, value: undefined };
      }
      const value = utf8(chunks[index]);
      index += 1;
      return { done: false, value };
    },
  };
  return {
    ok: true,
    status: 200,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === 'content-type' ? contentType : null,
    },
    body: { getReader: () => reader },
    text: async () => chunks.join(''),
  } as unknown as Response;
}

function collect(
  transport: ReturnType<typeof createFetchTransport>,
  stream = true,
) {
  return new Promise<{
    content: string;
    deltas: string[];
    error: FloatingApiError | null;
  }>(resolve => {
    const deltas: string[] = [];
    let content = '';
    let error: FloatingApiError | null = null;
    transport.stream(
      {
        url: 'https://api.example.com/v1/chat/completions',
        apiKey: 'sk-test',
        body: { model: 'm', messages: [], stream },
      },
      {
        onDelta(delta) {
          deltas.push(delta);
          content += delta;
        },
        onDone(finalContent) {
          resolve({ content: finalContent, deltas, error });
        },
        onError(nextError) {
          error = nextError;
          resolve({ content, deltas, error });
        },
      },
    );
  });
}

describe('fetch transport', () => {
  test('streams SSE chunks split at awkward boundaries', async () => {
    const transport = createFetchTransport((async () =>
      streamResponse([
        'data: {"choices":[{"delta":{"content":"Hel',
        'lo"}}]}\n\ndata: {"choices":[{"delta":{"content":" world"}}]}\n\n',
        'data: [DONE]\n\n',
      ])) as unknown as typeof fetch);
    const result = await collect(transport);
    expect(result.error).toBeNull();
    expect(result.deltas).toEqual(['Hello', ' world']);
    expect(result.content).toBe('Hello world');
  });

  test('falls back to full JSON when the reply is not event-stream', async () => {
    const transport = createFetchTransport((async () =>
      ({
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        body: null,
        text: async () =>
          JSON.stringify({
            choices: [{ message: { content: 'Full reply' } }],
          }),
      }) as unknown as Response) as typeof fetch);
    const result = await collect(transport);
    expect(result.error).toBeNull();
    expect(result.content).toBe('Full reply');
  });

  test('classifies HTTP errors with the response body', async () => {
    const transport = createFetchTransport((async () =>
      ({
        ok: false,
        status: 429,
        headers: { get: () => 'application/json' },
        body: null,
        text: async () => '{"error":{"message":"too many requests"}}',
      }) as unknown as Response) as typeof fetch);
    const result = await collect(transport);
    expect(result.error?.code).toBe('rate_limit');
  });

  test('maps network failures to a clear network error', async () => {
    const transport = createFetchTransport((async () => {
      throw new TypeError('Network request failed');
    }) as unknown as typeof fetch);
    const result = await collect(transport);
    expect(result.error?.code).toBe('network');
  });
});
