import {
  hasRawMarkdown,
  markdownToDisplayText,
} from '../../src/floating/replyFormat';

describe('reply display formatting', () => {
  test('removes bold, heading and inline code markers', () => {
    const display = markdownToDisplayText(
      '### Steps\n\nUse **two** files and run `npm test`.',
    );
    expect(display).toBe('Steps\n\nUse two files and run npm test.');
    expect(display).not.toContain('**');
    expect(display).not.toContain('`');
  });

  test('keeps link labels and bullet lines readable', () => {
    const display = markdownToDisplayText(
      '- See [docs](https://example.com/doc)\n- **Done**',
    );
    expect(display).toContain('\u2022 See docs');
    expect(display).toContain('\u2022 Done');
    expect(display).not.toContain('https://');
  });

  test('flags leftover raw Markdown', () => {
    expect(hasRawMarkdown('**bold**')).toBe(true);
    expect(hasRawMarkdown('nice text')).toBe(false);
    expect(markdownToDisplayText('')).toBe('');
  });
});
