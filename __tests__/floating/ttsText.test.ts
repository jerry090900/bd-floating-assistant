import { speechPreview, stripMarkdownForSpeech } from '../../src/floating/ttsText';

describe('stripMarkdownForSpeech', () => {
  test('removes bold, italic and inline code markers', () => {
    const spoken = stripMarkdownForSpeech(
      'This is **very** important, *really*, and `code`.',
    );
    expect(spoken).toBe('This is very important, really, and code.');
    expect(spoken).not.toMatch(/[*`]/);
  });

  test('turns links into their label and drops the URL', () => {
    const spoken = stripMarkdownForSpeech(
      'Read [the docs](https://example.com/docs) and ![a chart](https://x/y.png).',
    );
    expect(spoken).toContain('Read the docs');
    expect(spoken).not.toContain('https://');
    expect(spoken).not.toContain('](');
  });

  test('removes headings, bullets, numbered lists and quotes', () => {
    const spoken = stripMarkdownForSpeech(
      '# Title\n\n- one\n- two\n\n1. first\n2. second\n\n> quoted line',
    );
    expect(spoken).not.toContain('#');
    expect(spoken).not.toContain('- one');
    expect(spoken).not.toContain('1.');
    expect(spoken).not.toContain('>');
    expect(spoken).toContain('Title');
    expect(spoken).toContain('one');
    expect(spoken).toContain('quoted line');
  });

  test('keeps code text but drops fences', () => {
    const spoken = stripMarkdownForSpeech('```ts\nconst a = 1;\n```');
    expect(spoken).toContain('const a = 1;');
    expect(spoken).not.toContain('```');
  });

  test('reads tables as commas', () => {
    const spoken = stripMarkdownForSpeech('| A | B |\n| --- | --- |\n| 1 | 2 |');
    expect(spoken).not.toContain('|');
    expect(spoken).toContain('A');
  });

  test('handles empty and plain text', () => {
    expect(stripMarkdownForSpeech('')).toBe('');
    expect(stripMarkdownForSpeech('   ')).toBe('');
    expect(stripMarkdownForSpeech('Plain sentence.')).toBe('Plain sentence.');
    expect(speechPreview('**Bold** text', 40)).toBe('Bold text');
  });
});
