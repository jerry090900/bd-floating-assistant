import {
  addProfile,
  buildModelSwitchTargets,
  cacheProfileModels,
  createDefaultProviderState,
  deleteProfile,
  duplicateProfile,
  exportProviderConfig,
  getActiveProfile,
  getFallbackProfile,
  nextModelSwitchTarget,
  normalizeProviderState,
  normalizeProfile,
  parseProviderConfig,
  renameProfile,
  setActiveProfile,
  setFallbackProfile,
  updateProfile,
} from '../../src/floating/providerStore';
import {
  loadProviderState,
  persistProviderState,
  resetStorageMemoryForTests,
} from '../../src/floating/storage';

describe('provider profiles', () => {
  beforeEach(() => {
    resetStorageMemoryForTests();
  });

  test('multiple saved profiles keep separate keys and models', async () => {
    let state = createDefaultProviderState();
    const firstId = state.activeProfileId;
    state = updateProfile(state, firstId, {
      apiKey: 'sk-openai-111',
      model: 'gpt-4o-mini',
    });
    state = addProfile(state, {
      name: 'Groq fast',
      presetId: 'groq',
      protocol: 'openai-compatible',
      baseUrl: 'https://api.groq.com/openai/v1',
      model: 'llama-3.3-70b-versatile',
      apiKey: 'gsk-groq-222',
    });
    const second = state.profiles[state.profiles.length - 1];
    state = addProfile(state, {
      name: 'Local Ollama',
      presetId: 'ollama',
      protocol: 'ollama',
      baseUrl: 'http://localhost:11434',
      model: 'llama3.2:latest',
      apiKey: '',
    });

    expect(state.profiles).toHaveLength(3);
    const openai = state.profiles.find(profile => profile.id === firstId)!;
    const groq = state.profiles.find(profile => profile.id === second.id)!;
    expect(openai.apiKey).toBe('sk-openai-111');
    expect(openai.model).toBe('gpt-4o-mini');
    expect(groq.apiKey).toBe('gsk-groq-222');
    expect(groq.model).toBe('llama-3.3-70b-versatile');

    // Updating Groq must not overwrite OpenAI.
    state = updateProfile(state, second.id, { model: 'llama-3.1-8b-instant' });
    expect(getActiveProfile(state).apiKey).toBe('sk-openai-111');
    expect(state.profiles.find(profile => profile.id === second.id)?.model).toBe(
      'llama-3.1-8b-instant',
    );

    // Keys round-trip through separate encrypted storage entries per profile.
    await persistProviderState(state);
    const loaded = await loadProviderState();
    expect(loaded).not.toBeNull();
    expect(loaded?.profiles).toHaveLength(3);
    expect(
      loaded?.profiles.find(profile => profile.id === firstId)?.apiKey,
    ).toBe('sk-openai-111');
    expect(
      loaded?.profiles.find(profile => profile.id === second.id)?.apiKey,
    ).toBe('gsk-groq-222');
  });

  test('JSON export strips API keys by default and includes them only on request', () => {
    let state = createDefaultProviderState();
    state = updateProfile(state, state.activeProfileId, {
      apiKey: 'sk-very-secret-key',
      model: 'gpt-4o-mini',
    });
    const withoutKeys = exportProviderConfig(state);
    expect(withoutKeys).not.toContain('sk-very-secret-key');
    const parsed = JSON.parse(withoutKeys);
    expect(parsed.includesApiKeys).toBe(false);
    expect(parsed.profiles[0].apiKey).toBeUndefined();
    expect(parsed.profiles[0].model).toBe('gpt-4o-mini');

    const withKeys = exportProviderConfig(state, true);
    expect(withKeys).toContain('sk-very-secret-key');
    expect(JSON.parse(withKeys).includesApiKeys).toBe(true);
  });

  test('JSON import validates strictly and merges profiles', () => {
    let base = createDefaultProviderState();
    base = updateProfile(base, base.activeProfileId, {
      apiKey: 'sk-base-key',
    });
    const exportJson = exportProviderConfig(
      normalizeProviderState({
        profiles: [
          normalizeProfile({
            id: 'p-groq',
            name: 'Groq',
            presetId: 'groq',
            baseUrl: 'https://api.groq.com/openai/v1',
            model: 'llama-3.3-70b-versatile',
            apiKey: 'gsk-imported-key',
          }),
        ],
        activeProfileId: 'p-groq',
        fallbackProfileId: null,
      }),
      true,
    );
    const result = parseProviderConfig(exportJson, base);
    expect(result.importedCount).toBe(1);
    expect(result.includesApiKeys).toBe(true);
    expect(result.state.profiles).toHaveLength(2);
    expect(result.state.profiles.some(item => item.apiKey === 'gsk-imported-key')).toBe(
      true,
    );
    expect(result.state.profiles.some(item => item.apiKey === 'sk-base-key')).toBe(
      true,
    );

    expect(() => parseProviderConfig('')).toThrow('Paste');
    expect(() => parseProviderConfig('{not json')).toThrow('valid JSON');
    expect(() =>
      parseProviderConfig(JSON.stringify({ version: 99, profiles: [] })),
    ).toThrow('version');
    expect(() =>
      parseProviderConfig(
        JSON.stringify({
          version: 1,
          profiles: [{ name: 'No URL', baseUrl: '', model: 'm' }],
        }),
      ),
    ).toThrow('baseUrl');
    expect(() =>
      parseProviderConfig(
        JSON.stringify({
          version: 1,
          profiles: [
            {
              name: 'Bad protocol',
              baseUrl: 'https://api.example.com/v1',
              model: 'm',
              protocol: 'ftp',
            },
          ],
        }),
      ),
    ).toThrow('protocol');
  });

  test('duplicate, rename, delete and backup rules', () => {
    let state = createDefaultProviderState();
    const first = state.activeProfileId;
    state = duplicateProfile(state, first);
    const copy = state.profiles[1];
    expect(copy.id).not.toBe(first);
    expect(copy.name).toContain('copy');
    state = renameProfile(state, copy.id, '  My Groq  ');
    expect(state.profiles[1].name).toBe('My Groq');

    state = setFallbackProfile(state, copy.id);
    expect(getFallbackProfile(state)?.id).toBe(copy.id);
    // Activating the backup clears the backup slot.
    state = setActiveProfile(state, copy.id);
    expect(state.fallbackProfileId).toBeNull();
    expect(getActiveProfile(state).id).toBe(copy.id);

    state = deleteProfile(state, copy.id);
    expect(state.profiles).toHaveLength(1);
    expect(state.activeProfileId).toBe(first);
    expect(deleteProfile(state, first)).toBe(state);

    const recovered = normalizeProviderState({
      profiles: [normalizeProfile({ id: 'only', baseUrl: 'https://x.example/v1' })],
      activeProfileId: 'missing',
      fallbackProfileId: 'missing',
    });
    expect(recovered.activeProfileId).toBe('only');
    expect(recovered.fallbackProfileId).toBeNull();
  });

  test('caches models per profile with a timestamp', () => {
    let state = createDefaultProviderState();
    const id = state.activeProfileId;
    state = cacheProfileModels(
      state,
      id,
      [{ id: 'm2', contextLength: 128000 }, { id: 'm1', free: true }],
      123456,
    );
    expect(state.profiles[0].lastCheckedAt).toBe(123456);
    expect(state.profiles[0].cachedModels.map(model => model.id)).toEqual([
      'm2',
      'm1',
    ]);
  });

  test('model switch targets cycle favorites and saved profiles', () => {
    let state = createDefaultProviderState();
    const first = state.activeProfileId;
    state = updateProfile(state, first, {
      model: 'gpt-4o-mini',
      apiKey: 'sk-a',
    });
    state = addProfile(state, {
      name: 'Groq',
      presetId: 'groq',
      baseUrl: 'https://api.groq.com/openai/v1',
      model: 'llama-3.3-70b-versatile',
      apiKey: 'gsk-b',
    });
    const targets = buildModelSwitchTargets(state, ['gpt-4o', 'gpt-4o-mini']);
    expect(targets.map(target => target.label)).toEqual([
      'gpt-4o',
      'gpt-4o-mini',
      'Groq · llama-3.3-70b-versatile',
    ]);
    const next = nextModelSwitchTarget(targets, first, 'gpt-4o-mini');
    expect(next).toEqual({
      profileId: state.profiles[1].id,
      model: 'llama-3.3-70b-versatile',
      label: 'Groq · llama-3.3-70b-versatile',
    });
    const wrapped = nextModelSwitchTarget(targets, state.profiles[1].id, 'llama-3.3-70b-versatile');
    expect(wrapped?.model).toBe('gpt-4o');
  });
});
