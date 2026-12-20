/**
 * One small orchestrator: search DuckDuckGo, read the top 1-2 pages as
 * Markdown, and build a compact grounded prompt block with numbered [1], [2]
 * citations so the active LLM answers from real pages instead of guessing.
 */

import { searchDuckDuckGo, hostOf } from './ddgSearch';
import { fetchPageAsMarkdown } from './pageFetcher';
import { friendlyWebError, type FetchedPage, type WebResearchContext, type WebSearchResult, type WebSource } from './types';

export interface WebResearchOptions {
  /** Search results to keep. Default 5. */
  maxResults?: number;
  /** Top pages to read as Markdown. 0 disables page reading. Default 2. */
  fetchTopPages?: number;
  /** Character cap per fetched page. Default 4000. */
  maxCharsPerPage?: number;
  /** DuckDuckGo region code, e.g. `us-en`. */
  region?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  /** Optional progress text: `Searching web…`, `Reading 2 sources…`. */
  onStatus?: (status: string) => void;
}

const DEFAULT_MAX_RESULTS = 5;
const DEFAULT_FETCH_TOP_PAGES = 2;
const DEFAULT_MAX_CHARS_PER_PAGE = 4000;
const MAX_PROMPT_BLOCK_CHARS = 14000;

function sourceList(results: WebSearchResult[]): WebSource[] {
  return results.map((result, index) => ({
    index: index + 1,
    title: result.title || result.source || hostOf(result.url),
    url: result.url,
  }));
}

/** Build the grounded prompt block from results and fetched pages. */
export function buildGroundedPrompt(
  query: string,
  results: WebSearchResult[],
  pages: FetchedPage[],
): string {
  const lines: string[] = [];
  lines.push(`Web search results for: "${query}"`);
  lines.push('These results were fetched from the live web just now.');
  lines.push('');
  const pageByUrl = new Map<string, FetchedPage>();
  for (const page of pages) {
    pageByUrl.set(page.url, page);
  }
  results.forEach((result, index) => {
    const number = index + 1;
    lines.push(`[${number}] ${result.title} - ${result.source || hostOf(result.url)}`);
    lines.push(`URL: ${result.url}`);
    if (result.snippet) {
      lines.push(`Snippet: ${result.snippet}`);
    }
    const page = pageByUrl.get(result.url);
    if (page) {
      lines.push('Page text:');
      lines.push(page.markdown);
      if (page.truncated) {
        lines.push('[Page text was shortened.]');
      }
    }
    lines.push('');
  });
  lines.push('Rules for the answer:');
  lines.push('- Answer only from the sources above.');
  lines.push(`- Cite each claim with its number like [1] or [2].`);
  lines.push('- If the sources do not answer the question, say so in one short sentence.');
  lines.push('- Keep the answer short and clear.');
  const block = lines.join('\n');
  return block.length > MAX_PROMPT_BLOCK_CHARS
    ? `${block.slice(0, MAX_PROMPT_BLOCK_CHARS)}\n[Web results truncated.]`
    : block;
}

/**
 * Search, optionally read the top pages, and return the grounded context.
 * Never throws for a single bad page: it keeps the snippets it already has.
 */
export async function runWebResearch(
  query: string,
  options: WebResearchOptions = {},
): Promise<WebResearchContext> {
  const maxResults = Math.max(1, Math.min(options.maxResults ?? DEFAULT_MAX_RESULTS, 10));
  const fetchTopPages = Math.max(0, Math.min(options.fetchTopPages ?? DEFAULT_FETCH_TOP_PAGES, 3));
  const maxCharsPerPage = options.maxCharsPerPage ?? DEFAULT_MAX_CHARS_PER_PAGE;

  options.onStatus?.('Searching web…');
  let results: WebSearchResult[];
  try {
    results = await searchDuckDuckGo(query, {
      limit: maxResults,
      region: options.region,
      timeoutMs: options.timeoutMs,
      signal: options.signal,
      fetchImpl: options.fetchImpl,
    });
  } catch (error) {
    throw new Error(friendlyWebError(error, 'Web search failed.'));
  }

  if (results.length === 0) {
    throw new Error('Web search found no results. Try different words.');
  }

  const pages: FetchedPage[] = [];
  const targets = results.slice(0, fetchTopPages);
  if (targets.length > 0) {
    options.onStatus?.(
      `Reading ${targets.length} source${targets.length === 1 ? '' : 's'}…`,
    );
    for (const target of targets) {
      if (options.signal?.aborted) {
        break;
      }
      try {
        const page = await fetchPageAsMarkdown(target.url, {
          timeoutMs: options.timeoutMs,
          maxChars: maxCharsPerPage,
          signal: options.signal,
          fetchImpl: options.fetchImpl,
        });
        pages.push(page);
      } catch {
        // Skip this page: the search snippet is still useful.
      }
    }
  }

  const sources = sourceList(results);
  const promptBlock = buildGroundedPrompt(query, results, pages);
  return {
    query,
    results,
    pages,
    sources,
    promptBlock,
    status: pages.length > 0
      ? `Read ${pages.length} source${pages.length === 1 ? '' : 's'}`
      : `Found ${results.length} web results`,
  };
}

/**
 * Compact source chips placed under a cited reply: `Sources (2): [1](url) · [2](url)`.
 * The floating card turns each `[n](url)` into a short tappable domain chip, so a
 * reply never ends with a multi-line dump of raw URLs.
 */
export function formatSourcesFooter(sources: WebSource[]): string {
  if (sources.length === 0) {
    return '';
  }
  const chips = sources
    .map(source => `[${source.index}](${source.url})`)
    .join(' \u00b7 ');
  return `\n\nSources (${sources.length}): ${chips}`;
}
