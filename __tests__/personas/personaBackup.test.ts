import {
  addCustomPreset,
  updateCustomPreset,
  DEFAULT_PERSONA_STATE,
  activeSystemPrompt,
} from '../../src/personas';
import {
  buildPersonaStateBackup,
  parsePersonaStateBackup,
} from '../../src/personas/backup';
import { exportProviderConfig } from '../../src/floating/providerStore';
import { createDefaultProviderState } from '../../src/floating/providerStore';

describe('local persona backup', () => {
  test('saves and restores custom personas on this phone', () => {
    const created = addCustomPreset(
      DEFAULT_PERSONA_STATE,
      'Study coach',
      'Explain slowly with one example.',
      1000,
    );
    const edited = updateCustomPreset(created, 'custom-1000', {
      systemPrompt: 'Explain slowly with two examples.',
    });
    const json = buildPersonaStateBackup(edited);
    const restored = parsePersonaStateBackup(json);

    expect(restored.presets).toHaveLength(1);
    expect(restored.presets[0].name).toBe('Study coach');
    expect(restored.activeId).toBe('custom-1000');
    expect(activeSystemPrompt(restored)).toBe(
      'Explain slowly with two examples.',
    );
  });

  test('rejects a file that is not a persona backup', () => {
    expect(() => parsePersonaStateBackup('')).toThrow('empty');
    expect(() => parsePersonaStateBackup('{oops')).toThrow('valid JSON');
    expect(() => parsePersonaStateBackup('{"kind":"other"}')).toThrow(
      'not a BD Assistant persona backup',
    );
  });

  test('never puts a custom persona in a provider config export', () => {
    const created = addCustomPreset(
      DEFAULT_PERSONA_STATE,
      'Private style',
      'A very private system prompt.',
      2000,
    );
    const json = exportProviderConfig(createDefaultProviderState(), false);
    expect(json).not.toContain('Private style');
    expect(json).not.toContain('A very private system prompt.');
    expect(buildPersonaStateBackup(created)).toContain('Private style');
  });
});
