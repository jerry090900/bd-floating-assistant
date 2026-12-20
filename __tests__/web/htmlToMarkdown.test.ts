import {
  decodeHtmlEntities,
  extractHtmlTitle,
  htmlToMarkdown,
  removePageChrome,
  stripHtml,
  truncateMarkdown,
} from '../../src/web/htmlToMarkdown';

describe('HTML entity decoding', () => {
  test('decodes named and numeric entities', () => {
    expect(decodeHtmlEntities('a &amp; b &lt;c&gt; &quot;d&quot; &#39;e&#39;')).toBe(
      `a & b <c> "d" 'e'`,
    );
    expect(decodeHtmlEntities('x&nbsp;y')).toBe('x y');
    expect(decodeHtmlEntities('caf&#233; &#x41;')).toBe('café A');
    expect(decodeHtmlEntities('unknown &notanentity; stays')).toBe(
      'unknown &notanentity; stays',
    );
  });
});

describe('htmlToMarkdown', () => {
  test('converts headings, paragraphs, lists and links', () => {
    const html = `
      <html><body>
        <h1>Title</h1>
        <p>Hello <strong>bold</strong> and <em>italic</em> <a href="https://example.com/x">link</a>.</p>
        <ul><li>One</li><li>Two</li></ul>
        <ol><li>First</li><li>Second</li></ol>
      </body></html>`;
    const markdown = htmlToMarkdown(html);
    expect(markdown).toContain('# Title');
    expect(markdown).toContain('**bold**');
    expect(markdown).toContain('*italic*');
    expect(markdown).toContain('[link](https://example.com/x)');
    expect(markdown).toContain('- One');
    expect(markdown).toContain('- Two');
    expect(markdown).toContain('1. First');
    expect(markdown).toContain('2. Second');
  });

  test('strips scripts, styles, nav, header, footer and event handlers', () => {
    const html = `
      <html><head><style>.a{color:red}</style></head><body>
        <nav>Menu</nav><header>Site header</header>
        <script>alert('x')</script>
        <p onclick="steal()">Keep this text</p>
        <svg><text>graphic</text></svg>
        <footer>Footer junk</footer>
      </body></html>`;
    const markdown = htmlToMarkdown(html);
    expect(markdown).toContain('Keep this text');
    expect(markdown).not.toContain('alert');
    expect(markdown).not.toContain('Menu');
    expect(markdown).not.toContain('Site header');
    expect(markdown).not.toContain('Footer junk');
    expect(markdown).not.toContain('graphic');
    expect(markdown).not.toContain('steal()');
    expect(removePageChrome('<script>1</script><p>2</p>')).not.toContain('script');
  });

  test('turns <br> into newlines and code into fenced blocks', () => {
    const markdown = htmlToMarkdown(
      '<p>line one<br>line two</p><pre><code>const a = 1;\nconst b = 2;</code></pre>',
    );
    expect(markdown).toContain('line one\nline two');
    expect(markdown).toContain('```');
    expect(markdown).toContain('const a = 1;');
  });

  test('converts a basic table', () => {
    const markdown = htmlToMarkdown(
      '<table><tr><th>Name</th><th>Age</th></tr><tr><td>Ada</td><td>36</td></tr></table>',
    );
    expect(markdown).toContain('| Name | Age |');
    expect(markdown).toContain('| --- | --- |');
    expect(markdown).toContain('| Ada | 36 |');
  });

  test('resolves relative links with a base URL and drops unsafe ones', () => {
    const markdown = htmlToMarkdown(
      `<p><a href="/docs">Docs</a> <a href="java${'script'}:alert(1)">Bad</a></p>`,
      { baseUrl: 'https://example.com/page' },
    );
    expect(markdown).toContain('[Docs](https://example.com/docs)');
    expect(markdown).toContain('Bad');
    expect(markdown).not.toContain(`java${'script'}:`);
  });

  test('enforces the character cap', () => {
    const html = `<p>${'word '.repeat(5000)}</p>`;
    const markdown = htmlToMarkdown(html, { maxChars: 500 });
    expect(markdown.length).toBeLessThan(700);
    expect(markdown).toContain('truncated at 500 characters');
    const cut = truncateMarkdown('aaa\nbbb\nccc', 8);
    expect(cut.truncated).toBe(true);
    expect(truncateMarkdown('short', 100)).toEqual({ text: 'short', truncated: false });
  });

  test('reads the page title and strips tags from snippets', () => {
    expect(extractHtmlTitle('<title>My  Page</title>')).toBe('My Page');
    expect(stripHtml('<b>Hello</b> &amp; bye')).toBe('Hello & bye');
  });
});
