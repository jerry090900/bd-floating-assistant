import {
  buildChatCompletionsUrl,
  cycleFavoriteModel,
  DEFAULT_BASE_URL,
  DEFAULT_SETTINGS,
  DEFAULT_TIMEOUT_MS,
  maskApiKey,
  normalizeBaseUrl,
  normalizeFavoriteModels,
  normalizeSettings,
  toggleFavoriteModel,
  validateSettings,
} from '../../src/floating/settings';

describe('floating settings', () => {
  test('normalizes base URLs and builds the completions URL', () => {
    expect(normalizeBaseUrl('  https://api.groq.com/openai/v1/  ')).toBe(
      'https://api.groq.com/openai/v1',
    );
    expect(normalizeBaseUrl('api.deepseek.com/v1')).toBe(
      'https://api.deepseek.com/v1',
    );
    expect(normalizeBaseUrl('')).toBe('');
    expect(buildChatCompletionsUrl('https://api.openai.com/v1')).toBe(
      'https://api.openai.com/v1/chat/completions',
    );
    expect(
      buildChatCompletionsUrl(
        'https://openrouter.ai/api/v1/chat/completions',
      ),
    ).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(buildChatCompletionsUrl('')).toBe('');
  });

  test('normalizes partial or corrupt settings safely', () => {
    expect(normalizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS.baseUrl).toBe(DEFAULT_BASE_URL);
    expect(DEFAULT_SETTINGS.timeoutMs).toBe(DEFAULT_TIMEOUT_MS);
    const normalized = normalizeSettings({
      baseUrl: ' api.example.com/v1 ',
      apiKey: '  sk-123  ',
      model: '  m1  ',
      favoriteModels: ['a', 'a', ' ', 4 as unknown as string, 'b', 'c', 'd'],
      systemPrompt: '  Be kind  ',
      streaming: false,
    });
    expect(normalized).toEqual({
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-123',
      model: 'm1',
      favoriteModels: ['a', 'b', 'c'],
      systemPrompt: 'Be kind',
      streaming: false,
      protocol: 'openai-compatible',
      reasoningEffort: 'default',
      timeoutMs: DEFAULT_TIMEOUT_MS,
      customHeaders: {},
    });
    expect(normalizeFavoriteModels('nope')).toEqual([]);
    expect(
      normalizeSettings({ apiKey: ' sk-abc\u200B\n' }).apiKey,
    ).toBe('sk-abc');
    expect(
      normalizeSettings({ timeoutMs: 10 }).timeoutMs,
    ).toBe(5000);
  });

  test('derives the protocol from known presets when missing', () => {
    expect(
      normalizeSettings({ baseUrl: 'https://api.anthropic.com/v1' }).protocol,
    ).toBe('anthropic');
    expect(
      normalizeSettings({ baseUrl: 'http://localhost:11434' }).protocol,
    ).toBe('ollama');
  });

  test('validates required fields and local URLs', () => {
    const valid = normalizeSettings({
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-abc',
      model: 'gpt-4o-mini',
    });
    expect(validateSettings(valid)).toBeNull();
    expect(
      validateSettings({ ...valid, apiKey: '' })?.message,
    ).toContain('API key');
    expect(
      validateSettings({ ...valid, baseUrl: 'ftp:/bad' })?.code,
    ).toBe('invalid_url');
    expect(
      validateSettings({
        ...valid,
        baseUrl: 'http://localhost:11434/v1',
        apiKey: '',
      }),
    ).toBeNull();
    expect(
      validateSettings({
        ...valid,
        baseUrl: 'http://192.168.0.5:8080/v1',
        apiKey: '',
      }),
    ).toBeNull();
    expect(
      validateSettings({
        ...valid,
        baseUrl: 'https://ollama.example.com',
        protocol: 'ollama',
        apiKey: '',
      }),
    ).toBeNull();
  });

  test('toggles up to three favorite models', () => {
    let settings = normalizeSettings({ model: 'm1' });
    settings = toggleFavoriteModel(settings);
    expect(settings.favoriteModels).toEqual(['m1']);
    settings = toggleFavoriteModel({ ...settings, model: 'm2' });
    settings = toggleFavoriteModel({ ...settings, model: 'm3' });
    const full = toggleFavoriteModel({ ...settings, model: 'm4' });
    expect(full.favoriteModels).toEqual(['m1', 'm2', 'm3']);
    const removed = toggleFavoriteModel(settings, 'm2');
    expect(removed.favoriteModels).toEqual(['m1', 'm3']);
  });

  test('cycles favorite models and masks keys', () => {
    expect(cycleFavoriteModel('m1', ['m1', 'm2', 'm3'])).toBe('m2');
    expect(cycleFavoriteModel('m3', ['m1', 'm2', 'm3'])).toBe('m1');
    expect(cycleFavoriteModel('other', ['m1', 'm2'])).toBe('m1');
    expect(cycleFavoriteModel('m1', [])).toBe('m1');
    expect(maskApiKey('')).toBe('(none)');
    expect(maskApiKey('short')).toBe('••••');
    expect(maskApiKey('sk-1234567890abcdef')).toBe('sk-…cdef');
  });
});
