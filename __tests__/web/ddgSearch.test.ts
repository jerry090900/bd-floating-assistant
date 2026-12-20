import {
  decodeDdgRedirect,
  isChallengePage,
  parseDdgHtml,
  parseDdgLite,
  searchDuckDuckGo,
} from '../../src/web/ddgSearch';
import { WebSearchError } from '../../src/web/types';

const HTML_PAGE = `
<html><body>
<div class="result results_links results_links_deep web-result">
  <div class="links_main links_deep result__body">
    <h2 class="result__title">
      <a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fen.wikipedia.org%2Fwiki%2FMarkdown&amp;rut=abc">Markdown - Wikipedia</a>
    </h2>
    <a class="result__snippet" href="#">Markdown is a lightweight markup language.</a>
  </div>
</div>
<div class="result results_links_deep result--ad">
  <div class="links_main result__body">
    <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fads.example.com%2Fbuy">Buy things now</a>
    <a class="result__snippet">Sponsored</a>
  </div>
</div>
<div class="result results_links results_links_deep web-result">
  <div class="links_main links_deep result__body">
    <h2 class="result__title">
      <a rel="nofollow" class="result__a" href="https://example.org/article">Example article</a>
    </h2>
    <a class="result__snippet" href="#">A short <b>summary</b> of the page.</a>
  </div>
</div>
<div class="result results_links results_links_deep web-result">
  <div class="links_main links_deep result__body">
    <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fen.wikipedia.org%2Fwiki%2FMarkdown">Duplicate Markdown</a>
  </div>
</div>
</body></html>`;

describe('DuckDuckGo HTML parsing', () => {
  test('decodes uddg redirects into the real destination URL', () => {
    expect(
      decodeDdgRedirect(
        '//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1&rut=x',
      ),
    ).toBe('https://example.com/a?b=1');
    expect(decodeDdgRedirect('//example.com/plain')).toBe('https://example.com/plain');
    expect(decodeDdgRedirect(`java${'script'}:alert(1)`)).toBe('');
    expect(decodeDdgRedirect('//duckduckgo.com/l/?uddg=file%3A%2F%2F%2Fetc%2Fpasswd')).toBe('');
  });

  test('parses results, drops ads and duplicate URLs', () => {
    const results = parseDdgHtml(HTML_PAGE);
    expect(results).toHaveLength(2);
    expect(results[0]).toEqual({
      title: 'Markdown - Wikipedia',
      url: 'https://en.wikipedia.org/wiki/Markdown',
      snippet: 'Markdown is a lightweight markup language.',
      source: 'en.wikipedia.org',
    });
    expect(results[1].url).toBe('https://example.org/article');
    expect(results[1].snippet).toBe('A short summary of the page.');
    expect(results.map(result => result.url)).not.toContain(
      'https://ads.example.com/buy',
    );
  });

  test('parses the Lite table layout', () => {
    const lite = `
      <table>
        <tr><td><a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fnodejs.org%2Fen" class='result-link'>Node.js</a></td></tr>
        <tr><td class='result-snippet'>Node.js is a JavaScript runtime.</td></tr>
        <tr><td><a rel="nofollow" href="https://ad.example/sponsor" class='result-link'>Sponsored</a></td></tr>
      </table>`;
    const results = parseDdgLite(lite);
    expect(results).toHaveLength(1);
    expect(results[0].url).toBe('https://nodejs.org/en');
    expect(results[0].snippet).toBe('Node.js is a JavaScript runtime.');
  });

  test('detects a bot challenge page', () => {
    expect(isChallengePage('<div class="anomaly-modal">Are you a robot?</div>')).toBe(true);
    expect(isChallengePage('<html><body>normal results</body></html>')).toBe(false);
  });
});

function responseWith(status: number, body: string): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    url: 'https://html.duckduckgo.com/html/',
    headers: { get: () => 'text/html' },
    text: async () => body,
  } as unknown as Response;
}

describe('searchDuckDuckGo behaviour', () => {
  test('tries the HTML endpoint first and returns limited results', async () => {
    const calls: string[] = [];
    const fetchImpl = (async (url: string) => {
      calls.push(String(url));
      return responseWith(200, HTML_PAGE);
    }) as unknown as typeof fetch;
    const results = await searchDuckDuckGo('markdown guide', {
      limit: 1,
      fetchImpl,
    });
    expect(calls).toEqual(['https://html.duckduckgo.com/html/']);
    expect(results).toHaveLength(1);
  });

  test('falls back to the Lite endpoint when HTML gives no results', async () => {
    const calls: string[] = [];
    const fetchImpl = (async (url: string) => {
      calls.push(String(url));
      if (String(url).includes('/html/')) {
        return responseWith(200, '<html><body>nothing here</body></html>');
      }
      return responseWith(
        200,
        `<tr><td><a href="https://example.net/page" class='result-link'>Page</a></td></tr>` +
          `<tr><td class='result-snippet'>Snippet text.</td></tr>`,
      );
    }) as unknown as typeof fetch;
    const results = await searchDuckDuckGo('anything', { fetchImpl });
    expect(calls).toHaveLength(2);
    expect(results[0].url).toBe('https://example.net/page');
  });

  test('reports a 202 rate limit once, without a retry loop', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return responseWith(202, '');
    }) as unknown as typeof fetch;
    await expect(searchDuckDuckGo('q', { fetchImpl })).rejects.toBeInstanceOf(
      WebSearchError,
    );
    await expect(searchDuckDuckGo('q', { fetchImpl })).rejects.toMatchObject({
      code: 'rate_limited',
    });
    expect(calls).toBe(2);
  });

  test('reports a challenge page cleanly', async () => {
    const fetchImpl = (async () =>
      responseWith(200, '<div class="anomaly-modal">unusual traffic</div>')) as unknown as typeof fetch;
    await expect(searchDuckDuckGo('q', { fetchImpl })).rejects.toMatchObject({
      code: 'challenge',
    });
  });

  test('rejects an empty query before any request', async () => {
    let called = false;
    const fetchImpl = (async () => {
      called = true;
      return responseWith(200, '');
    }) as unknown as typeof fetch;
    await expect(searchDuckDuckGo('   ', { fetchImpl })).rejects.toMatchObject({
      code: 'invalid_query',
    });
    expect(called).toBe(false);
  });
});
