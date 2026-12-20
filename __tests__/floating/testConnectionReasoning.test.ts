import { extractProbeReasoning, testConnection } from '../../src/floating/apiClient';

function chatResponse(payload: unknown): Response {
  return {
    ok: true,
    status: 200,
    url: 'https://api.example.com/v1/chat/completions',
    headers: { get: () => 'application/json' },
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  } as unknown as Response;
}

const SETTINGS = {
  baseUrl: 'https://api.example.com/v1',
  apiKey: 'sk-test',
  model: 'subq-savant-1.4',
};

describe('Test connection on reasoning models', () => {
  test('a reply with only reasoning_content counts as connected', async () => {
    const fetchImpl = (async () =>
      chatResponse({
        choices: [
          {
            finish_reason: 'length',
            message: { role: 'assistant', content: '', reasoning_content: 'Let me think…' },
          },
        ],
      })) as unknown as typeof fetch;
    await expect(testConnection(SETTINGS, fetchImpl)).resolves.toContain('Reasoning');
  });

  test('a length stop with no content counts as connected', async () => {
    const fetchImpl = (async () =>
      chatResponse({
        choices: [{ finish_reason: 'length', message: { role: 'assistant', content: '' } }],
      })) as unknown as typeof fetch;
    await expect(testConnection(SETTINGS, fetchImpl)).resolves.toContain('token limit');
  });

  test('a real empty answer still fails', async () => {
    const fetchImpl = (async () =>
      chatResponse({
        choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '  ' } }],
      })) as unknown as typeof fetch;
    await expect(testConnection(SETTINGS, fetchImpl)).rejects.toMatchObject({
      code: 'empty_reply',
    });
  });

  test('asks for more than one token so reasoning fits', async () => {
    let sentBody = '';
    const fetchImpl = ((_url: string, init: { body?: string }) => {
      sentBody = init.body ?? '';
      return Promise.resolve(
        chatResponse({
          choices: [{ finish_reason: 'stop', message: { content: 'OK' } }],
        }),
      );
    }) as unknown as typeof fetch;
    await expect(testConnection(SETTINGS, fetchImpl)).resolves.toBe('OK');
    expect(JSON.parse(sentBody).max_tokens).toBeGreaterThan(1);
  });

  test('extractProbeReasoning reads reasoning and finish_reason', () => {
    expect(
      extractProbeReasoning({
        choices: [{ finish_reason: 'length', message: { reasoning: 'why' } }],
      }),
    ).toEqual({ usedReasoning: true, finishReason: 'length' });
  });
});
