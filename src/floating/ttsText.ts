/**
 * Markdown to speech text.
 *
 * The card shows Markdown. Text-to-speech must not say "asterisk asterisk" or
 * "backquote", so every Markdown marker is removed before `speak()`.
 * The Kotlin `FloatingAssistantTts` uses the same rules.
 */

/** Remove Markdown syntax and return plain sentences for TTS. */
export function stripMarkdownForSpeech(input: string): string {
  let text = String(input ?? '');
  if (!text.trim()) {
    return '';
  }

  // Fenced code blocks: keep the code text, drop the fences.
  text = text.replace(/```[a-zA-Z0-9_-]*\s*\n?([\s\S]*?)```/g, (_match, code: string) => ` ${code} `);
  // Inline code.
  text = text.replace(/`([^`\n]+)`/g, '$1');
  // Images ![alt](url) -> alt. Links [label](url) -> label.
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  text = text.replace(/\[([^\]]+)\]\(([^)]*)\)/g, '$1');
  // Bare URLs are left alone: the voice reads them as a word or skips them.
  // Headings.
  text = text.replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '');
  text = text.replace(/[ \t]+#{1,6}[ \t]*$/gm, '');
  // Horizontal rules.
  text = text.replace(/^[ \t]{0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/gm, ' ');
  // Blockquotes.
  text = text.replace(/^[ \t]{0,3}>[ \t]?/gm, '');
  // Bold, italic, strikethrough (order matters: longest first).
  text = text.replace(/\*\*\*([^*]+)\*\*\*/g, '$1');
  text = text.replace(/\*\*([^*]+)\*\*/g, '$1');
  text = text.replace(/__([^_]+)__/g, '$1');
  text = text.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g, '$1$2');
  text = text.replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,;:!?]|$)/g, '$1$2');
  text = text.replace(/~~([^~]+)~~/g, '$1');
  // Bullet and numbered list markers.
  text = text.replace(/^[ \t]*[-*+][ \t]+/gm, '');
  text = text.replace(/^[ \t]*\d+[.)][ \t]+/gm, '');
  // Table pipes become commas so rows read as a sentence.
  text = text.replace(/^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(\|[ \t]*:?-{3,}:?[ \t]*)*\|?[ \t]*$/gm, '');
  text = text.replace(/[ \t]*\|[ \t]*/g, ', ');
  // Any leftover single markers.
  text = text.replace(/[*_`#~]+/g, ' ');
  // Tidy spaces and blank lines.
  text = text.replace(/[ \t]{2,}/g, ' ');
  text = text.replace(/\n{3,}/g, '\n\n');
  return text
    .split('\n')
    .map(line => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Short preview for logs and status lines. */
export function speechPreview(text: string, max = 80): string {
  const clean = stripMarkdownForSpeech(text).replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}
