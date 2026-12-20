/**
 * Standalone web research types.
 *
 * This folder has no imports from `src/floating/`. Copy it into BD-ai as-is.
 */

export interface WebSearchResult {
  /** Short result title, plain text. */
  title: string;
  /** Real destination URL (already decoded from the DuckDuckGo redirect). */
  url: string;
  /** 1-2 sentence snippet, plain text. */
  snippet: string;
  /** Human readable source name, e.g. `en.wikipedia.org`. */
  source: string;
}

export interface FetchedPage {
  url: string;
  title: string;
  /** Clean Markdown article text, capped by the caller. */
  markdown: string;
  /** True when the page text was cut at the character cap. */
  truncated: boolean;
  /** Epoch milliseconds. */
  fetchedAt: number;
}

export interface WebSource {
  /** 1-based citation number used as `[1]`, `[2]` in the prompt. */
  index: number;
  title: string;
  url: string;
}

export interface WebResearchContext {
  query: string;
  results: WebSearchResult[];
  pages: FetchedPage[];
  sources: WebSource[];
  /** Compact grounded prompt block with `[1]`, `[2]` citations. */
  promptBlock: string;
  /** Short status text for the UI, e.g. `Reading 2 sources…`. */
  status: string;
}

export type WebErrorCode =
  | 'invalid_query'
  | 'invalid_url'
  | 'blocked_url'
  | 'unsupported_type'
  | 'rate_limited'
  | 'challenge'
  | 'timeout'
  | 'network'
  | 'http'
  | 'empty'
  | 'aborted';

/** Typed error for the search and fetch helpers. Never retried in a loop. */
export class WebSearchError extends Error {
  readonly code: WebErrorCode;
  readonly status?: number;
  readonly url?: string;

  constructor(code: WebErrorCode, message: string, extra?: { status?: number; url?: string }) {
    super(message);
    this.name = 'WebSearchError';
    this.code = code;
    if (extra?.status !== undefined) {
      this.status = extra.status;
    }
    if (extra?.url) {
      this.url = extra.url;
    }
  }
}

export function isWebSearchError(error: unknown): error is WebSearchError {
  return error instanceof WebSearchError;
}

/** One short, user-safe error line. No stack, no HTML. */
export function friendlyWebError(error: unknown, fallback = 'Web search failed.'): string {
  if (isWebSearchError(error)) {
    return error.message;
  }
  if (error instanceof Error && error.message) {
    return error.message.slice(0, 200);
  }
  return fallback;
}
