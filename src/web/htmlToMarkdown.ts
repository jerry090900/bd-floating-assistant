/**
 * Pure TypeScript HTML to Markdown cleaner.
 *
 * No DOM, no dependencies: it works in React Native (Hermes) and in Node tests.
 * It keeps the article readable for an LLM and drops page chrome at the same
 * time. Output is always capped so a page never eats the context window.
 */

export const DEFAULT_MAX_CHARS = 12000;

export interface HtmlToMarkdownOptions {
  /** Hard character cap for the returned Markdown. Default 12000. */
  maxChars?: number;
  /** Base URL used to expand relative links. Optional. */
  baseUrl?: string;
  /** Keep a page title heading. Default true. */
  keepTitle?: boolean;
}

const BLOCK_TAGS = [
  'p',
  'div',
  'section',
  'article',
  'main',
  'ul',
  'ol',
  'table',
  'thead',
  'tbody',
  'tr',
  'blockquote',
  'pre',
  'figure',
  'hr',
];

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '-',
  mdash: '-',
  hellip: '…',
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"',
  copy: '(c)',
  reg: '(R)',
  trade: '(TM)',
  middot: '-',
  bull: '-',
  times: 'x',
  euro: 'EUR',
  pound: 'GBP',
  deg: ' degrees',
};

/** Decode the common named and numeric HTML entities. */
export function decodeHtmlEntities(input: string): string {
  if (!input || input.indexOf('&') === -1) {
    return input ?? '';
  }
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (match, hex: string) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? safeFromCodePoint(code, match) : match;
    })
    .replace(/&#(\d+);/g, (match, dec: string) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 ? safeFromCodePoint(code, match) : match;
    })
    .replace(/&([a-zA-Z][a-zA-Z0-9]{1,10});/g, (match, name: string) => {
      const key = name.toLowerCase();
      return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, key)
        ? NAMED_ENTITIES[key]
        : match;
    });
}

function safeFromCodePoint(code: number, fallback: string): string {
  try {
    return String.fromCodePoint(code);
  } catch {
    return fallback;
  }
}

/** Remove every tag and decode entities. Used for titles and snippets. */
export function stripHtml(html: string): string {
  const text = (html ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/?[a-zA-Z][^>]*>/g, ' ');
  return decodeHtmlEntities(text).replace(/[ \t\f\v]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

function removeElement(html: string, tag: string): string {
  // Paired elements first, then any stray opening/closing tag.
  const paired = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi');
  let out = html;
  let previous = '';
  while (previous !== out) {
    previous = out;
    out = out.replace(paired, ' ');
  }
  return out.replace(new RegExp(`<\\/?${tag}\\b[^>]*>`, 'gi'), ' ');
}

/** Drop page chrome and anything that can run code. */
export function removePageChrome(html: string): string {
  let out = html ?? '';
  for (const tag of ['script', 'style', 'noscript', 'svg', 'nav', 'header', 'footer', 'aside', 'form', 'iframe', 'canvas', 'template']) {
    out = removeElement(out, tag);
  }
  // Inline event handlers and style attributes.
  out = out.replace(/\son[a-zA-Z]+\s*=\s*"[^"]*"/g, '');
  out = out.replace(/\son[a-zA-Z]+\s*=\s*'[^']*'/g, '');
  out = out.replace(/\son[a-zA-Z]+\s*=\s*[^\s>]+/g, '');
  out = out.replace(/\sstyle\s*=\s*"[^"]*"/gi, '');
  return out;
}

function absoluteUrl(href: string, baseUrl?: string): string {
  const clean = decodeHtmlEntities(href).trim();
  if (!clean) {
    return '';
  }
  if (/^(https?:)?\/\//i.test(clean)) {
    return clean.startsWith('//') ? `https:${clean}` : clean;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(clean)) {
    // mailto:, tel:, javascript: and similar: keep the label, drop the target.
    return '';
  }
  if (!baseUrl) {
    return '';
  }
  const root = /^(https?:\/\/[^/?#\s]+)/i.exec(baseUrl);
  if (!root) {
    return '';
  }
  const path = clean.startsWith('/') ? clean : `/${clean}`;
  return `${root[1]}${path}`;
}

function convertTables(html: string): string {
  return html.replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, table => {
    const rows: string[] = [];
    const rowMatches = table.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) ?? [];
    for (const row of rowMatches) {
      const cells = row.match(/<(?:td|th)\b[^>]*>[\s\S]*?<\/(?:td|th)>/gi) ?? [];
      const values = cells.map(cell => stripHtml(cell.replace(/<[^>]+>/g, ' ')).replace(/\|/g, '/').trim());
      if (values.some(Boolean)) {
        rows.push(`| ${values.join(' | ')} |`);
        if (rows.length === 1) {
          rows.push(`| ${values.map(() => '---').join(' | ')} |`);
        }
      }
    }
    return rows.length > 0 ? `\n\n${rows.join('\n')}\n\n` : ' ';
  });
}

function convertLists(html: string): string {
  const ordered = html.replace(/<ol\b[^>]*>([\s\S]*?)<\/ol>/gi, (_match, body: string) => {
    let index = 0;
    const items = body.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_item, text: string) => {
      index += 1;
      return `\n${index}. ${text.trim()}`;
    });
    return `\n${items.replace(/<[^>]+>/g, ' ')}\n`;
  });
  return ordered.replace(/<ul\b[^>]*>([\s\S]*?)<\/ul>/gi, (_match, body: string) => {
    const items = body.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_item, text: string) => {
      return `\n- ${text.trim()}`;
    });
    return `\n${items.replace(/<[^>]+>/g, ' ')}\n`;
  });
}

