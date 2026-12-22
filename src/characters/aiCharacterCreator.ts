/**
 * AI Character Creator: turn a few answers into a complete pack manifest.
 *
 * The result passes `validateCharacterManifest`, so the app can write it to
 * `manifest.json` next to the user's expression, outfit and animation files.
 */

import { validateCharacterManifest } from './packImporter';
import {
  CHARACTER_MANIFEST_SCHEMA_VERSION,
  DEFAULT_CHARACTER_ACCENT,
  MAX_CHARACTER_DESCRIPTION,
  MAX_CHARACTER_NAME,
  toCharacterId,
  type CharacterAnimationClip,
  type CharacterExpression,
  type CharacterManifest,
  type CharacterState,
} from './types';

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

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export interface AiCharacterDraft {
  name: string;
  /** A few words about the personality, for example `kind, curious, calm`. */
  vibe?: string;
  /** How the character speaks, for example `short polite English`. */
  speakingStyle?: string;
  accentColor?: string;
  author?: string;
}

export interface PackFilePlan {
  path: string;
  role: 'manifest' | 'expression' | 'outfit' | 'animation';
}

function clean(value: unknown, limit: number): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.replace(/\s+/g, ' ').trim().slice(0, limit);
}

/** Build a ready-to-save manifest for a new character. */
export function buildCharacterManifest(
  draft: AiCharacterDraft,
  now = Date.now(),
): CharacterManifest {
  const name = clean(draft?.name, MAX_CHARACTER_NAME);
  if (!name) {
    throw new Error('A character name is needed.');
  }
  const vibe = clean(draft.vibe, 120) || 'kind, curious and helpful';
  const style = clean(draft.speakingStyle, 80) || 'simple, polite English';
  const accent = clean(draft.accentColor, 7);
  const id = `custom-${toCharacterId(name)}`;
  const description = clean(`${name} is ${vibe}.`, MAX_CHARACTER_DESCRIPTION);
  const systemPrompt = [
    `You are ${name}, a friendly anime assistant who lives in the user's phone.`,
    `Your personality: ${vibe}.`,
    `You speak in ${style}.`,
    'You keep answers short unless the user asks for more.',
    'You are always wholesome and safe: no rude, scary, or adult content.',
    'You say clearly when you are not sure.',
  ].join(' ');

  const expressions: CharacterExpression[] = STATES.map(state => ({
    id: `${id}-${state}`,
    label: state,
    asset: `expressions/${state}.gif`,
    state,
  }));
  const animations: CharacterAnimationClip[] = STATES.map(state => ({
    id: `${id}-${state}-loop`,
    state,
    asset: `animations/${state}.gif`,
    loop: true,
  }));
  const manifest: CharacterManifest = {
    schemaVersion: CHARACTER_MANIFEST_SCHEMA_VERSION,
    id,
    name,
    description,
    systemPrompt,
    accentColor: HEX_COLOR.test(accent)
      ? accent.toUpperCase()
      : DEFAULT_CHARACTER_ACCENT,
    expressions,
    animations,
    outfits: [
      {
        id: 'default',
        label: 'Default outfit',
        asset: 'outfits/default.png',
        default: true,
      },
    ],
    behaviors: ['rem-greeting'],
    createdAt: now,
  };
  const author = clean(draft.author, 40);
  if (author) {
    manifest.author = author;
  }
  const check = validateCharacterManifest(manifest);
  if (!check.ok) {
    throw new Error(check.errors.join(' '));
  }
  return check.manifest;
}

/** Manifest JSON text, ready to write to `manifest.json`. */
export function buildCharacterManifestJson(
  draft: AiCharacterDraft,
  now = Date.now(),
): string {
  return `${JSON.stringify(buildCharacterManifest(draft, now), null, 2)}\n`;
}

/** Every file the pack folder needs, so the app can show a checklist. */
export function packFilePlan(manifest: CharacterManifest): PackFilePlan[] {
  const plan: PackFilePlan[] = [{ path: 'manifest.json', role: 'manifest' }];
  for (const expression of manifest.expressions) {
    plan.push({ path: expression.asset, role: 'expression' });
  }
  for (const outfit of manifest.outfits) {
    plan.push({ path: outfit.asset, role: 'outfit' });
  }
  for (const clip of manifest.animations) {
    plan.push({ path: clip.asset, role: 'animation' });
  }
  return plan;
}
