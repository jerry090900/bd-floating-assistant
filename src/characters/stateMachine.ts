/**
 * The character machine: Idle, Thinking, Speaking, Happy, Teasing (playful),
 * Surprised, Bored, Sleepy and Error. Pure and timer free: the caller passes
 * `now`.
 */

import type { CharacterEvent, CharacterState } from './types';

/** Idle for 45 s: a little bored. Idle for 2 min: asleep. */
export const BORED_AFTER_MS = 45_000;
export const SLEEP_AFTER_MS = 120_000;

const BUSY_STATES: readonly CharacterState[] = ['thinking', 'speaking'];

/** One state change, without timers. */
export function reduceCharacterState(
  current: CharacterState,
  event: CharacterEvent,
): CharacterState {
  switch (event) {
    case 'ask':
    case 'think':
      return 'thinking';
    case 'speak-start':
      return 'speaking';
    case 'speak-done':
    case 'reply-done':
    case 'action-done':
      return 'happy';
    case 'error':
      return 'error';
    case 'stop':
    case 'reset':
      return 'idle';
    case 'tap':
      // A sleeping character wakes up. An awake one plays.
      return current === 'sleeping' ? 'idle' : 'playful';
    case 'surprise':
      return 'surprised';
    case 'idle-tick':
      return current;
    default:
      return current;
  }
}

export type CharacterStateListener = (
  state: CharacterState,
  previous: CharacterState,
  event: CharacterEvent,
) => void;

/**
 * Holds the current state and the last activity time. Activity wakes the
 * character; a long idle time moves Awake -> Bored -> Sleeping.
 */
export class CharacterStateMachine {
  private current: CharacterState;
  private lastActivityAt: number;
  private readonly listeners = new Set<CharacterStateListener>();
  private readonly now: () => number;

  constructor(initial: CharacterState = 'idle', now?: () => number) {
    this.now = now ?? (() => Date.now());
    this.current = initial;
    this.lastActivityAt = this.now();
  }

  get state(): CharacterState {
    return this.current;
  }

  get lastActivityMs(): number {
    return this.lastActivityAt;
  }

  get isBusy(): boolean {
    return BUSY_STATES.includes(this.current);
  }

  subscribe(listener: CharacterStateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Apply one event. Returns the new state. */
  dispatch(event: CharacterEvent, now?: number): CharacterState {
    const at = now ?? this.now();
    const previous = this.current;
    const next = reduceCharacterState(previous, event);
    if (event !== 'idle-tick') {
      this.lastActivityAt = at;
    }
    this.current = next;
    if (next !== previous) {
      for (const listener of this.listeners) {
        listener(next, previous, event);
      }
    }
    return next;
  }

  /** Bored and Sleeping only happen when nothing else does. */
  idleTick(now?: number): CharacterState {
    const at = now ?? this.now();
    if (
      this.isBusy ||
      this.current === 'error' ||
      this.current === 'sleeping'
    ) {
      return this.current;
    }
    const idleMs = Math.max(0, at - this.lastActivityAt);
    const next: CharacterState =
      idleMs >= SLEEP_AFTER_MS
        ? 'sleeping'
        : idleMs >= BORED_AFTER_MS
        ? 'bored'
        : this.current === 'bored'
        ? 'idle'
        : this.current;
    return this.setIdleState(next, 'idle-tick');
  }

  private setIdleState(
    next: CharacterState,
    event: CharacterEvent,
  ): CharacterState {
    const previous = this.current;
    if (next !== previous) {
      this.current = next;
      for (const listener of this.listeners) {
        listener(next, previous, event);
      }
    }
    return this.current;
  }
}
