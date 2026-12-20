/**
 * Keyless DuckDuckGo search.
 *
 * Primary: `https://html.duckduckgo.com/html/` (plain no-JS form POST).
 * Fallback: `https://lite.duckduckgo.com/lite/`.
 *
 * No `vqd` handshake, no `api.duckduckgo.com` Instant Answer API. The HTML
 * endpoints return real web results, which is what the assistant needs.
 */

import { decodeHtmlEntities, stripHtml } from './htmlToMarkdown';
import { WebSearchError, type WebSearchResult } from './types';

export const DDG_HTML_ENDPOINT = 'https://html.duckduckgo.com/html/';
export const DDG_LITE_ENDPOINT = 'https://lite.duckduckgo.com/lite/';
export const DEFAULT_RESULT_LIMIT = 5;

const DEFAULT_TIMEOUT_MS = 10000;
const MAX_HTML_BYTES = 900_000;

const BROWSER_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Linux; Android 17; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
  Accept: 'text/html,application/xhtml+xml',
  'Accept-Language': 'en-US,en;q=0.9',
  'Content-Type': 'application/x-www-form-urlencoded',
};

export interface SearchOptions {
  limit?: number;
  /** DuckDuckGo `kl` region code, e.g. `us-en`, `de-de`. */
  region?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  /** Force one endpoint. Default: try HTML, then Lite on failure. */
  endpoint?: 'html' | 'lite';
}

function timeoutSignal(
  timeoutMs: number,
  external?: AbortSignal,
): { signal: AbortSignal | undefined; cancel: () => void } {
  if (typeof AbortController === 'undefined') {
    return { signal: external, cancel: () => undefined };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => {
    try {
      controller.abort();
    } catch {
      // Ignore abort failures.
    }
  }, timeoutMs);
  const onExternalAbort = (): void => {
    try {
      controller.abort();
    } catch {
      // Ignore abort failures.
    }
  };
  external?.addEventListener?.('abort', onExternalAbort);
  return {
    signal: controller.signal,
    cancel: () => {
      clearTimeout(timer);
      external?.removeEventListener?.('abort', onExternalAbort);
    },
  };
}

function isAbortLike(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const name = String((error as { name?: unknown }).name ?? '');
  const message = String((error as { message?: unknown }).message ?? '');
  return name === 'AbortError' || /abort/i.test(message);
}

