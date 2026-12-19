import {
  firstLine,
  notificationTitle,
  stripMarkdown,
  UpdateThrottle,
} from '../../src/floating/notifyText';

describe('notification text polish', () => {
  test('strips Markdown formatting from notification previews', () => {
    const markdown = [
      '### Summary',
      '',
      '**Bold** and *italic* and `code span` with [a link](https://example.com).',
      '',
      '- first item',
      '- second item',
      '',
      '> quoted line',
    ].join('\n');
    const plain = stripMarkdown(markdown);
    expect(plain).toContain('Summary');
    expect(plain).toContain('Bold and italic and code span with a link.');
    expect(plain).toContain('• first item');
    expect(plain).toContain('• second item');
    expect(plain).toContain('quoted line');
    expect(plain).not.toContain('**');
    expect(plain).not.toContain('###');
    expect(plain).not.toContain('`');
    expect(plain).not.toContain('](');
    expect(plain).not.toContain('>');
  });

  test('keeps code spans and table rows readable', () => {
    const plain = stripMarkdown('```\n**not bold**\n```\n| A | B |\n|---|---|\n| 1 | 2 |');
    expect(plain).toContain('**not bold**');
    expect(plain).toContain('1 · 2');
    expect(plain).not.toContain('|---|---|');
  });

  test('builds a clean first line and title', () => {
    expect(firstLine('**Hello** world\nsecond line')).toBe('Hello world');
    expect(notificationTitle('### My **title**', 'BD Assistant')).toBe(
      'My title',
    );
    expect(notificationTitle('', 'BD Assistant')).toBe('BD Assistant');
    expect(firstLine('x'.repeat(300)).length).toBeLessThanOrEqual(140);
  });

  test('update throttle skips unchanged content and waits the interval', () => {
    const throttle = new UpdateThrottle(1000, 0, 400);
    expect(throttle.waitFor('a', 1000)).toBe(0);
    throttle.posted('a', 1000);
    expect(throttle.waitFor('a', 1100)).toBeNull();
    expect(throttle.waitFor('b', 1100)).toBe(300);
    expect(throttle.waitFor('b', 1500)).toBe(0);
    throttle.cleared();
    expect(throttle.waitFor('b', 1500)).toBe(0);
  });
});
