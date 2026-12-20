import {
  filterModels,
  isFreeModel,
  mergePickerModels,
} from '../../src/floating/modelFilter';
import type { DiscoveredModelInfo } from '../../src/floating/providerEndpoint';

const MODELS: DiscoveredModelInfo[] = [
  { id: 'gpt-4o', label: 'GPT-4o' },
  { id: 'gemini-2.0-flash:free', free: true },
  { id: 'llama-3.1-8b', label: 'Free llama' },
  { id: 'claude-3-5-sonnet', vision: true },
];

describe('model filter tabs', () => {
  test('all shows every model', () => {
    expect(filterModels(MODELS, { filter: 'all' })).toHaveLength(4);
  });

  test('free tab keeps only free models', () => {
    const free = filterModels(MODELS, { filter: 'free' });
    expect(free.map(model => model.id)).toEqual([
      'gemini-2.0-flash:free',
      'llama-3.1-8b',
    ]);
    expect(isFreeModel({ id: 'x:free' })).toBe(true);
    expect(isFreeModel({ id: 'x', label: 'free tier' })).toBe(true);
    expect(isFreeModel({ id: 'x' })).toBe(false);
  });

  test('favorites tab keeps only saved models', () => {
    const favorites = filterModels(MODELS, {
      filter: 'favorites',
      favorites: ['gpt-4o', 'claude-3-5-sonnet'],
    });
    expect(favorites.map(model => model.id)).toEqual(['gpt-4o', 'claude-3-5-sonnet']);
  });

  test('recent tab filters by recent list', () => {
    const recent = filterModels(MODELS, {
      filter: 'recent',
      recent: ['llama-3.1-8b'],
    });
    expect(recent.map(model => model.id)).toEqual(['llama-3.1-8b']);
  });

  test('search text and the active tab combine', () => {
    const results = filterModels(MODELS, {
      filter: 'all',
      query: 'claude',
    });
    expect(results.map(model => model.id)).toEqual(['claude-3-5-sonnet']);
    const none = filterModels(MODELS, { filter: 'free', query: 'claude' });
    expect(none).toHaveLength(0);
  });
});

describe('mergePickerModels', () => {
  test('keeps cached models first and adds hints without duplicates', () => {
    const merged = mergePickerModels(
      [{ id: 'cached-a' }, { id: 'cached-b' }],
      [{ id: 'cached-b' }, { id: 'hint-c' }],
    );
    expect(merged.map(model => model.id)).toEqual(['cached-a', 'cached-b', 'hint-c']);
  });
});
