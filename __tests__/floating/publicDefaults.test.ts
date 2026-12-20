import {
  buildPersonaBackup,
  DEFAULT_SYSTEM_PROMPT,
  MAX_PERSONA_CHARS,
  normalizeLocalPersona,
  parsePersonaBackup,
} from '../../src/floating/persona';
import { composeSystemPrompt } from '../../src/floating/apiClient';
import {
  exportableProfile,
  exportProviderConfig,
  normalizeProfile,
  normalizeProviderState,
} from '../../src/floating/providerStore';

function makeState() {
  return normalizeProviderState({
    profiles: [
      normalizeProfile({
        id: 'p1',
        name: 'Test provider',
        baseUrl: 'https://api.example.com/v1',
        model: 'test-model',
        apiKey: 'sk-secret-value',
      }),
    ],
    activeProfileId: 'p1',
    fallbackProfileId: null,
  });
}

describe('neutral public defaults', () => {
  test('the default system prompt is neutral BD Assistant text', () => {
    expect(DEFAULT_SYSTEM_PROMPT).toContain('BD Assistant');
    expect(DEFAULT_SYSTEM_PROMPT.toLowerCase()).not.toContain('devig');
    expect(DEFAULT_SYSTEM_PROMPT.toLowerCase()).not.toContain('teasing');
  });

  test('an empty persona selects the neutral default', () => {
    expect(composeSystemPrompt('   ', [])).toBe(DEFAULT_SYSTEM_PROMPT);
  });

  test('a local persona overrides the default and is capped', () => {
    expect(composeSystemPrompt('Answer in short bullets.', [])).toBe(
      'Answer in short bullets.',
    );
    const long = 'x'.repeat(MAX_PERSONA_CHARS + 50);
    expect(normalizeLocalPersona(long)).toHaveLength(MAX_PERSONA_CHARS);
  });

  test('a persona backup round-trips and never carries API keys', () => {
    const json = buildPersonaBackup('Answer in short bullets.');
    expect(json).not.toContain('sk-secret-value');
    expect(json).not.toContain('apiKey');
    expect(parsePersonaBackup(json)).toBe('Answer in short bullets.');
  });

  test('a provider config export strips the persona and API keys', () => {
    const json = exportProviderConfig(makeState(), false);
    expect(json).not.toContain('sk-secret-value');
    expect(json).not.toContain('systemPrompt');
    expect(json).not.toContain('persona');
    const parsed = JSON.parse(json);
    expect(parsed.includesApiKeys).toBe(false);
    expect(parsed.profiles[0].accountName).toBeUndefined();
  });

  test('exportableProfile keeps only allow-listed fields', () => {
    const state = makeState();
    const exported = exportableProfile(
      { ...state.profiles[0], systemPrompt: 'private text' } as never,
      false,
    ) as unknown as Record<string, unknown>;
    expect(exported.systemPrompt).toBeUndefined();
    expect(exported.apiKey).toBeUndefined();
    expect(exported.baseUrl).toBe('https://api.example.com/v1');
  });
});
