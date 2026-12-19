/**
 * Screen tree compression for the optional screen reader.
 *
 * Lightweight TypeScript mirror of the Kotlin `FloatingScreenCompressor`
 * (pattern inspired by joungminsung/OpenPhoneUse, MIT License) so the same
 * format can be tested in Jest and reused by JS hosts.
 *
 * Output format, one element per line:
 *   [1] Button "Send" clickable (920,2100)
 */

export interface ScreenBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ScreenNode {
  className?: string;
  text?: string;
  contentDescription?: string;
  hint?: string;
  clickable?: boolean;
  editable?: boolean;
  scrollable?: boolean;
  moreBefore?: boolean;
  moreAfter?: boolean;
  horizontal?: boolean;
  checkable?: boolean;
  checked?: boolean;
  enabled?: boolean;
  focused?: boolean;
  selected?: boolean;
  password?: boolean;
  bounds?: ScreenBounds;
  children?: ScreenNode[];
}

export interface ScreenTreeInput {
  packageName?: string;
  displayWidth?: number;
  displayHeight?: number;
  nodes: ScreenNode[];
  /** True when the window blocked capture (FLAG_SECURE) or returned nothing. */
  blocked?: boolean;
  keyboardVisible?: boolean;
}

export interface CompressedScreenElement {
  index: number;
  label: string;
  centerX: number;
  centerY: number;
  clickable: boolean;
  editable: boolean;
  scrollable: boolean;
  password: boolean;
}

export interface CompressedScreen {
  text: string;
  elements: CompressedScreenElement[];
  truncated: boolean;
  blocked: boolean;
}

export const SCREEN_MAX_CHARS = 6000;
export const SCREEN_MAX_ELEMENTS = 300;
export const SCREEN_PROTECTED_TEXT = 'Screen content protected by app';

const MAX_LABEL = 80;
const MAX_DEPTH = 60;

