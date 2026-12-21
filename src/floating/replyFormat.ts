/**
 * Markdown to readable card text.
 *
 * The model answers in Markdown. The floating card shows plain text, so raw
 * `**`, `###` and backticks must not reach the bubble. The Kotlin
 * `FloatingReplyFormat` uses the same rules.
 */

const FENCE = /```[a-zA-Z0-9_-]*\s*\n?([\s\S]*?)```/g;
const INLINE_CODE = /`([^`\n]+)`/g;
const IMAGE = /!\[([^\]]*)\]\([^)]*\)/g;
const LINK = /\[([^\]]+)\]\(([^)]*)\)/g;
const HEADING = /^[ \t]{0,3}#{1,6}[ \t]*/gm;
const TRAILING_HASHES = /[ \t]+#{1,6}[ \t]*$/gm;
const BOLD = /\*\*([\s\S]+?)\*\*/g;
const BOLD_UNDERSCORE = /__([^_]+)__/g;
const ITALIC_STAR = /(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g;
const ITALIC_UNDERSCORE = /(^|[\s(])_([^_\n]+)_(?=[\s).,;:!?]|$)/g;
const STRIKE = /~~([^~]+)~~/g;
const BULLET = /^[ \t]*[-*+][ \t]+/gm;
const QUOTE = /^[ \t]{0,3}>[ \t]?/gm;
const LEFTOVER = /[*_`#~]+/g;

/** Clean Markdown for on-screen display (links keep only their label). */
export function markdownToDisplayText(input: string): string {
  let text = String(input ?? '');
  if (!text.trim()) {
    return '';
  }
  text = text.replace(FENCE, (_match, code: string) => `\n${code}\n`);
  text = text.replace(INLINE_CODE, '$1');
  text = text.replace(IMAGE, '$1');
  text = text.replace(LINK, '$1');
  text = text.replace(HEADING, '');
  text = text.replace(TRAILING_HASHES, '');
  text = text.replace(BOLD, '$1');
  text = text.replace(BOLD_UNDERSCORE, '$1');
  text = text.replace(ITALIC_STAR, '$1$2');
  text = text.replace(ITALIC_UNDERSCORE, '$1$2');
  text = text.replace(STRIKE, '$1');
  text = text.replace(BULLET, '\u2022 ');
  text = text.replace(QUOTE, '');
  text = text.replace(LEFTOVER, '');
  text = text.replace(/[ \t]{2,}/g, ' ');
  text = text.replace(/\n{3,}/g, '\n\n');
  return text
    .split('\n')
    .map(line => line.trimEnd())
    .join('\n')
    .trim();
}

/** True when the text still shows raw Markdown markers. */
export function hasRawMarkdown(text: string): boolean {
  return /\*\*|^#{1,6}\s?|`/.test(text);
}
