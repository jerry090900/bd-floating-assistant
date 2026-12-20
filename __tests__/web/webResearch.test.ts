import { buildGroundedPrompt, formatSourcesFooter, runWebResearch } from '../../src/web/webResearch';
import type { WebSearchResult } from '../../src/web/types';

const SEARCH_HTML = `
<div class="result results_links results_links_deep web-result">
  <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa">First page</a>
  <a class="result__snippet">First snippet.</a>
</div>
<div class="result results_links results_links_deep web-result">
  <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fb">Second page</a>
  <a class="result__snippet">Second snippet.</a>
</div>`;

function respond(url: string): Response {
  if (url.includes('duckduckgo')) {
    return {
      ok: true,
      status: 200,
      url,
      headers: { get: () => 'text/html' },
      text: async () => SEARCH_HTML,
    } as unknown as Response;
  }
  return {
    ok: true,
    status: 200,
    url,
    headers: { get: () => 'text/html' },
    text: async () =>
      `<html><head><title>${url}</title></head><body><p>Page body for ${url}</p></body></html>`,
  } as unknown as Response;
}

describe('runWebResearch', () => {
  test('searches, reads the top pages and builds citations', async () => {
    const statuses: string[] = [];
    let pageFetches = 0;
    const fetchImpl = (async (url: string) => {
      if (!String(url).includes('duckduckgo')) {
        pageFetches += 1;
      }
      return respond(String(url));
    }) as unknown as typeof fetch;

    const context = await runWebResearch('what is markdown', {
      fetchImpl,
      maxResults: 2,
      fetchTopPages: 2,
      onStatus: status => statuses.push(status),
    });

    expect(context.results).toHaveLength(2);
    expect(context.pages).toHaveLength(2);
    expect(pageFetches).toBe(2);
    expect(statuses[0]).toBe('Searching web…');
    expect(statuses[1]).toBe('Reading 2 sources…');
    expect(context.promptBlock).toContain('[1] First page');
    expect(context.promptBlock).toContain('[2] Second page');
    expect(context.promptBlock).toContain('URL: https://example.com/a');
    expect(context.promptBlock).toContain('Page body for https://example.com/a');
    expect(context.promptBlock).toContain('Cite each claim');
    expect(context.sources).toEqual([
      { index: 1, title: 'First page', url: 'https://example.com/a' },
      { index: 2, title: 'Second page', url: 'https://example.org/b' },
    ]);
  });

  test('still answers from snippets when every page fails', async () => {
    const fetchImpl = (async (url: string) => {
      if (String(url).includes('duckduckgo')) {
        return respond(String(url));
      }
      return {
        ok: false,
        status: 500,
        url,
        headers: { get: () => 'text/html' },
        text: async () => '',
      } as unknown as Response;
    }) as unknown as typeof fetch;
    const context = await runWebResearch('q', { fetchImpl, fetchTopPages: 2 });
    expect(context.pages).toHaveLength(0);
    expect(context.status).toBe('Found 2 web results');
    expect(context.promptBlock).toContain('First snippet.');
  });

  test('throws a short message when the search fails', async () => {
    const fetchImpl = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    await expect(runWebResearch('q', { fetchImpl })).rejects.toThrow(/DuckDuckGo|offline/);
  });
});

describe('grounded prompt and sources footer', () => {
  test('records sources even without page text', () => {
    const results: WebSearchResult[] = [
      { title: 'A', url: 'https://a.example/x', snippet: 'sa', source: 'a.example' },
    ];
    const block = buildGroundedPrompt('q', results, []);
    expect(block).toContain('[1] A - a.example');
    expect(block).toContain('Snippet: sa');
    expect(block).not.toContain('Page text:');
  });

  test('footer is one compact chip line, not a URL dump', () => {
    const footer = formatSourcesFooter([
      { index: 1, title: 'A', url: 'https://a.example/x' },
      { index: 2, title: 'B', url: 'https://b.example/y' },
    ]);
    expect(footer).toBe(
      '\n\nSources (2): [1](https://a.example/x) \u00b7 [2](https://b.example/y)',
    );
    expect(formatSourcesFooter([])).toBe('');
  });
});
