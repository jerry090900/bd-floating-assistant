import {
  MODEL_ACTIVE_MARK,
  activeModelLabel,
  buildOverlayModelRows,
  formatModelHeader,
  modelMenuTitle,
  nextModelSelection,
} from '../../src/floating/modelMenu';

const MODELS = [
  {id: 'gemini', label: 'gemini-2.5-flash'},
  {id: 'groq', label: 'llama-3.3-70b'},
  {id: 'local', label: 'qwen2.5-3b.gguf'},
];

describe('overlay model dropdown', () => {
  test('shows the active model with a desktop arrow', () => {
    expect(formatModelHeader('gemini-2.5-flash')).toBe('gemini-2.5-flash ↓');
    expect(formatModelHeader('  ')).toBe('Model ↓');
    expect(formatModelHeader('m'.repeat(60)).endsWith(' ↓')).toBe(true);
  });

  test('marks one active row and keeps the order', () => {
    const rows = buildOverlayModelRows(MODELS, 'groq');
    expect(rows.map(row => row.label)).toEqual([
      'gemini-2.5-flash',
      'llama-3.3-70b',
      'qwen2.5-3b.gguf',
    ]);
    expect(rows.filter(row => row.active)).toHaveLength(1);
    expect(rows[1].mark).toBe(MODEL_ACTIVE_MARK);
    expect(rows[0].mark).toBe('');
    expect(activeModelLabel(rows)).toBe('llama-3.3-70b');
    expect(modelMenuTitle(rows)).toBe('3 models');
  });

  test('falls back to the label when no id is known', () => {
    const rows = buildOverlayModelRows(MODELS, '', 'qwen2.5-3b.gguf');
    expect(activeModelLabel(rows)).toBe('qwen2.5-3b.gguf');
  });

  test('drops empty and duplicate entries', () => {
    const rows = buildOverlayModelRows(
      [
        {id: '', label: 'ghost'},
        {id: 'gemini', label: 'gemini-2.5-flash'},
        {id: 'gemini', label: 'gemini again'},
        {id: 'local', label: ''},
      ],
      'gemini',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].label).toBe('gemini-2.5-flash');
    expect(buildOverlayModelRows([], '')).toEqual([]);
    expect(modelMenuTitle([])).toBe('No models saved yet');
  });

  test('a tap returns the model to switch to', () => {
    const rows = buildOverlayModelRows(MODELS, 'gemini');
    expect(nextModelSelection(rows, 'local')).toEqual({
      id: 'local',
      label: 'qwen2.5-3b.gguf',
    });
    expect(nextModelSelection(rows, 'missing')).toBeNull();
    expect(nextModelSelection(rows, '  ')).toBeNull();
  });
});
