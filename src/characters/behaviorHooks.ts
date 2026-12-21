/**
 * Pluggable behaviour hooks.
 *
 * A hook sees every character event and may return a short line, an
 * expression or an outfit. Hooks never change the state machine, so an
 * experimental behaviour can be added (or removed) without touching core
 * code.
 */

import type { CharacterEvent, CharacterState } from './types';

export interface BehaviorHookEvent {
  type: CharacterEvent;
  state: CharacterState;
  previousState: CharacterState;
  now: number;
  /** The user's remembered name, when available. */
  userName?: string;
}

export interface BehaviorHookResult {
  line?: string;
  expressionId?: string;
  outfitId?: string;
}

export interface ICharacterBehaviorHook {
  readonly id: string;
  readonly label?: string;
  onEvent(event: BehaviorHookEvent): BehaviorHookResult | null;
}

export class BehaviorHookRegistry {
  private readonly hooks = new Map<string, ICharacterBehaviorHook>();

  register(
    hook: ICharacterBehaviorHook,
    options?: { replace?: boolean },
  ): boolean {
    const id = hook.id.trim();
    if (!id) {
      return false;
    }
    if (this.hooks.has(id) && !options?.replace) {
      return false;
    }
    this.hooks.set(id, { ...hook, id });
    return true;
  }

  unregister(id: string): boolean {
    return this.hooks.delete(id);
  }

  has(id: string): boolean {
    return this.hooks.has(id);
  }

  list(): ICharacterBehaviorHook[] {
    return Array.from(this.hooks.values());
  }

  /** Run every hook and merge the answers. First non-empty line wins. */
  run(event: BehaviorHookEvent): BehaviorHookResult | null {
    let merged: BehaviorHookResult | null = null;
    for (const hook of this.hooks.values()) {
      let result: BehaviorHookResult | null = null;
      try {
        result = hook.onEvent(event);
      } catch {
        result = null;
      }
      if (!result) {
        continue;
      }
      merged = merged ?? {};
      if (!merged.line && result.line) {
        merged.line = result.line;
      }
      if (!merged.expressionId && result.expressionId) {
        merged.expressionId = result.expressionId;
      }
      if (!merged.outfitId && result.outfitId) {
        merged.outfitId = result.outfitId;
      }
    }
    return merged;
  }
}

/** Says a warm hello when the user starts a new ask. */
export const remGreetingHook: ICharacterBehaviorHook = {
  id: 'rem-greeting',
  label: 'Greets the user on a new ask',
  onEvent(event) {
    if (event.type !== 'ask') {
      return null;
    }
    const name = event.userName?.trim();
    return { line: name ? `Yes, ${name}?` : 'Yes? I am here.' };
  },
};

/** Small idle lines for boredom and sleep. */
export const remIdleLinesHook: ICharacterBehaviorHook = {
  id: 'rem-idle-lines',
  label: 'Says a small line when bored or asleep',
  onEvent(event) {
    if (event.type !== 'idle-tick') {
      return null;
    }
    if (event.state === 'bored') {
      return { line: 'It is quiet… Do you need anything?' };
    }
    if (event.state === 'sleeping') {
      return { line: 'Zzz…' };
    }
    return null;
  },
};

export const BUILT_IN_HOOKS: readonly ICharacterBehaviorHook[] = [
  remGreetingHook,
  remIdleLinesHook,
];

export function createHookRegistry(
  hooks: readonly ICharacterBehaviorHook[] = BUILT_IN_HOOKS,
): BehaviorHookRegistry {
  const registry = new BehaviorHookRegistry();
  for (const hook of hooks) {
    registry.register(hook);
  }
  return registry;
}
