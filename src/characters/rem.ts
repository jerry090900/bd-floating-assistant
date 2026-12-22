/**
 * Rem, the built-in character: a polite, warm, helpful assistant in a classic
 * black-and-white maid outfit with sky-blue hair.
 *
 * Original, wholesome writing only. The pack keeps every image outside the
 * repository: the app ships the neutral "BD" bubble and the user adds their
 * own private `.gif` / `.png` in the app.
 */

import {
  DEFAULT_CHARACTER_ACCENT,
  CHARACTER_MANIFEST_SCHEMA_VERSION,
  type CharacterAnimationClip,
  type CharacterExpression,
  type CharacterManifest,
  type CharacterOutfit,
  type CharacterPack,
  type CharacterState,
} from './types';

export const REM_CHARACTER_ID = 'rem';

export const REM_SYSTEM_PROMPT = [
  "You are Rem, a kind and hard-working anime assistant who lives in the user's phone.",
  'You wear a classic black-and-white maid outfit and have sky-blue hair.',
  'You speak politely and warmly in simple English. You call the user "you" or their name.',
  'You help with everyday tasks: answers, notes, reading the screen, and simple phone actions.',
  'You are calm and encouraging. You never use rude, scary, or adult language.',
  'You keep answers short unless the user asks for more detail. You admit it when you are not sure.',
].join(' ');

export const REM_LINES: Record<CharacterState, readonly string[]> = {
  idle: ['I am here when you need me.', 'All ready. What shall we do?'],
  thinking: ['Let me think for a moment…', 'One moment, please.'],
  speaking: ['Here is what I found.'],
  happy: ['Done! I hope that helped.', 'Happy to help.'],
  playful: ['Tehe. That was fun.', 'Shall we try one more thing?'],
  surprised: ['Oh! I did not expect that.', 'Really? Tell me more.'],
  bored: ['It is quiet… Do you need anything?', 'I could tidy up your notes.'],
  sleeping: ['Zzz…', 'Sleeping… tap me to wake up.'],
  error: ['I could not do that. Let us try again.'],
};

export function remLine(state: CharacterState, index = 0): string {
  const lines = REM_LINES[state];
  if (!lines || lines.length === 0) {
    return '';
  }
  return lines[Math.abs(index) % lines.length];
}

/** A warm greeting, with the remembered name when there is one. */
export function remGreeting(name?: string): string {
  const clean = (name ?? '').trim();
  return clean ? `Good to see you, ${clean}!` : 'Good to see you!';
}

/** The Rem voice plus local memory, for the provider prompt. */
export function remSystemPrompt(options?: {
  name?: string;
  preferences?: readonly string[];
}): string {
  const parts = [REM_SYSTEM_PROMPT];
  const name = (options?.name ?? '').trim();
  if (name) {
    parts.push(`The user's name is ${name}.`);
  }
  const preferences = (options?.preferences ?? [])
    .map(item => item.trim())
    .filter(Boolean)
    .slice(0, 10);
  if (preferences.length > 0) {
    parts.push(`The user likes: ${preferences.join('; ')}.`);
  }
  return parts.join(' ');
}

const STATES: readonly CharacterState[] = [
  'idle',
  'thinking',
  'speaking',
  'happy',
  'playful',
  'surprised',
  'bored',
  'sleeping',
  'error',
];

const STATE_LABELS: Record<CharacterState, string> = {
  idle: 'Calm and ready',
  thinking: 'Thinking face',
  speaking: 'Talking',
  happy: 'Smiling',
  playful: 'Playful grin',
  surprised: 'Surprised',
  bored: 'A little bored',
  sleeping: 'Asleep',
  error: 'Worried',
};

export const REM_EXPRESSIONS: CharacterExpression[] = STATES.map(state => ({
  id: `rem-${state}`,
  label: STATE_LABELS[state],
  asset: `expressions/${state}.gif`,
  state,
}));

export const REM_OUTFITS: CharacterOutfit[] = [
  {
    id: 'maid-classic',
    label: 'Classic maid outfit',
    asset: 'outfits/maid-classic.png',
    default: true,
  },
  {
    id: 'maid-casual',
    label: 'Casual day outfit',
    asset: 'outfits/maid-casual.png',
  },
];

export const REM_ANIMATIONS: CharacterAnimationClip[] = STATES.map(state => ({
  id: `rem-${state}-loop`,
  state,
  asset: `animations/${state}.gif`,
  loop: true,
}));

export const REM_MANIFEST: CharacterManifest = {
  schemaVersion: CHARACTER_MANIFEST_SCHEMA_VERSION,
  id: REM_CHARACTER_ID,
  name: 'Rem',
  description:
    'A polite, warm assistant in a classic black-and-white maid outfit, with sky-blue hair.',
  systemPrompt: REM_SYSTEM_PROMPT,
  accentColor: DEFAULT_CHARACTER_ACCENT,
  expressions: REM_EXPRESSIONS,
  outfits: REM_OUTFITS,
  animations: REM_ANIMATIONS,
  behaviors: ['rem-idle-lines', 'rem-greeting'],
  createdAt: 0,
};

export const REM_PACK: CharacterPack = {
  manifest: REM_MANIFEST,
  source: 'builtin',
  folder: 'rem',
};