/** Decode `//duckduckgo.com/l/?uddg=<encoded target>&rut=...` safely. */
export function decodeDdgRedirect(href: string): string {
  const raw = decodeHtmlEntities(String(href ?? '')).trim();
  if (!raw) {
    return '';
  }
  const withScheme = raw.startsWith('//') ? `https:${raw}` : raw;
  const direct = /^(https?):\/\//i.exec(withScheme);
  const looksLikeDdg = /duckduckgo\.com\/(?:l\/|y\.js)/i.test(withScheme);
  if (!looksLikeDdg) {
    return direct && isPublicHttpUrl(withScheme) ? withScheme : '';
  }
  const match = /[?&]uddg=([^&#]+)/i.exec(withScheme);
  if (!match) {
    return '';
  }
  let decoded = match[1];
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // Keep the raw value and let the URL check below reject it.
  }
  if (!/^https?:\/\//i.test(decoded)) {
    // Some links double-encode: //example.com/path
    if (decoded.startsWith('//')) {
      decoded = `https:${decoded}`;
    } else {
      return '';
    }
  }
  return isPublicHttpUrl(decoded) ? decoded : '';
}

function hostnameFromAuthority(authority: string): string {
  const withoutUser = authority.includes('@')
    ? authority.split('@').pop() ?? ''
    : authority;
  if (withoutUser.startsWith('[')) {
    // IPv6 literal: keep it bracketed so the checks below reject it.
    return withoutUser.toLowerCase();
  }
  return withoutUser.split(':')[0].trim().toLowerCase();
}

/** Only http(s) URLs with a dot in the host are returned to the caller. */
export function isPublicHttpUrl(value: string): boolean {
  const match = /^(https?):\/\/([^/?#\s]+)/i.exec(String(value ?? '').trim());
  if (!match) {
    return false;
  }
  const host = hostnameFromAuthority(match[2]);
  if (!host || host === 'localhost' || host.endsWith('.localhost')) {
    return false;
  }
  if (host.startsWith('[')) {
    return false;
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    return isPublicIpv4(host);
  }
  return host.includes('.');
}

function isPublicIpv4(host: string): boolean {
  const parts = host.split('.').map(part => Number(part));
  if (parts.length !== 4 || parts.some(part => !Number.isFinite(part) || part < 0 || part > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 10 || a === 127 || a === 0) {
    return false;
  }
  if (a === 192 && b === 168) {
    return false;
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return false;
  }
  if (a === 169 && b === 254) {
    return false;
  }
  if (a === 100 && b >= 64 && b <= 127) {
    return false;
  }
  if (a >= 224) {
    return false;
  }
  return true;
}

export function hostOf(url: string): string {
  const match = /^https?:\/\/([^/?#\s]+)/i.exec(String(url ?? '').trim());
  if (!match) {
    return '';
  }
  return hostnameFromAuthority(match[1]).replace(/^www\./i, '');
}

/** True when DuckDuckGo answered with a bot check instead of results. */
export function isChallengePage(html: string): boolean {
  const text = String(html ?? '').toLowerCase();
  if (!text) {
    return false;
  }
  if (/g-recaptcha|h-captcha|challenge-form|anomaly-modal/.test(text)) {
    return true;
  }
  return /(unusual traffic|automated queries|are you a robot|bots use duckduckgo too|verify you are human)/.test(
    text,
  );
}

/** True for sponsored rows: DDG marks them with `result--ad` / `badge--ad`. */
function looksLikeAd(chunk: string): boolean {
  return /result--ad|badge--ad|sponsored|class="[^"]*\bad\b[^"]*"/i.test(chunk);
}

/** Parse the `html.duckduckgo.com` result page. */
export function parseDdgHtml(html: string): WebSearchResult[] {
  const source = String(html ?? '');
  if (!source) {
    return [];
  }
  const results: WebSearchResult[] = [];
  const seen = new Set<string>();
  const blocks = source.split(/<div[^>]*class="[^"]*result\b[^"]*"[^>]*>/i).slice(1);
  for (const block of blocks) {
    const chunk = block.split(/<div[^>]*class="[^"]*nav-link/i)[0];
    if (!chunk || looksLikeAd(chunk)) {
      continue;
    }
    const linkMatch = /<a\b([^>]*class="[^"]*result__a[^"]*"[^>]*)>([\s\S]*?)<\/a>/i.exec(chunk) ??
      /<a\b([^>]*)>([\s\S]*?)<\/a>/i.exec(chunk);
    if (!linkMatch) {
      continue;
    }
    const hrefMatch = /href\s*=\s*("([^"]*)"|'([^']*)')/i.exec(linkMatch[1]);
    const href = hrefMatch ? hrefMatch[2] ?? hrefMatch[3] ?? '' : '';
    const url = decodeDdgRedirect(href);
    const title = stripHtml(linkMatch[2]).replace(/\s+/g, ' ').trim();
    if (!url || !title || seen.has(url)) {
      continue;
    }
    const snippetMatch = /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|td|span)>/i.exec(chunk);
    const snippet = snippetMatch ? stripHtml(snippetMatch[1]).replace(/\s+/g, ' ').trim() : '';
    seen.add(url);
    results.push({ title, url, snippet, source: hostOf(url) });
  }
  return results;
}

/** Parse the `lite.duckduckgo.com` table layout. */
export function parseDdgLite(html: string): WebSearchResult[] {
  const source = String(html ?? '');
  if (!source) {
    return [];
  }
  const results: WebSearchResult[] = [];
  const seen = new Set<string>();
  const rows = source.split(/<tr\b[^>]*>/i).slice(1);
  let pendingTitle = '';
  let pendingUrl = '';
  for (const row of rows) {
    const rowText = row.toLowerCase();
    if (looksLikeAd(rowText)) {
      pendingTitle = '';
      pendingUrl = '';
      continue;
    }
    const linkMatch = /<a\b([^>]*)>([\s\S]*?)<\/a>/i.exec(row);
    if (linkMatch && /class=["'][^"']*result-link/i.test(linkMatch[1])) {
      const hrefMatch = /href\s*=\s*("([^"]*)"|'([^']*)')/i.exec(linkMatch[1]);
      pendingUrl = decodeDdgRedirect(hrefMatch ? hrefMatch[2] ?? hrefMatch[3] ?? '' : '');
      pendingTitle = stripHtml(linkMatch[2]).replace(/\s+/g, ' ').trim();
      continue;
    }
    const snippetMatch = /class=["'][^"']*result-snippet[^"']*["'][^>]*>([\s\S]*?)<\/td>/i.exec(row);
    if (snippetMatch && pendingUrl && pendingTitle) {
      const snippet = stripHtml(snippetMatch[1]).replace(/\s+/g, ' ').trim();
      if (!seen.has(pendingUrl)) {
        seen.add(pendingUrl);
        results.push({
          title: pendingTitle,
          url: pendingUrl,
          snippet,
          source: hostOf(pendingUrl),
        });
      }
      pendingTitle = '';
      pendingUrl = '';
    }
  }
  return results;
}

async function readLimitedText(response: Response): Promise<string> {
  const text = await response.text();
  return text.length > MAX_HTML_BYTES ? text.slice(0, MAX_HTML_BYTES) : text;
}

async function requestEndpoint(
  endpoint: string,
  query: string,
  region: string | undefined,
  options: SearchOptions,
): Promise<string> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const form = [`q=${encodeURIComponent(query)}`];
  if (region) {
    form.push(`kl=${encodeURIComponent(region)}`);
  }
  const { signal, cancel } = timeoutSignal(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, options.signal);
  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: BROWSER_HEADERS,
      body: form.join('&'),
      signal,
    });
    if (response.status === 202) {
      throw new WebSearchError(
        'rate_limited',
        'DuckDuckGo is rate limiting search right now. Wait a minute and try again.',
        { status: 202, url: endpoint },
      );
    }
    if (response.status === 429) {
      throw new WebSearchError('rate_limited', 'DuckDuckGo refused the search (429). Try again later.', {
        status: 429,
        url: endpoint,
      });
    }
    if (!response.ok) {
      throw new WebSearchError('http', `DuckDuckGo answered HTTP ${response.status}.`, {
        status: response.status,
        url: endpoint,
      });
    }
    return await readLimitedText(response);
  } catch (error) {
    if (error instanceof WebSearchError) {
      throw error;
    }
    if (options.signal?.aborted) {
      throw new WebSearchError('aborted', 'Stopped.');
    }
    if (isAbortLike(error)) {
      throw new WebSearchError(
        'timeout',
        `DuckDuckGo did not answer within ${Math.round((options.timeoutMs ?? DEFAULT_TIMEOUT_MS) / 1000)} seconds.`,
        { url: endpoint },
      );
    }
    throw new WebSearchError('network', 'Could not reach DuckDuckGo. Check the phone connection.', {
      url: endpoint,
    });
  } finally {
    cancel();
  }
}

