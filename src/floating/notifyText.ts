/**
 * Notification text polish and update throttling.
 *
 * Mirrors Kotlin `FloatingNotifyText` / `UpdateThrottle` (pattern inspired by
 * joungminsung/OpenPhoneUse, MIT License). Replies are Markdown; notification
 * previews should be plain text.
 */

export const NOTIFY_BIG_CHARS = 900;
export const NOTIFY_LINE_CHARS = 140;
export const NOTIFY_TITLE_CHARS = 40;

const FENCE = /^\s*(```|~~~).*$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const HEADING = /^#{1,6}\s+/;
const QUOTE = /^>\s?/;
const BULLET = /^[-*+]\s+/;
const IMAGE = /!\[([^\]]*)]\((?:[^()]|\([^()]*\))*\)/g;
const LINK = /\[([^\]]+)]\((?:[^()]|\([^()]*\))*\)/g;
const BOLD = /(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g;
const STRIKE = /~~(?=\S)(.+?)(?<=\S)~~/g;
const ITALIC_STAR = /(?<![\w*])\*(?=\S)(.+?)(?<=\S)\*(?![\w*])/g;
const ITALIC_UNDERSCORE =
  /(?<![\p{L}\p{N}_])_(?=\S)(.+?)(?<=\S)_(?![\p{L}\p{N}_])/gu;
const CODE = /`([^`]+)`/g;
const ESCAPE = /\\([\\`*_{}[\]()#+\-.!|>~])/g;

/** Strip inline Markdown marks from a single line. */
function inline(raw: string): string {
  const spans: string[] = [];
  // eslint-disable-next-line no-control-regex
  let text = raw.replace(/\u0000/g, '').replace(CODE, (_, code: string) => {
    spans.push(code);
    return `\u0000${spans.length - 1}\u0000`;
  });
  text = text
    .replace(IMAGE, '$1')
    .replace(LINK, '$1')
    .replace(BOLD, '$2')
    .replace(STRIKE, '$1')
    .replace(ITALIC_STAR, '$1')
    .replace(ITALIC_UNDERSCORE, '$1')
    .replace(ESCAPE, '$1');
  // eslint-disable-next-line no-control-regex
  const restored = text.replace(/\u0000(\d+)\u0000/g, (_, index: string) => {
    return spans[Number(index)] ?? '';
  });
  return restored.trim();
}

function collapseLines(lines: string[]): string {
  const out: string[] = [];
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (line === '' && (out.length === 0 || out[out.length - 1] === '')) {
      continue;
    }
    out.push(line);
  }
  while (out.length > 0 && out[out.length - 1] === '') {
    out.pop();
  }
  return out.join('\n');
}

/**
 * Convert Markdown into plain notification lines: no emphasis marks, headings
 * or rules; `• ` bullets; table cells joined with ` · `.
 */
export function stripMarkdown(markdown: string): string {
  const source = typeof markdown === 'string' ? markdown : '';
  const out: string[] = [];
  let fenced = false;
  for (const raw of source.split(/\r?\n/)) {
    if (FENCE.test(raw)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) {
      out.push(raw.trimEnd());
      continue;
    }
    const line = raw.trim();
    if (line === '') {
      out.push('');
    } else if (RULE.test(line)) {
      out.push('');
    } else if (line.startsWith('|') && TABLE_SEPARATOR.test(line)) {
      continue;
    } else if (line.startsWith('|')) {
      out.push(
        line
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map(cell => inline(cell.trim()))
          .filter(Boolean)
          .join(' · '),
      );
    } else {
      let text = line.replace(HEADING, '').replace(QUOTE, '');
      if (BULLET.test(text)) {
        text = `• ${text.replace(BULLET, '')}`;
      }
      out.push(inline(text));
    }
  }
  return collapseLines(out);
}

/** First non-empty line of plain text, cut to `max` characters. */
export function firstLine(text: string, max = NOTIFY_LINE_CHARS): string {
  const line =
    stripMarkdown(text)
      .split(/\r?\n/)
      .map(item => item.trim())
      .find(item => item.length > 0) ?? '';
  return clip(line, max);
}

/** Cut text to at most `max` characters, preferring a space or line end. */
export function clip(text: string, max: number): string {
  const clean = text.trim();
  if (clean.length <= max) {
    return clean;
  }
  const head = clean.slice(0, Math.max(0, max - 1));
  const cut = Math.max(head.lastIndexOf('\n'), head.lastIndexOf(' '));
  const kept = cut >= (max * 2) / 3 ? head.slice(0, cut) : head;
  return `${kept.trimEnd()}…`;
}

/** A clean notification title. */
export function notificationTitle(
  title: string | undefined | null,
  fallback: string,
): string {
  if (!title) {
    return fallback;
  }
  const plain = stripMarkdown(title);
  const line =
    plain.split(/\r?\n/).find(item => item.trim().length > 0) ?? '';
  return line ? clip(line, NOTIFY_TITLE_CHARS) : fallback;
}

/**
 * Throttles notification posts: the first post waits `firstDelayMs` from the
 * start, later posts come at most every `intervalMs`, and an unchanged post is
 * skipped. Times are a monotonic clock in milliseconds.
 */
export class UpdateThrottle {
  private lastAt: number | null = null;
  private last: unknown = undefined;

  constructor(
    private readonly startedAt: number,
    private readonly firstDelayMs: number,
    private readonly intervalMs: number,
  ) {}

  /** Wait time in ms before posting `content`, or null when unchanged. */
  waitFor(content: unknown, now: number): number | null {
    if (this.lastAt !== null && content === this.last) {
      return null;
    }
    const earliest =
      this.lastAt === null
        ? this.startedAt + this.firstDelayMs
        : this.lastAt + this.intervalMs;
    return Math.max(0, earliest - now);
  }

  posted(content: unknown, now: number): void {
    this.lastAt = now;
    this.last = content;
  }

  cleared(): void {
    this.last = undefined;
  }
}
