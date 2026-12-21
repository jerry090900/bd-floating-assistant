import {
  EMPTY_USER_MEMORY,
  USER_MEMORY_STORAGE_KEY,
  addPreference,
  createMemoryCharacterStorage,
  loadUserMemory,
  normalizeUserMemory,
  parseUserMemory,
  rememberName,
  removePreference,
  sanitizeProviderExport,
  saveUserMemory,
  userMemoryPromptLine,
} from '../../src/characters';

describe('local user memory', () => {
  test('remembers the name on this phone', async () => {
    const storage = createMemoryCharacterStorage();
    const memory = await loadUserMemory(storage);
    expect(memory).toEqual(EMPTY_USER_MEMORY);
    const saved = await saveUserMemory(
      storage,
      rememberName(memory, '  Alex  '),
      123,
    );
    expect(saved.name).toBe('Alex');
    expect(storage.dump()[USER_MEMORY_STORAGE_KEY]).toContain('Alex');
    expect((await loadUserMemory(storage)).name).toBe('Alex');
  });

  test('keeps a few preferences, without duplicates', () => {
    let memory = rememberName({ ...EMPTY_USER_MEMORY }, 'Alex');
    memory = addPreference(memory, 'short answers');
    memory = addPreference(memory, '  Short   answers ');
    memory = addPreference(memory, 'tea');
    expect(memory.preferences).toEqual(['short answers', 'tea']);
    memory = removePreference(memory, 'tea');
    expect(memory.preferences).toEqual(['short answers']);
  });

  test('clamps long names and ignores broken JSON', () => {
    expect(normalizeUserMemory({ name: 'x'.repeat(100) }).name).toHaveLength(
      40,
    );
    expect(parseUserMemory('{not json').name).toBe('');
    expect(parseUserMemory(null)).toEqual(EMPTY_USER_MEMORY);
  });

  test('prompt line is short and empty when nothing is known', () => {
    expect(userMemoryPromptLine(EMPTY_USER_MEMORY)).toBe('');
    const memory = addPreference(
      rememberName({ ...EMPTY_USER_MEMORY }, 'Alex'),
      'tea',
    );
    expect(userMemoryPromptLine(memory)).toBe(
      "The user's name is Alex. The user likes: tea.",
    );
    expect(memory.preferences).toHaveLength(1);
  });

  test('memory never leaves the phone in a provider export', () => {
    const exported = sanitizeProviderExport({
      baseUrl: 'https://example.com/v1',
      model: 'free',
      userMemory: { name: 'Alex' },
      characterMemory: { name: 'Alex' },
      memory: 'private',
    });
    expect(exported).toEqual({
      baseUrl: 'https://example.com/v1',
      model: 'free',
    });
  });
});
