import {
  FLOATING_PROVIDERS,
  findProviderByBaseUrl,
  getProviderPreset,
  providerNameForBaseUrl,
} from '../../src/floating/providers';

describe('floating provider presets', () => {
  test('lists the 2026 presets with accurate endpoints and protocols', () => {
    const byId = Object.fromEntries(
      FLOATING_PROVIDERS.map(provider => [provider.id, provider]),
    );
    expect(FLOATING_PROVIDERS.map(provider => provider.id)).toEqual([
      'openai',
      'openrouter',
      'gemini',
      'anthropic',
      'groq',
      'deepseek',
      'mistral',
      'cerebras',
      'ollama',
      'lmstudio',
      'custom',
    ]);
    expect(byId.openai.baseUrl).toBe('https://api.openai.com/v1');
    expect(byId.openai.protocol).toBe('openai-compatible');
    expect(byId.openrouter.baseUrl).toBe('https://openrouter.ai/api/v1');
    expect(byId.openrouter.protocol).toBe('openai-compatible');
    expect(byId.gemini.baseUrl).toBe(
      'https://generativelanguage.googleapis.com/v1beta/openai',
    );
    expect(byId.anthropic.baseUrl).toBe('https://api.anthropic.com/v1');
    expect(byId.anthropic.protocol).toBe('anthropic');
    expect(byId.groq.baseUrl).toBe('https://api.groq.com/openai/v1');
    expect(byId.deepseek.baseUrl).toBe('https://api.deepseek.com');
    expect(byId.deepseek.models).toEqual(['deepseek-flash', 'deepseek-v4-pro']);
    expect(byId.mistral.baseUrl).toBe('https://api.mistral.ai/v1');
    expect(byId.cerebras.baseUrl).toBe('https://api.cerebras.ai/v1');
    expect(byId.ollama.baseUrl).toBe('http://localhost:11434');
    expect(byId.ollama.protocol).toBe('ollama');
    expect(byId.ollama.keyOptional).toBe(true);
    expect(byId.lmstudio.baseUrl).toBe('http://localhost:1234/v1');
    expect(byId.lmstudio.keyOptional).toBe(true);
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
    expect(
      findProviderByBaseUrl(
        'https://generativelanguage.googleapis.com/v1beta/openai/',
      ),
    ).toBe('gemini');
    expect(findProviderByBaseUrl('https://api.anthropic.com/v1')).toBe(
      'anthropic',
    );
    expect(findProviderByBaseUrl('http://localhost:11434')).toBe('ollama');
    expect(findProviderByBaseUrl('http://127.0.0.1:11434')).toBe('ollama');
    expect(findProviderByBaseUrl('http://localhost:1234/v1')).toBe('lmstudio');
    expect(findProviderByBaseUrl('https://api.mistral.ai/v1')).toBe('mistral');
    expect(findProviderByBaseUrl('https://api.cerebras.ai/v1')).toBe(
      'cerebras',
    );
    expect(findProviderByBaseUrl('https://example.com/v1')).toBe('custom');
    expect(findProviderByBaseUrl('')).toBe('custom');
    expect(providerNameForBaseUrl('https://api.groq.com/openai/v1')).toBe(
      'Groq',
    );
    expect(getProviderPreset('custom').name).toBe('Custom');
    expect(getProviderPreset('openai').models[0]).toBe('gpt-4o-mini');
    expect(getProviderPreset('unknown-id').id).toBe('custom');
  });
});
