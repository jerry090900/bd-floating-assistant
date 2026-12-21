import {
  MODEL_CACHE_STORAGE_KEY,
  findModelCacheEntry,
  loadModelCache,
  modelCacheKey,
  parseModelCache,
  saveModelCacheEntry,
  upsertModelCacheEntry,
  type ModelCacheEntry,
} from '../../src/floating/modelCache';
import {
  buildOverlayNotification,
  HIDDEN_BUBBLE_TEXT,
} from '../../src/floating/overlayNotification';

function makeStorage(): {
  storage: {
    read(key: string): Promise<string | null>;
    write(key: string, value: string): Promise<void>;
  };
  data: Record<string, string>;
} {
  const data: Record<string, string> = {};
  return {
    data,
    storage: {
      read: async (key: string) => data[key] ?? null,
      write: async (key: string, value: string) => {
        data[key] = value;
      },
    },
  };
}

describe('saved model list', () => {
  test('keeps the loaded count across a restart', async () => {
    const { storage, data } = makeStorage();
    await saveModelCacheEntry(storage, {
      baseUrl: 'https://freeai.com/api/v1',
      protocol: 'openai-compatible',
      models: [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }],
      checkedAt: 1000,
    });
    expect(data[MODEL_CACHE_STORAGE_KEY]).toContain('m3');
    const entries = await loadModelCache(storage);
    expect(entries[0].models).toHaveLength(3);
    expect(
      findModelCacheEntry(entries, 'https://freeai.com/api/v1')?.models.length,
    ).toBe(3);
  });

  test('replaces the entry for the same endpoint and keeps others', () => {
    const first: ModelCacheEntry = {
      baseUrl: 'https://a.example/v1',
      protocol: 'openai-compatible',
      models: [{ id: 'a' }],
      checkedAt: 1,
    };
    const second: ModelCacheEntry = {
      baseUrl: 'https://b.example/v1',
      protocol: 'openai-compatible',
      models: [{ id: 'b' }],
      checkedAt: 2,
    };
    let entries = upsertModelCacheEntry([], first);
    entries = upsertModelCacheEntry(entries, second);
    entries = upsertModelCacheEntry(entries, { ...first, checkedAt: 3 });
    expect(entries).toHaveLength(2);
    expect(entries[0].checkedAt).toBe(3);
    expect(findModelCacheEntry(entries, 'https://b.example/v1')?.models[0].id).toBe(
      'b',
    );
  });

  test('parses broken cache data as empty', () => {
    expect(parseModelCache(null)).toEqual([]);
    expect(parseModelCache('{oops')).toEqual([]);
    expect(parseModelCache('{"entries":[{"baseUrl":"","models":[]}]}')).toEqual([]);
    expect(
      parseModelCache(
        JSON.stringify({
          entries: [{ baseUrl: 'https://x/v1', models: [{ id: 'a' }, { id: 'a' }] }],
        }),
      )[0].models,
    ).toHaveLength(1);
  });

  test('a storage failure never throws and keeps the value in memory', async () => {
    await expect(
      saveModelCacheEntry(
        {
          read: async () => {
            throw new Error('broken');
          },
          write: async () => {
            throw new Error('broken');
          },
        },
        {
          baseUrl: 'https://x/v1',
          protocol: 'openai-compatible',
          models: [{ id: 'a' }],
          checkedAt: 1,
        },
      ),
    ).resolves.toHaveLength(1);
    await expect(
      loadModelCache({
        read: async () => {
          throw new Error('broken');
        },
        write: async () => undefined,
      }),
    ).resolves.toEqual([]);
    expect(modelCacheKey('https://X/v1')).toBe('https://x/v1|openai-compatible');
  });
});

describe('hidden bubble notification', () => {
  test('shows Show bubble and Stop and restores on tap', () => {
    const model = buildOverlayNotification({ bubbleHidden: true });
    expect(model.text).toBe(HIDDEN_BUBBLE_TEXT);
    expect(model.actions).toEqual(['show', 'stop']);
    expect(model.contentAction).toBe('show');
    expect(model.key).toBe('hidden');
  });

  test('visible state keeps the normal actions and a changed key', () => {
    const ready = buildOverlayNotification({ bubbleHidden: false });
    expect(ready.contentAction).toBe('openApp');
    expect(ready.actions).toEqual(['stopReply', 'newChat', 'close']);
    expect(ready.text).toBe('Ready. Tap to open.');
    const speaking = buildOverlayNotification({
      bubbleHidden: false,
      state: 'speaking',
      lastReply: '**Hello** there.',
    });
    expect(speaking.text).toBe('Hello there.');
    expect(speaking.key).not.toBe(ready.key);
  });
});
