/**
 * When the chat card is closed, a reply must never paint text over another
 * app: it is spoken only. While it is open, the text answer is shown and the
 * voice is optional.
 *
 * Pure so Jest can prove the rule. Kotlin mirror:
 * `FloatingAssistantService.showReply` speaks when the card is not shown.
 */

export interface ReplyPresentationInput {
  /** True while the expanded chat card is on screen. */
  cardShown: boolean;
  /** True for a hold-to-talk ask or an ask started from a closed card. */
  speakWhenDone: boolean;
}

export type ReplyPresentation = 'speak-only' | 'show-text';

export function replyPresentation(
  input: ReplyPresentationInput,
): ReplyPresentation {
  if (!input.cardShown || input.speakWhenDone) {
    return 'speak-only';
  }
  return 'show-text';
}

/**
 * A single tap on the bubble stops speech; with no speech it opens the card.
 * The card never opens on a tap that stops the voice.
 */
export function tapActionWhile(
  speaking: boolean,
): 'stop-speech' | 'toggle-card' {
  return speaking ? 'stop-speech' : 'toggle-card';
}

/**
 * The small status pill next to a closed bubble only shows activity, never a
 * reply preview, so no answer text is shown over other apps.
 */
export function minimizedPillText(input: {
  hidden: boolean;
  cardShown: boolean;
  generating: boolean;
  searching: boolean;
  speaking: boolean;
}): string {
  if (input.hidden || input.cardShown) {
    return '';
  }
  if (input.speaking) {
    return 'Speaking…';
  }
  if (input.searching) {
    return 'Searching web…';
  }
  if (input.generating) {
    return 'Thinking…';
  }
  return '';
}
