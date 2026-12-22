/**
 * Mood tags in a reply and touch/action reactions.
 *
 * The model may start a reply with one short tag: `[happy]`, `[thinking]`,
 * `[teasing]`, `[surprised]` or `[sleepy]`. The tag is removed from the shown
 * text and only changes the character state.
 */

import type { CharacterEvent, CharacterState } from './types';

export const MOOD_TAGS = [
  'happy',
  'thinking',
  'teasing',
  'surprised',
  'sleepy',
] as const;

export type MoodTag = (typeof MOOD_TAGS)[number];

/** Mood tag -> character state. `teasing` uses the playful state. */
export const MOOD_STATES: Record<MoodTag, CharacterState> = {
  happy: 'happy',
  thinking: 'thinking',
  teasing: 'playful',
  surprised: 'surprised',
  sleepy: 'sleeping',
};

export function isMoodTag(value: unknown): value is MoodTag {
  return (
    typeof value === 'string' &&
    (MOOD_TAGS as readonly string[]).includes(value.toLowerCase())
  );
}

const TAG_ANYWHERE = /\[\s*(happy|thinking|teasing|surprised|sleepy)\s*\]/gi;

export interface ParsedMoodReply {
  /** Character state for the tag, or null when the reply has no tag. */
  state: CharacterState | null;
  tag: MoodTag | null;
  /** The reply with every mood tag removed. */
  text: string;
}

/**
 * Read the first mood tag of a reply and remove every mood tag.
 * A tag in the middle of a sentence is still removed, so raw tags never
 * reach the card or the spoken text.
 */
export function parseMoodReply(reply: string): ParsedMoodReply {
  const source = typeof reply === 'string' ? reply : '';
  let tag: MoodTag | null = null;
  for (const match of source.matchAll(TAG_ANYWHERE)) {
    const value = match[1].toLowerCase();
    if (isMoodTag(value)) {
      tag = tag ?? value;
    }
  }
  const text = source
    .replace(TAG_ANYWHERE, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return {
    state: tag ? MOOD_STATES[tag] : null,
    tag,
    text,
  };
}

/** Remove mood tags only: for speech, copy, share and the transcript. */
export function stripMoodTags(text: string): string {
  return parseMoodReply(text).text;
}

/** Character event for a mood tag, so the state machine hears it too. */
export function moodEventForTag(tag: MoodTag): CharacterEvent {
  switch (tag) {
    case 'happy':
      return 'reply-done';
    case 'thinking':
      return 'think';
    case 'surprised':
      return 'surprise';
    case 'sleepy':
      return 'stop';
    case 'teasing':
    default:
      return 'tap';
  }
}

/**
 * A tap while silent is a poke: a sleepy character wakes up, an awake one
 * plays. Mirrors `OverlayBubbleView` and `FloatingAssistantService`.
 */
export function pokeReaction(state: CharacterState): {
  state: CharacterState;
  line: string;
} {
  if (state === 'sleeping') {
    return { state: 'idle', line: 'Mm? I am awake.' };
  }
  if (state === 'error') {
    return { state: 'idle', line: 'I am okay. Let us try again.' };
  }
  return { state: 'playful', line: 'Hey! That tickles.' };
}

/** A finished phone action makes her happy, a failed one worried. */
export function actionReaction(ok: boolean): CharacterState {
  return ok ? 'happy' : 'error';
}
