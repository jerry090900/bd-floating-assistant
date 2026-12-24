import {
  BUILT_IN_PRESETS,
  CUSTOM_PERSONA_ID,
  DEFAULT_PERSONA_STATE,
  activeSystemPrompt,
  addCustomPreset,
  allPresets,
  createMemoryPersonaStorage,
  loadPersonaState,
  removeCustomPreset,
  savePersonaState,
  selectPreset,
  updateCustomPreset,
} from '../../src/personas';

describe('persona presets', () => {
  test('ships Rem as the first built-in preset', () => {
    expect(BUILT_IN_PRESETS.map(preset => preset.id)).toEqual([
      'rem',
      'default',
      'concise',
      'coder',
    ]);
    expect(BUILT_IN_PRESETS[0].name).toBe('Rem');
    expect(BUILT_IN_PRESETS[0].systemPrompt).toContain('Rem');
    expect(allPresets([])).toHaveLength(4);
    expect(DEFAULT_PERSONA_STATE.activeId).toBe('rem');
  });

  test('the default Rem prompt keeps the Re:Zero maid and the assistant skills', () => {
    const prompt = BUILT_IN_PRESETS[0].systemPrompt;
    expect(prompt).toContain('Re:Zero');
    expect(prompt).toContain('maid');
    expect(prompt).toContain('polite');
    expect(prompt).toContain('humble');
    expect(prompt.toLowerCase()).toContain('summarize');
    expect(prompt.toLowerCase()).toContain('timers');
    expect(prompt.toLowerCase()).toContain('search the web');
    expect(prompt).not.toContain('boastful');
    expect(activeSystemPrompt(DEFAULT_PERSONA_STATE)).toBe(prompt);
  });

  test('creates, renames and deletes a custom preset', () => {
    let state = addCustomPreset(DEFAULT_PERSONA_STATE, '  My style ', '  Be brief.  ', 42);
    expect(state.presets).toHaveLength(1);
    expect(state.presets[0]).toMatchObject({
      id: 'custom-42',
      name: 'My style',
      systemPrompt: 'Be brief.',
      builtIn: false,
    });
    expect(state.activeId).toBe('custom-42');

    state = updateCustomPreset(state, 'custom-42', { name: 'Renamed' });
    expect(state.presets[0].name).toBe('Renamed');

    state = removeCustomPreset(state, 'custom-42');
    expect(state.presets).toHaveLength(0);
    expect(state.activeId).toBe('rem');
  });

  test('ignores empty input and caps the name', () => {
    const same = addCustomPreset(DEFAULT_PERSONA_STATE, '   ', 'prompt');
    expect(same.presets).toHaveLength(0);
    const long = addCustomPreset(
      DEFAULT_PERSONA_STATE,
      'n'.repeat(80),
      'prompt',
      7,
    );
    expect(long.presets[0].name).toHaveLength(40);
  });

  test('selects a preset and returns its prompt', () => {
    const state = selectPreset(DEFAULT_PERSONA_STATE, 'coder');
    expect(activeSystemPrompt(state)).toContain('coding helper');
    expect(
      activeSystemPrompt({ ...state, activeId: CUSTOM_PERSONA_ID, customPrompt: 'Mine.' }),
    ).toBe('Mine.');
  });

  test('saves and loads through injected storage', async () => {
    const storage = createMemoryPersonaStorage();
    const saved = await savePersonaState(
      storage,
      addCustomPreset(DEFAULT_PERSONA_STATE, 'Saved', 'Prompt text', 11),
    );
    const loaded = await loadPersonaState(storage);
    expect(loaded.presets).toHaveLength(1);
    expect(loaded.activeId).toBe(saved.activeId);
    expect(loaded.presets[0].name).toBe('Saved');
  });

  test('falls back safely on bad storage data', async () => {
    const storage = createMemoryPersonaStorage();
    await storage.write('bd.personas.v1', 'not json');
    const loaded = await loadPersonaState(storage);
    expect(loaded.activeId).toBe('rem');
    expect(loaded.presets).toEqual([]);
  });
});
