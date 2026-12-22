import {
  CHARACTER_MODE_OPTIONS,
  CHARACTER_STATES,
  CHARACTER_STATE_LABELS,
  RIYA_CHARACTER_ID,
  RIYA_MODES,
  RIYA_PACK,
  RIYA_SAFE_PROMPT,
  SAFE_GUARD_LINE,
  ADULT_GUARD_LINE,
  builtInManifest,
  characterModeFolder,
  composeCharacterPrompt,
  createMemoryCharacterStorage,
  isCharacterMode,
  loadCharacterState,
  modeConfigFor,
  modeFor,
  nextBuiltInCharacter,
  outfitAssetPath,
  parseCharacterState,
  promptOverrideFor,
  removeCustomVariant,
  resetModePrompt,
  saveCharacterState,
  saveCustomVariant,
  setActiveCharacter,
  setMode,
  setModePrompt,
  validateCharacterManifest,
  variantsFor,
  type CharacterStoreState,
} from '../../src/characters';

describe('Riya preset', () => {
  test('is a valid, clean pack with both modes', () => {
    expect(RIYA_PACK.manifest.name).toBe('Riya');
    expect(RIYA_PACK.manifest.id).toBe(RIYA_CHARACTER_ID);
    expect(validateCharacterManifest(RIYA_PACK.manifest).ok).toBe(true);
    expect(RIYA_MODES.safe.systemPrompt).toBe(RIYA_SAFE_PROMPT);
    expect(RIYA_SAFE_PROMPT).toContain('clean and wholesome');
    expect(RIYA_MODES.adult.systemPrompt).not.toBe(RIYA_MODES.safe.systemPrompt);
    for (const mode of CHARACTER_MODE_OPTIONS) {
      const text = RIYA_MODES[mode].systemPrompt.toLowerCase();
      expect(text).toContain('english only');
      expect(text).not.toMatch(/\b(nude|nsfw|explicit scene)\b/);
      if (mode === 'adult') {
        expect(text).toContain('tasteful');
        expect(text).toContain('no explicit sexual content');
      } else {
        expect(text).toContain('clean and wholesome');
      }
      expect(RIYA_MODES[mode].outfits.length).toBeGreaterThan(0);
    }
    expect(RIYA_MODES.safe.defaultOutfitId).toBe('white_saree');
  });

  test('keeps the 8 moods and the switched display labels', () => {
    expect(CHARACTER_STATES).toHaveLength(9);
    expect(CHARACTER_STATE_LABELS.playful).toBe('Teasing');
    expect(CHARACTER_STATE_LABELS.sleeping).toBe('Sleepy');
    expect(CHARACTER_STATE_LABELS.surprised).toBe('Surprised');
  });

  test('resolves the per-mode outfit folder on the phone', () => {
    expect(characterModeFolder('riya', 'safe')).toBe(
      'assets/characters/riya/modes/safe',
    );
    expect(outfitAssetPath('riya', 'adult', 'White Saree')).toBe(
      'assets/characters/riya/modes/adult/outfits/white-saree.png',
    );
    const config = modeConfigFor('riya', 'adult');
    expect(config?.expressions?.playful).toBe('flirty');
    expect(modeConfigFor('rem', 'safe')?.defaultOutfitId).toBe('maid-classic');
    expect(modeConfigFor('nobody', 'safe')).toBeNull();
    expect(builtInManifest('riya')?.name).toBe('Riya');
    expect(nextBuiltInCharacter('rem')).toBe('riya');
    expect(nextBuiltInCharacter('riya')).toBe('rem');
  });

  test('the composed prompt keeps the mode guard', () => {
    const safe = composeCharacterPrompt({
      basePrompt: RIYA_SAFE_PROMPT,
      mode: 'safe',
      memory: { name: 'Alex', preferences: ['tea'], updatedAt: 1 },
    });
    expect(safe).toContain(SAFE_GUARD_LINE);
    expect(safe).toContain("The user's name is Alex.");
    const adult = composeCharacterPrompt({
      basePrompt: RIYA_MODES.adult.systemPrompt,
      mode: 'adult',
      override: 'Be extra cheeky.',
    });
    expect(adult).toContain('Be extra cheeky.');
    expect(adult).toContain(ADULT_GUARD_LINE);
    const empty = composeCharacterPrompt({ basePrompt: '', mode: 'safe' });
    expect(empty).toBe(SAFE_GUARD_LINE);
  });
});

describe('character store: mode switching and custom variants', () => {
  const fresh = (): CharacterStoreState =>
    setActiveCharacter(parseCharacterState(null), RIYA_CHARACTER_ID);

  test('starts safe and switches to adult without losing the safe prompt', () => {
    let state = fresh();
    expect(modeFor(state, RIYA_CHARACTER_ID)).toBe('safe');
    expect(isCharacterMode('adult')).toBe(true);
    expect(isCharacterMode('wild')).toBe(false);
    state = setModePrompt(state, RIYA_CHARACTER_ID, 'safe', 'Safe edit');
    state = setMode(state, RIYA_CHARACTER_ID, 'adult');
    expect(modeFor(state, RIYA_CHARACTER_ID)).toBe('adult');
    state = setModePrompt(state, RIYA_CHARACTER_ID, 'adult', 'Adult edit');
    expect(promptOverrideFor(state, RIYA_CHARACTER_ID, 'adult')).toBe(
      'Adult edit',
    );
    expect(promptOverrideFor(state, RIYA_CHARACTER_ID, 'safe')).toBe('Safe edit');
    state = resetModePrompt(state, RIYA_CHARACTER_ID, 'adult');
    expect(promptOverrideFor(state, RIYA_CHARACTER_ID, 'adult')).toBe('');
    expect(promptOverrideFor(state, RIYA_CHARACTER_ID, 'safe')).toBe('Safe edit');
  });

  test('saves a custom variant privately and reloads it', async () => {
    const storage = createMemoryCharacterStorage();
    let state = setMode(fresh(), RIYA_CHARACTER_ID, 'adult');
    state = saveCustomVariant(
      state,
      {
        characterId: RIYA_CHARACTER_ID,
        mode: 'adult',
        name: '  K drama fan ',
        prompt: 'Talk about dramas.',
      },
      42,
    );
    expect(variantsFor(state, RIYA_CHARACTER_ID, 'adult')).toHaveLength(1);
    expect(variantsFor(state, RIYA_CHARACTER_ID, 'adult')[0].name).toBe(
      'K drama fan',
    );
    await saveCharacterState(storage, state);
    const reloaded = await loadCharacterState(storage);
    expect(variantsFor(reloaded, RIYA_CHARACTER_ID, 'adult')).toHaveLength(1);
    expect(removeCustomVariant(reloaded, 'variant-k-drama-fan-adult').variants).toHaveLength(0);
  });

  test('refuses a nameless variant and keeps the safe default', () => {
    const state = fresh();
    expect(
      saveCustomVariant(state, {
        characterId: RIYA_CHARACTER_ID,
        mode: 'safe',
        name: '   ',
        prompt: 'x',
      }).variants,
    ).toHaveLength(0);
    expect(parseCharacterState('{broken').characterId).toBe('rem');
    expect(modeFor(parseCharacterState('{}'), 'riya')).toBe('safe');
  });
});
