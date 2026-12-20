import {
  assertSafeUrl,
  fetchPageAsMarkdown,
} from '../../src/web/pageFetcher';
import { WebSearchError } from '../../src/web/types';

describe('URL safety', () => {
  test('blocks file, javascript, data and content URLs', () => {
    for (const url of [
      'file:///etc/passwd',
      `java${'script'}:alert(1)`,
      'data:text/html,<h1>x</h1>',
      'content://com.android.providers/x',
      'ftp://example.com/a',
    ]) {
      expect(() => assertSafeUrl(url)).toThrow(WebSearchError);
      expect(() => assertSafeUrl(url)).toThrow(/http/);
    }
  });

  test('blocks localhost and private LAN addresses', () => {
    for (const url of [
      'http://127.0.0.1:8080/admin',
      'http://localhost/',
      'http://192.168.1.4/',
      'http://10.0.0.2/',
      'http://172.16.5.5/',
      'http://169.254.1.1/',
      'http://device.local/',
    ]) {
      expect(() => assertSafeUrl(url)).toThrow(WebSearchError);
    }
    expect(assertSafeUrl('https://example.com/a')).toBe('https://example.com/a');
  });
});

function htmlResponse(body: string, type = 'text/html; charset=utf-8'): Response {
  return {
    ok: true,
    status: 200,
    url: 'https://example.com/article',
    headers: { get: (name: string) => (name === 'content-type' ? type : null) },
    text: async () => body,
  } as unknown as Response;
}

describe('fetchPageAsMarkdown', () => {
  test('fetches a page and returns Markdown with the title', async () => {
    const fetchImpl = (async () =>
      htmlResponse(
        '<html><head><title>Example</title></head><body><h1>Hi</h1><p>Body text</p></body></html>',
      )) as unknown as typeof fetch;
    const page = await fetchPageAsMarkdown('https://example.com/article', {
      fetchImpl,
      maxChars: 1000,
    });
    expect(page.title).toBe('Example');
    expect(page.markdown).toContain('# Hi');
    expect(page.markdown).toContain('Body text');
    expect(page.truncated).toBe(false);
    expect(typeof page.fetchedAt).toBe('number');
  });

  test('rejects non HTML content types', async () => {
    const fetchImpl = (async () =>
      htmlResponse('%PDF-1.7', 'application/pdf')) as unknown as typeof fetch;
    await expect(
      fetchPageAsMarkdown('https://example.com/file.pdf', { fetchImpl }),
    ).rejects.toMatchObject({ code: 'unsupported_type' });
  });

  test('rejects an unsafe URL before any request', async () => {
    let called = false;
    const fetchImpl = (async () => {
      called = true;
      return htmlResponse('<p>x</p>');
    }) as unknown as typeof fetch;
    await expect(
      fetchPageAsMarkdown('file:///etc/passwd', { fetchImpl }),
    ).rejects.toBeInstanceOf(WebSearchError);
    expect(called).toBe(false);
  });

  test('aborts a slow request with AbortController and reports a timeout', async () => {
    const fetchImpl = ((_url: string, init: { signal?: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          const error = new Error('Aborted');
          error.name = 'AbortError';
          reject(error);
        });
      })) as unknown as typeof fetch;

    await expect(
      fetchPageAsMarkdown('https://example.com/slow', {
        fetchImpl,
        timeoutMs: 20,
      }),
    ).rejects.toMatchObject({ code: 'timeout' });
  });

  test('stops when the caller aborts', async () => {
    const controller = new AbortController();
    const fetchImpl = ((_url: string, init: { signal?: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          const error = new Error('Aborted');
          error.name = 'AbortError';
          reject(error);
        });
      })) as unknown as typeof fetch;
    const promise = fetchPageAsMarkdown('https://example.com/x', {
      fetchImpl,
      signal: controller.signal,
    });
    controller.abort();
    await expect(promise).rejects.toMatchObject({ code: 'aborted' });
  });

  test('reports an HTTP failure', async () => {
    const fetchImpl = (async () =>
      ({
        ok: false,
        status: 404,
        url: 'https://example.com/missing',
        headers: { get: () => 'text/html' },
        text: async () => 'not found',
      } as unknown as Response)) as unknown as typeof fetch;
    await expect(
      fetchPageAsMarkdown('https://example.com/missing', { fetchImpl }),
    ).rejects.toMatchObject({ code: 'http', status: 404 });
  });
});
