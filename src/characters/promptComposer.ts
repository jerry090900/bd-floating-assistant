/**
 * One place that builds the character system prompt for the provider.
 *
 * The result is: the mode prompt (built in and editable on the phone) and the
 * local user memory. A provider export never includes this text.
 */

import { MAX_CHARACTER_PROMPT, type CharacterMode } from './types';
import { userMemoryPromptLine, type UserMemory } from './userMemoryStore';

/** The clean floor that every mode keeps. */
export const SAFE_GUARD_LINE =
  'Keep every answer clean: no explicit sexual content, no nudity, no minors, no hate and no abuse.';

export const ADULT_GUARD_LINE =
  'Stay tasteful: light flirting only. No explicit sexual content, no nudity and no minors.';

export interface PromptComposeInput {
  /** Built-in or saved prompt for the mode. */
  basePrompt: string;
  mode: CharacterMode;
  /** On-device edit for this mode; empty means the built-in text. */
  override?: string;
  name?: string;
  memory?: UserMemory;
}

/** Trim, cap and remove control characters from a prompt. */
export function normalizeCharacterPrompt(value: unknown): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value
    // eslint-disable-next-line no-control-regex -- strip hidden control characters
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ')
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, MAX_CHARACTER_PROMPT);
}

/**
 * The final system prompt: chosen text, the mode guard and local memory.
 * The guard is always appended, so an edited adult prompt stays tasteful.
 */
export function composeCharacterPrompt(input: PromptComposeInput): string {
  const mode: CharacterMode = input.mode === 'adult' ? 'adult' : 'safe';
  const override = normalizeCharacterPrompt(input.override ?? '');
  const base = normalizeCharacterPrompt(input.basePrompt);
  const body = override || base;
  const parts: string[] = [];
  if (body) {
    parts.push(body);
  }
  parts.push(mode === 'adult' ? ADULT_GUARD_LINE : SAFE_GUARD_LINE);
  if (input.memory) {
    const memoryLine = userMemoryPromptLine(input.memory);
    if (memoryLine) {
      parts.push(memoryLine);
    }
  } else {
    const name = (input.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (name) {
      parts.push(`The user's name is ${name}.`);
    }
  }
  return parts.join('\n\n');
}

/** True when the user changed the built-in prompt for this mode. */
export function isCustomPrompt(
  basePrompt: string,
  override: string | undefined,
): boolean {
  const base = normalizeCharacterPrompt(basePrompt);
  const edit = normalizeCharacterPrompt(override ?? '');
  return edit.length > 0 && edit !== base;
}
