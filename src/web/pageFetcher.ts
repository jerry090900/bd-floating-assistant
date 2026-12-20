/**
 * Fetch one web page as Markdown.
 *
 * Safety first: only public `http://` / `https://` URLs are allowed. A timeout
 * aborts slowly-loading pages, a byte cap protects the 8 GB phone, and
 * non-text content types (PDF, video, images) are rejected without downloading.
 */

import { extractHtmlTitle, htmlToMarkdown, DEFAULT_MAX_CHARS } from './htmlToMarkdown';
import { isPublicHttpUrl, hostOf } from './ddgSearch';
import { WebSearchError, type FetchedPage } from './types';

export const DEFAULT_FETCH_TIMEOUT_MS = 12000;
export const DEFAULT_MAX_BYTES = 1_500_000;

const ALLOWED_TYPES = ['text/html', 'application/xhtml+xml', 'text/plain', 'text/markdown'];

const FETCH_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Linux; Android 17; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9',
  'Accept-Language': 'en-US,en;q=0.9',
};

export interface FetchPageOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxChars?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  /** Allow private LAN hosts. Off by default. */
  allowPrivateHosts?: boolean;
}

function isAbortLike(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const name = String((error as { name?: unknown }).name ?? '');
  const message = String((error as { message?: unknown }).message ?? '');
  return name === 'AbortError' || /abort/i.test(message);
}

/** Reject `file:`, `content:`, `javascript:`, `data:`, localhost and LAN IPs. */
export function assertSafeUrl(rawUrl: string, allowPrivateHosts = false): string {
  const value = String(rawUrl ?? '').trim();
  if (!value) {
    throw new WebSearchError('invalid_url', 'The page URL is empty.');
  }
  if (!/^https?:\/\//i.test(value)) {
    throw new WebSearchError(
      'blocked_url',
      'Only http:// and https:// links can be opened.',
    );
  }
  if (!isPublicHttpUrl(value)) {
    throw new WebSearchError(
      'blocked_url',
      'This link points to a private or local address. It is blocked for safety.',
    );
  }
  if (allowPrivateHosts) {
    return value;
  }
  const host = hostOf(value).toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new WebSearchError('blocked_url', 'Local addresses are blocked.');
  }
  return value;
}

function contentTypeOf(response: Response): string {
  const header = response.headers?.get?.('content-type') ?? '';
  return header.split(';')[0].trim().toLowerCase();
}

/** Read the body and cut it at the size cap so the phone stays light. */
async function readCappedBody(
  response: Response,
  maxBytes: number,
): Promise<{ text: string; capped: boolean }> {
  const text = await response.text();
  if (text.length > maxBytes) {
    return { text: text.slice(0, maxBytes), capped: true };
  }
  return { text, capped: false };
}

/** Reject a page that announces a huge body before it is downloaded. */
function declaredLength(response: Response): number {
  const header = response.headers?.get?.('content-length') ?? '';
  const value = Number(header);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** Fetch a page and return clean Markdown. */
export async function fetchPageAsMarkdown(
  rawUrl: string,
  options: FetchPageOptions = {},
): Promise<FetchedPage> {
  const url = assertSafeUrl(rawUrl, options.allowPrivateHosts ?? false);
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;

  const controller =
    typeof AbortController === 'undefined' ? null : new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      controller?.abort();
    } catch {
      // Ignore abort failures.
    }
  }, timeoutMs);
  const onExternalAbort = (): void => {
    try {
      controller?.abort();
    } catch {
      // Ignore abort failures.
    }
  };
  options.signal?.addEventListener?.('abort', onExternalAbort);

  try {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        headers: FETCH_HEADERS,
        signal: controller?.signal ?? options.signal,
      });
    } catch (error) {
      if (options.signal?.aborted) {
        throw new WebSearchError('aborted', 'Stopped.');
      }
      if (timedOut || isAbortLike(error)) {
        throw new WebSearchError(
          'timeout',
          `The page did not load within ${Math.round(timeoutMs / 1000)} seconds.`,
          { url },
        );
      }
      throw new WebSearchError('network', `Could not load ${hostOf(url) || url}.`, { url });
    }

    if (!response.ok) {
      throw new WebSearchError('http', `The page answered HTTP ${response.status}.`, {
        status: response.status,
        url,
      });
    }

    const finalUrl = response.url || url;
    assertSafeUrl(finalUrl, options.allowPrivateHosts ?? false);

    const type = contentTypeOf(response);
    if (type && !ALLOWED_TYPES.includes(type)) {
      throw new WebSearchError(
        'unsupported_type',
        `The link is ${type}, not a web page. Only HTML pages are read.`,
        { url: finalUrl },
      );
    }

    if (declaredLength(response) > maxBytes) {
      throw new WebSearchError(
        'unsupported_type',
        'The page is too large to read on a phone.',
        { url: finalUrl },
      );
    }

    const { text, capped } = await readCappedBody(response, maxBytes);
    if (!text.trim()) {
      throw new WebSearchError('empty', 'The page had no readable text.', { url: finalUrl });
    }

    const markdown = type === 'text/plain'
      ? text.slice(0, maxChars)
      : htmlToMarkdown(text, { maxChars, baseUrl: finalUrl });

    if (!markdown.trim()) {
      throw new WebSearchError('empty', 'The page had no readable article text.', { url: finalUrl });
    }

    const truncated = capped || markdown.length >= maxChars;
    return {
      url: finalUrl,
      title: extractHtmlTitle(text) || hostOf(finalUrl) || finalUrl,
      markdown,
      truncated,
      fetchedAt: Date.now(),
    };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener?.('abort', onExternalAbort);
  }
}
