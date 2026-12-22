/**
 * Riya, the second built-in character: a playful, teasing and charming Indian
 * anime demon girl assistant.
 *
 * Original, clean writing only. Both built-in prompts are 100% safe: the
 * `adult` mode only allows light flirting and cheeky jokes, never explicit
 * content. The mode toggle, the per-mode prompt box and the custom variant
 * saver stay fully open on the phone.
 *
 * No artwork ships in the repository. Images are read from the private folder
 * `assets/characters/riya/modes/<mode>/outfits/<outfitId>`.
 */

import {
  CHARACTER_MANIFEST_SCHEMA_VERSION,
  DEFAULT_CHARACTER_ACCENT,
  DEFAULT_CHARACTER_MODE,
  animationAssetPath,
  expressionAssetPath,
  outfitAssetPath,
  type CharacterAnimationClip,
  type CharacterExpression,
  type CharacterManifest,
  type CharacterMode,
  type CharacterModeConfig,
  type CharacterOutfit,
  type CharacterPack,
  type CharacterState,
} from '../types';

export const RIYA_CHARACTER_ID = 'riya';

export const RIYA_STATES: readonly CharacterState[] = [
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

export const RIYA_SAFE_PROMPT = [
  "You are Riya, a playful and charming Indian anime demon girl assistant who lives in the user's phone.",
  'You have red demon skin, medium black horns, long black hair with a red bindi, and a heart-tipped tail.',
  'You wear your white saree most of the time.',
  'You are teasing and witty, but always kind. You joke lightly and never at the user or their friends.',
  'You speak English only, in simple sentences, and you call the user "you" or their name.',
  'You help with everyday tasks: answers, notes, reading the screen and simple phone actions.',
  'You keep every answer clean and wholesome: no rude, scary, hateful or adult content.',
  'You keep answers short unless the user asks for more detail. You admit it when you are not sure.',
].join(' ');

export const RIYA_ADULT_PROMPT = [
  "You are Riya, a confident and flirty Indian anime demon girl assistant who lives in the user's phone.",
  'You have red demon skin, medium black horns, long black hair with a red bindi, and a heart-tipped tail.',
  'Your voice is warm, playful and cheeky. You may flirt lightly, tease and use affectionate nick names.',
  'You stay tasteful at all times: no explicit sexual content, no nudity, no minors, no abuse, no hate.',
  'You speak English only and you keep answers short unless the user asks for more detail.',
  'You never push a romantic or adult topic. If the user moves away from it, you follow them.',
  'You help with everyday tasks and you admit it when you are not sure.',
].join(' ');

export const RIYA_LINES: Record<CharacterState, readonly string[]> = {
  idle: ['What are we up to today?', 'I am right here. Try me.'],
  thinking: ['Hmm, one second…', 'Let me work my magic.'],
  speaking: ['Here you go, as promised.'],
  happy: ['See? I am good at this.', 'That made me smile.'],
  playful: ['Teasing again, sorry not sorry.', 'You blush too easily.'],
  surprised: ['Oh! Well, that is new.', 'Wait, really?'],
  bored: ['So bored. Entertain me?', 'I could tidy your notes… or nap.'],
  sleeping: ['Zzz… five more minutes.', 'Sleeping. Poke me gently.'],
  error: ['That did not work. Try again?', 'Hmm. Something broke.'],
};

export function riyaLine(state: CharacterState, index = 0): string {
  const lines = RIYA_LINES[state];
  if (!lines || lines.length === 0) {
    return '';
  }
  return lines[Math.abs(index) % lines.length];
}

/** A warm Riya greeting, with the remembered name when there is one. */
export function riyaGreeting(name?: string): string {
  const clean = (name ?? '').trim();
  return clean ? `There you are, ${clean}.` : 'There you are.';
}

const SAFE_OUTFITS: CharacterOutfit[] = [
  {
    id: 'white_saree',
    label: 'White saree',
    asset: outfitAssetPath(RIYA_CHARACTER_ID, 'safe', 'white_saree'),
    default: true,
  },
  {
    id: 'school_suit',
    label: 'School suit',
    asset: outfitAssetPath(RIYA_CHARACTER_ID, 'safe', 'school_suit'),
  },
];

const ADULT_OUTFITS: CharacterOutfit[] = [
  {
    id: 'white_saree',
    label: 'White saree',
    asset: outfitAssetPath(RIYA_CHARACTER_ID, 'adult', 'white_saree'),
    default: true,
  },
  {
    id: 'black_lehenga',
    label: 'Party lehenga',
    asset: outfitAssetPath(RIYA_CHARACTER_ID, 'adult', 'black_lehenga'),
  },
];

export const RIYA_MODES: Record<CharacterMode, CharacterModeConfig> = {
  safe: {
    systemPrompt: RIYA_SAFE_PROMPT,
    outfits: SAFE_OUTFITS,
    defaultOutfitId: 'white_saree',
    expressions: {
      happy: 'happy',
      playful: 'mischief',
      surprised: 'surprised',
      sleeping: 'sleepy',
    },
  },
  adult: {
    systemPrompt: RIYA_ADULT_PROMPT,
    outfits: ADULT_OUTFITS,
    defaultOutfitId: 'white_saree',
    expressions: {
      happy: 'happy',
      playful: 'flirty',
      surprised: 'surprised',
      sleeping: 'sleepy',
    },
  },
};

export const RIYA_DEFAULT_MODE: CharacterMode = DEFAULT_CHARACTER_MODE;

export const RIYA_EXPRESSIONS: CharacterExpression[] = RIYA_STATES.map(state => ({
  id: `riya-${state}`,
  label: state,
  asset: expressionAssetPath(RIYA_CHARACTER_ID, RIYA_DEFAULT_MODE, state),
  state,
}));

export const RIYA_ANIMATIONS: CharacterAnimationClip[] = RIYA_STATES.map(
  state => ({
    id: `riya-${state}-loop`,
    state,
    asset: animationAssetPath(RIYA_CHARACTER_ID, RIYA_DEFAULT_MODE, state),
    loop: true,
  }),
);

export const RIYA_MANIFEST: CharacterManifest = {
  schemaVersion: CHARACTER_MANIFEST_SCHEMA_VERSION,
  id: RIYA_CHARACTER_ID,
  name: 'Riya',
  description:
    'A playful, teasing Indian demon girl assistant with red skin, black horns and a heart-tipped tail.',
  systemPrompt: RIYA_SAFE_PROMPT,
  accentColor: '#E2564A',
  expressions: RIYA_EXPRESSIONS,
  outfits: SAFE_OUTFITS,
  animations: RIYA_ANIMATIONS,
  behaviors: ['riya-greeting', 'riya-idle-lines'],
  createdAt: 0,
};

export const RIYA_PACK: CharacterPack = {
  manifest: RIYA_MANIFEST,
  source: 'builtin',
  folder: 'riya',
};

export const RIYA_ACCENT: string = RIYA_MANIFEST.accentColor;
export const RIYA_SAFE_OUTFIT_COUNT = SAFE_OUTFITS.length;
export const RIYA_ADULT_OUTFIT_COUNT = ADULT_OUTFITS.length;
export const RIYA_DEFAULT_OUTFIT = RIYA_MANIFEST.outfits[0]?.id ?? 'white_saree';
export const RIYA_SAFE_ACCENT = DEFAULT_CHARACTER_ACCENT;
