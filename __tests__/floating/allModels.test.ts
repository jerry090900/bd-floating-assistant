import {
  LOCAL_GGUF_PROVIDER_ID,
  findModelEntry,
  listAllModels,
  modelListJson,
  normalizeLocalGgufModels,
  selectModelTarget,
} from '../../src/floating/allModels';
import type { FloatingProviderProfile } from '../../src/floating/providerStore';

function profile(
  id: string,
  name: string,
  model: string,
  extras: Partial<FloatingProviderProfile> = {},
): FloatingProviderProfile {
  return {
    id,
    name,
    presetId: 'custom',
    protocol: 'openai-compatible',
    baseUrl: 'https://example.com/v1',
    model,
    apiKey: '',
    customHeaders: {},
    reasoningEffort: 'default',
    timeoutMs: 30000,
    cachedModels: [],
    lastCheckedAt: null,
    recentModels: [],
    ...extras,
  };
}

describe('one model list for the card header', () => {
  test('merges every provider model with local .gguf models', () => {
    const entries = listAllModels(
      [
        profile('p1', 'OpenRouter', 'gpt-4o-mini', {
          recentModels: ['llama-3.3-70b'],
        }),
        profile('p2', 'Groq', 'llama-3.1-8b', {
          cachedModels: [{ id: 'mixtral-8x7b' }, { id: 'gemma2-9b' }],
        }),
      ],
      [{ id: 'qwen3-4b', name: 'Qwen3 4B', path: '/models/qwen3-4b.gguf' }],
    );
    expect(entries.map(entry => entry.label)).toEqual([
      'OpenRouter · gpt-4o-mini',
      'OpenRouter · llama-3.3-70b',
      'Groq · llama-3.1-8b',
      'Groq · mixtral-8x7b',
      'Groq · gemma2-9b',
      'On-device (.gguf) · Qwen3 4B',
    ]);
    expect(entries[5].providerId).toBe(LOCAL_GGUF_PROVIDER_ID);
    expect(entries[5].source).toBe('local');
  });

  test('does not repeat the active model when it is also recent', () => {
    const entries = listAllModels(
      [profile('p1', 'Groq', 'llama-3.1-8b', { recentModels: ['llama-3.1-8b'] })],
      [],
    );
    expect(entries).toHaveLength(1);
  });

  test('picks a remote target and leaves local models to BD-ai', () => {
    const entries = listAllModels(
      [profile('p1', 'Groq', 'llama-3.1-8b')],
      [{ id: 'qwen3-4b', name: 'Qwen3 4B' }],
    );
    expect(selectModelTarget(entries, 'p1::llama-3.1-8b')).toEqual({
      profileId: 'p1',
      model: 'llama-3.1-8b',
    });
    expect(selectModelTarget(entries, 'local-gguf::qwen3-4b')).toBeNull();
    expect(selectModelTarget(entries, 'missing')).toBeNull();
    expect(findModelEntry(entries, 'local-gguf::qwen3-4b')?.source).toBe('local');
  });

  test('reads local models from host data and drops junk', () => {
    expect(
      normalizeLocalGgufModels([
        { name: 'Qwen3 4B', path: '/models/qwen3.gguf', sizeBytes: 2048 },
        { id: 'tiny-1b' },
        { name: 'Qwen3 4B' },
        'nonsense',
        null,
      ]),
    ).toEqual([
      { id: 'qwen3-4b', name: 'Qwen3 4B', path: '/models/qwen3.gguf', sizeBytes: 2048 },
      { id: 'tiny-1b', name: 'tiny-1b' },
    ]);
    expect(normalizeLocalGgufModels(undefined)).toEqual([]);
  });

  test('sends the chooser JSON the card needs', () => {
    const entries = listAllModels(
      [profile('p1', 'Groq', 'llama-3.1-8b')],
      [{ id: 'qwen3-4b', name: 'Qwen3 4B' }],
    );
    const payload = JSON.parse(modelListJson(entries)) as Array<
      Record<string, unknown>
    >;
    expect(payload[0]).toEqual({
      id: 'p1::llama-3.1-8b',
      label: 'Groq · llama-3.1-8b',
      model: 'llama-3.1-8b',
      provider: 'Groq',
      local: false,
    });
    expect(payload[1].local).toBe(true);
  });
});
