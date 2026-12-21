/**
 * AntiGem "Pet"-style mini status pill that sits beside the minimized bubble.
 *
 * The pill is not touchable. It shows `Thinking…`, `Searching web…`,
 * `Speaking…` or a short preview of the newest reply, on the inward side of
 * the screen, and hides itself a few seconds after speech ends.
 *
 * Kotlin mirror: `OverlayPetPillView` + `FloatingAssistantService.refreshPetPill`
 * and `petPillPosition`. Pure TypeScript so Jest can test it.
 */

export type PetPillStatus = 'idle' | 'thinking' | 'searching' | 'speaking';

export const PET_PILL_PREVIEW_CHARS = 120;
export const PET_PILL_MAX_LINES = 2;
export const PET_PILL_HIDE_DELAY_MS = 5000;
export const PET_PILL_GAP_DP = 8;

const STATUS_TEXT: Record<Exclude<PetPillStatus, 'idle'>, string> = {
  thinking: 'Thinking…',
  searching: 'Searching web…',
  speaking: 'Speaking…',
};

/** One or two clean lines, no Markdown marks. */
export function petPillPreview(reply: string, maxChars = PET_PILL_PREVIEW_CHARS): string {
  const clean = String(reply ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[`*_#>~]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= maxChars) {
    return clean;
  }
  const head = clean.slice(0, maxChars - 1);
  const cut = head.lastIndexOf(' ');
  return `${(cut > maxChars * 0.6 ? head.slice(0, cut) : head).trimEnd()}…`;
}

/** The pill text for the current assistant state. Empty means "hide". */
export function petPillText(status: PetPillStatus, lastReply = ''): string {
  if (status === 'thinking' || status === 'searching' || status === 'speaking') {
    return STATUS_TEXT[status];
  }
  return petPillPreview(lastReply);
}

/** The pill sits on the inward side: right of a left bubble, left of a right one. */
export function petPillSide(
  bubbleCenterX: number,
  screenWidth: number,
): 'right' | 'left' {
  return bubbleCenterX < screenWidth / 2 ? 'right' : 'left';
}

export interface PetPillLayoutInput {
  screenWidth: number;
  screenHeight: number;
  topInset: number;
  bottomInset: number;
  bubbleX: number;
  bubbleY: number;
  bubbleSize: number;
  pillWidth: number;
  pillHeight: number;
  gap?: number;
}

export interface PetPillLayout {
  x: number;
  y: number;
  side: 'right' | 'left';
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) {
    return min;
  }
  return Math.min(max, Math.max(min, Math.round(value)));
}

/** Window position for the pill: beside the bubble, inside the screen. */
export function petPillPosition(input: PetPillLayoutInput): PetPillLayout {
  const gap = input.gap ?? PET_PILL_GAP_DP;
  const side = petPillSide(input.bubbleX + input.bubbleSize / 2, input.screenWidth);
  const rawX =
    side === 'right'
      ? input.bubbleX + input.bubbleSize + gap
      : input.bubbleX - input.pillWidth - gap;
  const centeredY =
    input.bubbleY + input.bubbleSize / 2 - Math.max(0, input.pillHeight) / 2;
  const maxY =
    input.screenHeight - Math.max(0, input.bottomInset) - Math.max(0, input.pillHeight);
  return {
    x: clamp(rawX, 0, input.screenWidth - Math.max(0, input.pillWidth)),
    y: clamp(centeredY, input.topInset, maxY),
    side,
  };
}

/**
 * Speak the answer aloud when the card is minimized, and never pop the card
 * open. A reply only speaks when it has text and the card is not on screen.
 */
export function shouldSpeakMinimizedReply(input: {
  cardOpen: boolean;
  reply: string;
  /** True when the user held the bubble to talk. */
  fromVoice?: boolean;
}): boolean {
  return !input.cardOpen && String(input.reply ?? '').trim().length > 0;
}
