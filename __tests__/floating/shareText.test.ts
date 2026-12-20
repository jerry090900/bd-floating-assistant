import {
  MAX_SHARED_TEXT,
  SHARE_CHIPS,
  buildSharedPrompt,
  parseSharedText,
  sharedPreview,
} from '../../src/floating/shareText';

describe('share text', () => {
  test('keeps four quick chips and no auto-send', () => {
    expect(SHARE_CHIPS).toEqual(['Summarize', 'Explain', 'Key points', 'Search web']);
  });

  test('trims, caps and ignores empty payloads', () => {
    expect(parseSharedText(null)).toBe('');
    expect(parseSharedText('  hello  ')).toBe('hello');
    expect(parseSharedText('x'.repeat(MAX_SHARED_TEXT + 50))).toHaveLength(
      MAX_SHARED_TEXT,
    );
    expect(parseSharedText('a\r\nb')).toBe('a\nb');
  });

  test('builds one prompt per chip', () => {
    expect(buildSharedPrompt('Text', 'Summarize')).toContain('Summarize this');
    expect(buildSharedPrompt('Text', 'Explain')).toContain('Explain this');
    expect(buildSharedPrompt('Text', 'Key points')).toContain('key points');
    expect(buildSharedPrompt('Text', 'Search web')).toContain('Search the web');
    expect(buildSharedPrompt('', 'Summarize')).toBe('');
  });

  test('makes a short preview', () => {
    expect(sharedPreview('a\n\nb   c', 40)).toBe('a b c');
    expect(sharedPreview('x'.repeat(80), 10)).toHaveLength(10);
  });
});
