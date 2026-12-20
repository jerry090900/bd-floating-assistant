/**
 * Standalone keyless web search + HTML-to-Markdown page reader.
 *
 * Drop-in for BD-ai: copy the whole `src/web/` folder. Pure TypeScript, no
 * dependencies, and zero imports from `src/floating/`.
 */

export * from './types';
export * from './ddgSearch';
export * from './htmlToMarkdown';
export * from './pageFetcher';
export * from './webResearch';