function normalizeLabel(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function truncateLabel(label: string): string {
  return label.length > MAX_LABEL
    ? `${label.slice(0, MAX_LABEL - 1)}…`
    : label;
}

function shortClassName(value: string | undefined): string {
  const clean = (value ?? '').split('.').filter(Boolean).pop();
  return clean || 'View';
}

function centerOf(
  node: ScreenNode,
  width: number,
  height: number,
): { x: number; y: number; visible: boolean } {
  const b = node.bounds;
  if (!b) {
    return { x: 0, y: 0, visible: true };
  }
  const empty = b.right <= b.left || b.bottom <= b.top;
  const visible =
    !empty && b.left < width && b.right > 0 && b.top < height && b.bottom > 0;
  const left = Math.max(0, Math.min(width - 1, b.left));
  const right = Math.max(0, Math.min(width - 1, b.right));
  const top = Math.max(0, Math.min(height - 1, b.top));
  const bottom = Math.max(0, Math.min(height - 1, b.bottom));
  return {
    x: Math.round((left + right) / 2),
    y: Math.round((top + bottom) / 2),
    visible,
  };
}

function ownText(node: ScreenNode): string | null {
  const text = node.text?.trim();
  if (text) {
    return text;
  }
  const description = node.contentDescription?.trim();
  return description || null;
}

function isActionable(node: ScreenNode): boolean {
  return Boolean(
    node.clickable ||
      node.editable ||
      node.scrollable ||
      node.checkable ||
      node.password,
  );
}

interface CollectedEntry {
  node: ScreenNode;
  label: string;
  centerX: number;
  centerY: number;
}

function formatLine(index: number, entry: CollectedEntry): string {
  const n = entry.node;
  const parts: string[] = [
    `[${index}] ${shortClassName(n.className)} "${truncateLabel(entry.label)}"`,
  ];
  if (n.clickable) {
    parts.push('clickable');
  }
  if (n.editable) {
    parts.push('editable');
  }
  if (n.scrollable) {
    parts.push('scrollable');
    const axisBefore = n.horizontal ? 'more-left' : 'more-above';
    const axisAfter = n.horizontal ? 'more-right' : 'more-below';
    if (n.moreBefore) {
      parts.push(axisBefore);
    }
    if (n.moreAfter) {
      parts.push(axisAfter);
    }
  }
  if (n.checkable) {
    parts.push(n.checked ? 'checked' : 'unchecked');
  }
  if (n.enabled === false) {
    parts.push('disabled');
  }
  if (n.focused) {
    parts.push('focused');
  }
  if (n.selected) {
    parts.push('selected');
  }
  parts.push(`(${entry.centerX},${entry.centerY})`);
  return parts.join(' ');
}

/**
 * Compress a screen tree into compact numbered lines.
 * - password fields are skipped and their text is never included
 * - child text is folded into actionable parents
 * - scrollable nodes keep `more-above` / `more-below` hints
 * - output is hard-capped so it never bloats memory or LLM tokens
 */
export function compressScreenTree(
  input: ScreenTreeInput,
  options: { maxChars?: number; maxElements?: number } = {},
): CompressedScreen {
  const maxChars = Math.max(80, options.maxChars ?? SCREEN_MAX_CHARS);
  const maxElements = Math.max(1, options.maxElements ?? SCREEN_MAX_ELEMENTS);
  const width = input.displayWidth && input.displayWidth > 0 ? input.displayWidth : 1080;
  const height = input.displayHeight && input.displayHeight > 0 ? input.displayHeight : 2400;
  const nodes = Array.isArray(input.nodes) ? input.nodes : [];

  if (input.blocked || nodes.length === 0) {
    return {
      text: SCREEN_PROTECTED_TEXT,
      elements: [],
      truncated: false,
      blocked: true,
    };
  }

  const entries: CollectedEntry[] = [];
  const absorbed = new Set<ScreenNode>();
  let nodeBudget = 3000;

  const gather = (node: ScreenNode, parts: string[], depth: number): void => {
    if (depth > MAX_DEPTH || isActionable(node)) {
      return;
    }
    if (centerOf(node, width, height).visible && !node.password) {
      const text = ownText(node);
      if (text) {
        parts.push(text);
        absorbed.add(node);
      }
    }
    for (const child of node.children ?? []) {
      gather(child, parts, depth + 1);
    }
  };

  const collect = (node: ScreenNode, depth: number): void => {
    if (depth > MAX_DEPTH || nodeBudget <= 0 || entries.length >= maxElements + 1) {
      return;
    }
    nodeBudget -= 1;
    // Privacy: password fields are skipped with their text and children.
    if (node.password) {
      return;
    }
    const position = centerOf(node, width, height);
    if (position.visible && !absorbed.has(node)) {
      const own = ownText(node);
      if (isActionable(node)) {
        let label = own ?? node.hint?.trim() ?? '';
        if (!label) {
          const parts: string[] = [];
          for (const child of node.children ?? []) {
            gather(child, parts, depth + 1);
          }
          label = parts.join(' ');
        }
        entries.push({
          node,
          label: normalizeLabel(label) || '(no label)',
          centerX: position.x,
          centerY: position.y,
        });
      } else if (own) {
        entries.push({
          node,
          label: normalizeLabel(own),
          centerX: position.x,
          centerY: position.y,
        });
      }
    }
    for (const child of node.children ?? []) {
      collect(child, depth + 1);
    }
  };

  for (const node of nodes) {
    collect(node, 0);
  }

  const shown = entries.slice(0, maxElements);
  const headerParts = [
    `app: ${input.packageName?.trim() || 'unknown'}`,
    `screen ${width}x${height}`,
  ];
  if (input.keyboardVisible) {
    headerParts.push('keyboard open');
  }
  const lines: string[] = [headerParts.join(' | ')];
  const elements: CompressedScreenElement[] = [];
  let truncated = entries.length > shown.length;

  shown.forEach((entry, idx) => {
    const index = idx + 1;
    lines.push(formatLine(index, entry));
    elements.push({
      index,
      label: entry.label,
      centerX: entry.centerX,
      centerY: entry.centerY,
      clickable: Boolean(entry.node.clickable),
      editable: Boolean(entry.node.editable),
      scrollable: Boolean(entry.node.scrollable),
      password: false,
    });
  });

  if (truncated) {
    lines.push(`... (${entries.length - shown.length} more elements omitted)`);
  }

  let text = lines.join('\n');
  if (text.length > maxChars) {
    truncated = true;
    const marker = '\n... (output capped)';
    const budget = Math.max(0, maxChars - marker.length);
    text = `${text.slice(0, budget).trimEnd()}${marker}`;
  }

  return { text, elements, truncated, blocked: false };
}

/** Build the prompt context block attached when the user reads the screen. */
export function formatScreenContext(compressedText: string): string {
  const clean = (compressedText ?? '').trim();
  if (!clean) {
    return '';
  }
  return `Screen context (compressed UI tree; password fields are omitted):\n${clean}`;
}