/**
 * Run a keyless DuckDuckGo search. One attempt per endpoint, never a retry
 * loop, so a rate limit cannot burn the phone battery or the data plan.
 */
export async function searchDuckDuckGo(
  query: string,
  options: SearchOptions = {},
): Promise<WebSearchResult[]> {
  const clean = String(query ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) {
    throw new WebSearchError('invalid_query', 'Type a question before turning on web search.');
  }
  if (clean.length > 500) {
    throw new WebSearchError('invalid_query', 'The search query is too long (500 characters max).');
  }
  const limit = Math.max(1, Math.min(options.limit ?? DEFAULT_RESULT_LIMIT, 10));
  const order: Array<{ kind: 'html' | 'lite'; endpoint: string }> =
    options.endpoint === 'lite'
      ? [{ kind: 'lite', endpoint: DDG_LITE_ENDPOINT }]
      : options.endpoint === 'html'
        ? [{ kind: 'html', endpoint: DDG_HTML_ENDPOINT }]
        : [
            { kind: 'html', endpoint: DDG_HTML_ENDPOINT },
            { kind: 'lite', endpoint: DDG_LITE_ENDPOINT },
          ];

  let lastError: WebSearchError | null = null;
  for (const candidate of order) {
    try {
      const html = await requestEndpoint(candidate.endpoint, clean, options.region, options);
      if (isChallengePage(html)) {
        throw new WebSearchError(
          'challenge',
          'DuckDuckGo showed a bot check. Wait a minute, then try web search again.',
          { url: candidate.endpoint },
        );
      }
      const parsed = candidate.kind === 'html' ? parseDdgHtml(html) : parseDdgLite(html);
      if (parsed.length > 0) {
        return parsed.slice(0, limit);
      }
      lastError = new WebSearchError('empty', 'DuckDuckGo returned no usable results.', {
        url: candidate.endpoint,
      });
    } catch (error) {
      if (error instanceof WebSearchError && error.code === 'aborted') {
        throw error;
      }
      lastError = error instanceof WebSearchError ? error : new WebSearchError('network', 'Search failed.');
      // A rate limit or bot check will not get better on the second endpoint.
      if (lastError.code === 'rate_limited' || lastError.code === 'challenge') {
        throw lastError;
      }
    }
  }
  throw lastError ?? new WebSearchError('empty', 'DuckDuckGo returned no usable results.');
}