function inlineFormatting(html: string, baseUrl?: string): string {
  let out = html;

  // Fenced code blocks first, so their content is never reformatted.
  out = out.replace(/<pre\b[^>]*>\s*<code\b[^>]*>([\s\S]*?)<\/code>\s*<\/pre>/gi, (_m, code: string) => {
    return `\n\n\`\`\`\n${decodeHtmlEntities(code.replace(/<[^>]+>/g, ''))}\n\`\`\`\n\n`;
  });
  out = out.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_m, code: string) => {
    return `\n\n\`\`\`\n${decodeHtmlEntities(code.replace(/<[^>]+>/g, ''))}\n\`\`\`\n\n`;
  });
  out = out.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_m, code: string) => {
    const clean = stripHtml(code);
    return clean ? `\`${clean}\`` : '';
  });

  // Links keep the label and, when safe, the URL.
  out = out.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (_m, attrs: string, inner: string) => {
    const label = stripHtml(inner);
    const hrefMatch = /href\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    const rawHref = hrefMatch ? hrefMatch[2] ?? hrefMatch[3] ?? hrefMatch[4] ?? '' : '';
    const target = absoluteUrl(rawHref, baseUrl);
    if (!label) {
      return target ? `[${target}](${target})` : '';
    }
    return target ? `[${label}](${target})` : label;
  });

  out = out.replace(/<img\b[^>]*>/gi, ' ');

  for (let level = 1; level <= 6; level += 1) {
    const tag = `h${level}`;
    const hashes = '#'.repeat(level);
    out = out.replace(
      new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'gi'),
      (_m, inner: string) => {
        const text = stripHtml(inner);
        return text ? `\n\n${hashes} ${text}\n\n` : ' ';
      },
    );
  }

  out = out.replace(/<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, (_m, inner: string) => {
    const text = stripHtml(inner);
    return text ? `**${text}**` : '';
  });
  out = out.replace(/<(?:em|i)\b[^>]*>([\s\S]*?)<\/(?:em|i)>/gi, (_m, inner: string) => {
    const text = stripHtml(inner);
    return text ? `*${text}*` : '';
  });
  out = out.replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_m, inner: string) => {
    const lines = stripHtml(inner)
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean)
      .map(line => `> ${line}`);
    return lines.length > 0 ? `\n\n${lines.join('\n')}\n\n` : ' ';
  });

  out = out.replace(/<br\s*\/?>/gi, '\n');
  out = out.replace(/<hr\s*\/?>/gi, '\n\n---\n\n');

  for (const tag of BLOCK_TAGS) {
    out = out.replace(new RegExp(`<${tag}\\b[^>]*>`, 'gi'), '\n');
    out = out.replace(new RegExp(`<\\/${tag}>`, 'gi'), '\n');
  }
  out = out.replace(/<li\b[^>]*>/gi, '\n- ');
  out = out.replace(/<\/(?:td|th)>/gi, ' | ');

  // Anything left is an unknown tag: drop it but keep the text.
  out = out.replace(/<\/?[a-zA-Z][^>]*>/g, ' ');

  return decodeHtmlEntities(out);
}

/** Tidy blank lines and stray spaces without touching list indentation. */
export function tidyMarkdown(markdown: string): string {
  return markdown
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .split('\n')
    .map(line => line.replace(/\s+$/, ''))
    .join('\n')
    .replace(/^\n+/, '')
    .replace(/\n+$/, '');
}

/** Cut Markdown at the character cap without splitting a line in half. */
export function truncateMarkdown(markdown: string, maxChars: number): { text: string; truncated: boolean } {
  const cap = Number.isFinite(maxChars) && maxChars > 0 ? Math.floor(maxChars) : DEFAULT_MAX_CHARS;
  if (markdown.length <= cap) {
    return { text: markdown, truncated: false };
  }
  const slice = markdown.slice(0, cap);
  const lastBreak = slice.lastIndexOf('\n');
  const cut = lastBreak > cap * 0.6 ? slice.slice(0, lastBreak) : slice;
  return { text: `${cut.trimEnd()}\n\n[Page text truncated at ${cap} characters.]`, truncated: true };
}

/** Convert one HTML document into clean, capped Markdown. */
export function htmlToMarkdown(html: string, options: HtmlToMarkdownOptions = {}): string {
  const source = typeof html === 'string' ? html : '';
  if (!source.trim()) {
    return '';
  }
  const cleaned = convertTables(removePageChrome(source));
  const withLists = convertLists(cleaned);
  const withInline = inlineFormatting(withLists, options.baseUrl);
  const markdown = tidyMarkdown(withInline);
  return truncateMarkdown(markdown, options.maxChars ?? DEFAULT_MAX_CHARS).text;
}

/** Read the `<title>` of a page, plain text. */
export function extractHtmlTitle(html: string): string {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html ?? '');
  if (!match) {
    const h1 = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html ?? '');
    return h1 ? stripHtml(h1[1]) : '';
  }
  return stripHtml(match[1]);
}
