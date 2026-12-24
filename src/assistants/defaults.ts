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

/** Header title of the chat card while Rem is the active assistant. */
export const DEFAULT_ASSISTANT_HEADER = ASSISTANT_DEFAULT_NAME;
