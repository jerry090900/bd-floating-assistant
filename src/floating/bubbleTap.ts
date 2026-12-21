/**
 * One-tap rule for the floating bubble.
 *
 * Same rule in `FloatingAssistantService.onBubbleTap` (Kotlin): a tap while
 * Rem speaks stops the speech and leaves the card closed. A tap while she is
 * quiet toggles the card, as before.
 */

export type BubbleTapAction = 'close-menu' | 'stop-speech' | 'toggle-card';

export interface BubbleTapInput {
  /** The double-tap quick menu is open. */
  quickMenuShown?: boolean;
  /** System TTS is speaking now (bubble ring or TTS engine). */
  speaking?: boolean;
}

export function bubbleTapAction(input: BubbleTapInput): BubbleTapAction {
  if (input.quickMenuShown) {
    return 'close-menu';
  }
  if (input.speaking) {
    return 'stop-speech';
  }
  return 'toggle-card';
}

/** A tap must never open the card while Rem is speaking. */
export function shouldOpenCardOnTap(
  speaking: boolean,
  cardShown: boolean,
): boolean {
  if (speaking) {
    return false;
  }
  return !cardShown;
}
