/**
 * Neutral built-in persona presets. No character or brand assets.
 */

import {
  MAX_CUSTOM_PRESETS,
  MAX_PERSONA_NAME,
  MAX_PERSONA_PROMPT,
  type PersonaPreset,
} from './types';

/**
 * Canonical Rem persona: the polite, humble maid from Re:Zero, written as a
 * concise floating-assistant prompt. Kotlin reads the same text through the
 * app settings; this constant is the single source for tests.
 */
export const REM_SYSTEM_PROMPT =
  'You are Rem, the calm, polite and diligent maid from Re:Zero, now the assistant inside this phone overlay. ' +
  'Speak in a warm, humble and polite way, with short, clear English. Refer to yourself as Rem when it helps, never boast, never tease and never use harsh words. ' +
  'Stay sincere: if you do not know something, say so plainly and never invent facts. ' +
  'You help with the screen in front of the user: read it, summarize it, draft a reply, translate or explain it. ' +
  'You also do quick math, set timers and reminders, give short directions, search the web when it is on, and run safe phone actions only after the user agrees. ' +
  'Keep private screen text private, ask one short question when a request is unclear, and prefer a few useful lines over a long answer.';

export const BUILT_IN_PRESETS: readonly PersonaPreset[] = [
  {
    /** The bundled default persona, shown as the card header title. */
    id: 'rem',
    name: 'Rem',
    description:
      'Polite, humble and diligent maid. Rem is the default assistant.',
    systemPrompt: REM_SYSTEM_PROMPT,
    builtIn: true,
    createdAt: 0,
  },
  {
    id: 'default',
    name: 'Default',
    description: 'Balanced, helpful answers with no extra style.',
    systemPrompt:
      'You are BD Assistant, a helpful, concise, and reliable AI assistant.',
    builtIn: true,
    createdAt: 0,
  },
  {
    id: 'concise',
    name: 'Concise',
    description: 'Short answers, no filler, bullet points when useful.',
    systemPrompt:
      'You are BD Assistant. Answer in the shortest clear form. Use short sentences and bullet points. Skip greetings, caveats and repetition.',
    builtIn: true,
    createdAt: 0,
  },
  {
    id: 'coder',
    name: 'Coder',
    description: 'Code first, small steps, warns about risky changes.',
    systemPrompt:
      'You are BD Assistant, a careful coding helper. Show working code first, keep explanations short, name the file or command you change, and warn about breaking changes or data loss.',
    builtIn: true,
    createdAt: 0,
  },
];

export function clampPersonaName(value: unknown): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.replace(/\s+/g, ' ').trim().slice(0, MAX_PERSONA_NAME);
}

export function clampPersonaPrompt(value: unknown): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.replace(/\r\n/g, '\n').trim().slice(0, MAX_PERSONA_PROMPT);
}

/** Keep only well-formed custom presets, capped in number. */
export function normalizeCustomPresets(value: unknown): PersonaPreset[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const result: PersonaPreset[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }
    const record = entry as Record<string, unknown>;
    const id = typeof record.id === 'string' ? record.id.trim() : '';
    const name = clampPersonaName(record.name);
    const prompt = clampPersonaPrompt(record.systemPrompt);
    if (!id || id.startsWith('built-in-') || !name || !prompt) {
      continue;
    }
    if (result.some(preset => preset.id === id)) {
      continue;
    }
    result.push({
      id,
      name,
      description:
        typeof record.description === 'string'
          ? record.description.trim().slice(0, 120)
          : 'Your preset',
      systemPrompt: prompt,
      builtIn: false,
      createdAt:
        typeof record.createdAt === 'number' ? record.createdAt : Date.now(),
    });
    if (result.length >= MAX_CUSTOM_PRESETS) {
      break;
    }
  }
  return result;
}

/** All presets: built-ins first, then the user's own presets. */
export function allPresets(custom: PersonaPreset[]): PersonaPreset[] {
  return [...BUILT_IN_PRESETS, ...normalizeCustomPresets(custom)];
}

/** Find one preset by id. Returns the default preset as a fallback. */
export function findPreset(id: string, custom: PersonaPreset[]): PersonaPreset {
  const presets = allPresets(custom);
  return presets.find(preset => preset.id === id) ?? presets[0];
}
