import {
  FLOATING_PROVIDERS,
  findProviderByBaseUrl,
  getProviderPreset,
  providerNameForBaseUrl,
} from '../../src/floating/providers';

describe('floating provider presets', () => {
  test('lists the required presets with base URLs and suggested models', () => {
    const byId = Object.fromEntries(
      FLOATING_PROVIDERS.map(provider => [provider.id, provider]),
    );
    expect(FLOATING_PROVIDERS.map(provider => provider.id)).toEqual([
      'openai',
      'openrouter',
      'groq',
      'deepseek',
      'custom',
    ]);
    expect(byId.openai.baseUrl).toBe('https://api.openai.com/v1');
    expect(byId.openai.models).toEqual(['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o']);
    expect(byId.openrouter.baseUrl).toBe('https://openrouter.ai/api/v1');
    expect(byId.openrouter.models).toEqual([
      'free/kimi-k3',
      'google/gemini-2.0-flash-exp:free',
      'meta-llama/llama-3.3-70b-instruct:free',
    ]);
    expect(byId.groq.baseUrl).toBe('https://api.groq.com/openai/v1');
    expect(byId.groq.models).toEqual([
      'llama-3.3-70b-versatile',
      'llama-3.1-8b-instant',
      'mixtral-8x7b-32768',
    ]);
    expect(byId.deepseek.baseUrl).toBe('https://api.deepseek.com');
    expect(byId.deepseek.models).toEqual([
      'deepseek-chat',
      'deepseek-reasoner',
    ]);
    expect(byId.custom.baseUrl).toBe('');
    expect(byId.custom.models).toEqual([]);
  });

  test('matches a base URL to a preset and falls back to custom', () => {
    expect(findProviderByBaseUrl('https://api.openai.com/v1')).toBe('openai');
    expect(findProviderByBaseUrl('https://api.groq.com/openai/v1/')).toBe(
      'groq',
    );
    expect(findProviderByBaseUrl('api.deepseek.com')).toBe('deepseek');
    expect(findProviderByBaseUrl('https://openrouter.ai/api/v1')).toBe(
      'openrouter',
    );
    expect(findProviderByBaseUrl('https://example.com/v1')).toBe('custom');
    expect(findProviderByBaseUrl('')).toBe('custom');
    expect(providerNameForBaseUrl('https://api.groq.com/openai/v1')).toBe(
      'Groq',
    );
    expect(getProviderPreset('custom').name).toBe('Custom');
    expect(getProviderPreset('openai').models[0]).toBe('gpt-4o-mini');
  });
});
