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

  test('handles headings without a space and bold across lines', () => {
    const display = markdownToDisplayText('###Top **one\ntwo** and __three__');
    expect(display).toBe('Top one\ntwo and three');
    expect(display).not.toContain('*');
    expect(display).not.toContain('__');
  });

  test('never leaves an asterisk in a streamed reply', () => {
    expect(markdownToDisplayText('**a *b* c**')).not.toContain('*');
  });

  test('flags leftover raw Markdown', () => {
    expect(hasRawMarkdown('**bold**')).toBe(true);
    expect(hasRawMarkdown('nice text')).toBe(false);
    expect(markdownToDisplayText('')).toBe('');
  });
});
