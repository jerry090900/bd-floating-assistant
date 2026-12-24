/**
 * Rem is the bundled default assistant character.
 *
 * The 12 sprite sheets and `pack.json` ship in
 * `android/app/src/main/assets/assistants/rem/`. On the first launch Kotlin
 * (`AssistantPackManager`) copies that folder into `filesDir/assistants/rem/`,
 * so the overlay can show Rem without a download.
 */

import {ASSISTANT_DEFAULT_ID, ASSISTANT_DEFAULT_NAME} from './types';

export interface DefaultAssistant {
  id: string;
  name: string;
  /** One line for the Studio hero card. */
  tagline: string;
  /** Sheet frame size of the bundled pack, in pixels. */
  framePx: number;
  fps: number;
}

export const DEFAULT_ASSISTANT: DefaultAssistant = {
  id: ASSISTANT_DEFAULT_ID,
  name: ASSISTANT_DEFAULT_NAME,
  tagline: 'Rem — warm, polite and ready in one tap.',
  framePx: 256,
  fps: 6,
};

/** Second built-in pack. Optional: the user switches to it in My Assistants. */
export const OPTIONAL_ASSISTANT_ID = 'bd-mini';

export interface BuiltInAssistant {
  id: string;
  name: string;
  /** True when the pack is installed but not the fresh-install default. */
  optional: boolean;
  tagline: string;
}

/**
 * Built-in packs that ship inside the APK. Rem is the default; BD Mini stays
 * selectable in My Assistants. Kotlin mirrors this list in
 * `AssistantPackManager` (`ensureBundledRem` + `ensureBundledBdMini`).
 */
export const BUILT_IN_ASSISTANTS: readonly BuiltInAssistant[] = [
  {
    id: ASSISTANT_DEFAULT_ID,
    name: ASSISTANT_DEFAULT_NAME,
    optional: false,
    tagline: '12 animated states at 6 fps.',
  },
  {
    id: OPTIONAL_ASSISTANT_ID,
    name: 'BD Mini',
    optional: true,
    tagline: 'The small built-in helper. Optional.',
  },
];

export function isBuiltInAssistant(id: string): boolean {
  return BUILT_IN_ASSISTANTS.some(entry => entry.id === id);
}

/** Optional built-in packs: installed, but never the fresh-install default. */
export function optionalBuiltInAssistants(): BuiltInAssistant[] {
  return BUILT_IN_ASSISTANTS.filter(entry => entry.optional);
}

/** Header title of the chat card while Rem is the active assistant. */
export const DEFAULT_ASSISTANT_HEADER = ASSISTANT_DEFAULT_NAME;
