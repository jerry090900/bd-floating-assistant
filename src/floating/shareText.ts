/**
 * Android share sheet text (ACTION_SEND, text/plain).
 *
 * A shared text never sends silently. The app prefills the prompt box and
 * offers four quick chips.
 */

export const SHARE_CHIPS = ['Summarize', 'Explain', 'Key points', 'Search web'] as const;
export type ShareChip = (typeof SHARE_CHIPS)[number];

export const MAX_SHARED_TEXT = 2000;

/** Trim a shared payload. Returns an empty string when there is no text. */
export function parseSharedText(raw: unknown): string {
  if (typeof raw !== 'string') {
    return '';
  }
  const clean = raw.replace(/\r\n/g, '\n').trim();
  return clean.slice(0, MAX_SHARED_TEXT);
}

/** Build the prompt for one quick chip. */
export function buildSharedPrompt(text: string, chip: ShareChip | string): string {
  const clean = parseSharedText(text);
  if (!clean) {
    return '';
  }
  switch (chip) {
    case 'Explain':
      return `Explain this in simple words:\n\n${clean}`;
    case 'Key points':
      return `List the key points of this:\n\n${clean}`;
    case 'Search web':
      return `Search the web for current facts about this and summarize:\n\n${clean}`;
    case 'Summarize':
    default:
      return `Summarize this:\n\n${clean}`;
  }
}

/** Short one-line preview for the status label. */
export function sharedPreview(text: string, max = 60): string {
  const clean = parseSharedText(text).replace(/\s+/g, ' ');
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}
