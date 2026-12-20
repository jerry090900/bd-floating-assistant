/**
 * Thin adapter between the floating host and the standalone `src/web/` module.
 * All web search logic lives in `src/web/`; this file only adds the app hooks.
 */

import {
  formatSourcesFooter,
  runWebResearch,
  type WebResearchContext,
  type WebSource,
} from '../web';

export interface FloatingWebResearchResult {
  context: WebResearchContext;
  /** Markdown/plain footer with tappable source links for the card. */
  footer: string;
  sources: WebSource[];
}

export interface FloatingWebResearchOptions {
  maxPages?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  onStatus?: (status: string) => void;
}

/** Run one web research turn. Throws a short, user-safe error message. */
export async function runFloatingWebResearch(
  query: string,
  options: FloatingWebResearchOptions = {},
): Promise<FloatingWebResearchResult> {
  const context = await runWebResearch(query, {
    maxResults: 5,
    fetchTopPages: options.maxPages ?? 2,
    maxCharsPerPage: 4000,
    fetchImpl: options.fetchImpl,
    signal: options.signal,
    onStatus: options.onStatus,
  });
  return {
    context,
    footer: formatSourcesFooter(context.sources),
    sources: context.sources,
  };
}

/** System prompt addition for a grounded answer. */
export function groundedSystemSuffix(context: WebResearchContext): string {
  return `\n\n${context.promptBlock}`;
}
