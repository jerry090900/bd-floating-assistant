/**
 * The 12-state assistant behavior model (Rem sprite engine).
 *
 * Kotlin mirrors the same rules in `FloatingAssistantService` so the overlay
 * and the app screen agree on what the assistant shows:
 *   idle          ready / resting
 *   thinking      prompt thinking, web search or screen reading
 *   working       speaking TTS or executing a daily intent
 *   attention     expanded chat card open or user typing
 *   notification  new reply arrived or reminder triggered
 *   dance         task completed or reply pinned to notes
 *   wave          assistant first appears on screen
 *   special       long-press gesture or persona switched
 *   tapLeft       single tap on the left half (when silent)
 *   tapRight      single tap on the right half (when silent)
 *   sleep         fullscreen tuck or idle over 30 s
 *   error         network / provider / action error
 *
 * Pure TypeScript so Jest can prove every transition.
 */

import type { AssistantState } from './types';

export const ASSISTANT_IDLE_SLEEP_MS = 30_000;

/** How long a short reaction stays on screen before the base state returns. */
export const ASSISTANT_TRANSIENT_MS: Partial<Record<AssistantState, number>> = {
  wave: 1200,
  tapLeft: 400,
  tapRight: 400,
  dance: 1600,
  special: 1200,
  notification: 1500,
  working: 2500,
  error: 1800,
};

export type AssistantHostState =
  | 'idle'
  | 'thinking'
  | 'speaking'
  | 'searching'
  | 'reading';

export type AssistantEvent =
  | { type: 'appear'; now: number }
  | { type: 'hostState'; state: AssistantHostState; now: number }
  | { type: 'cardOpen'; now: number }
  | { type: 'cardClose'; now: number }
  | { type: 'typing'; now: number }
  | { type: 'typingStop'; now: number }
  | { type: 'tap'; side: 'left' | 'right'; silent: boolean; now: number }
  | { type: 'holdStart'; now: number }
  | { type: 'holdEnd'; now: number }
  | { type: 'personaSwitch'; now: number }
  | { type: 'taskComplete'; now: number }
  | { type: 'pinNote'; now: number }
  | { type: 'reminder'; now: number }
  | { type: 'dailyIntent'; now: number }
  | { type: 'error'; now: number }
  | { type: 'tuck'; tucked: boolean; now: number }
  | { type: 'hidden'; hidden: boolean; now: number }
  | { type: 'tick'; now: number };

export interface AssistantSnapshot {
  state: AssistantState;
  hostState: AssistantHostState;
  cardOpen: boolean;
  typing: boolean;
  tucked: boolean;
  hidden: boolean;
  lastActiveAt: number;
  transient: { state: AssistantState; until: number } | null;
}

export interface AssistantStateMachine {
  getState(): AssistantState;
  getSnapshot(): AssistantSnapshot;
  dispatch(event: AssistantEvent): AssistantState;
}

/** Map the host bubble state to a base assistant state. */
export function assistantStateFromHost(host: AssistantHostState): AssistantState {
  switch (host) {
    case 'thinking':
    case 'searching':
    case 'reading':
      return 'thinking';
    case 'speaking':
      return 'working';
    default:
      return 'idle';
  }
}

function baseState(snapshot: AssistantSnapshot, now: number): AssistantState {
  if (snapshot.tucked || snapshot.hidden) {
    return 'sleep';
  }
  const host = assistantStateFromHost(snapshot.hostState);
  if (host !== 'idle') {
    return host;
  }
  if (snapshot.cardOpen || snapshot.typing) {
    return 'attention';
  }
  if (now - snapshot.lastActiveAt > ASSISTANT_IDLE_SLEEP_MS) {
    return 'sleep';
  }
  return 'idle';
}

function resolveState(snapshot: AssistantSnapshot, now: number): AssistantState {
  const base = baseState(snapshot, now);
  const transient = snapshot.transient;
  if (!transient || now >= transient.until) {
    return base;
  }
  // Active work always wins over a short reaction.
  if (base === 'thinking' || base === 'working') {
    return base;
  }
  return transient.state;
}

function makeSnapshot(): AssistantSnapshot {
  return {
    state: 'idle',
    hostState: 'idle',
    cardOpen: false,
    typing: false,
    tucked: false,
    hidden: false,
    lastActiveAt: 0,
    transient: null,
  };
}

function applyTransient(
  snapshot: AssistantSnapshot,
  state: AssistantState,
  now: number,
): void {
  const duration = ASSISTANT_TRANSIENT_MS[state] ?? 1000;
  snapshot.transient = { state, until: now + duration };
}

/**
 * Create a small synchronous state machine. Every event carries `now`
 * (milliseconds, same clock for all events) so tests need no timers.
 */
export function createAssistantStateMachine(): AssistantStateMachine {
  const snapshot = makeSnapshot();

  const dispatch = (event: AssistantEvent): AssistantState => {
    const now = event.now;
    if (snapshot.transient && now >= snapshot.transient.until) {
      snapshot.transient = null;
    }
    switch (event.type) {
      case 'appear':
        snapshot.lastActiveAt = now;
        applyTransient(snapshot, 'wave', now);
        break;
      case 'hostState':
        snapshot.hostState = event.state;
        snapshot.lastActiveAt = now;
        break;
      case 'cardOpen':
        snapshot.cardOpen = true;
        snapshot.typing = false;
        snapshot.lastActiveAt = now;
        break;
      case 'cardClose':
        snapshot.cardOpen = false;
        snapshot.typing = false;
        snapshot.lastActiveAt = now;
        break;
      case 'typing':
        snapshot.typing = true;
        snapshot.lastActiveAt = now;
        break;
      case 'typingStop':
        snapshot.typing = false;
        snapshot.lastActiveAt = now;
        break;
      case 'tap': {
        snapshot.lastActiveAt = now;
        const base = baseState(snapshot, now);
        if (
          event.silent &&
          (base === 'idle' || base === 'attention' || base === 'sleep')
        ) {
          applyTransient(
            snapshot,
            event.side === 'left' ? 'tapLeft' : 'tapRight',
            now,
          );
        }
        break;
      }
      case 'holdStart':
        snapshot.lastActiveAt = now;
        applyTransient(snapshot, 'special', now);
        break;
      case 'holdEnd':
        snapshot.lastActiveAt = now;
        break;
      case 'personaSwitch':
        snapshot.lastActiveAt = now;
        applyTransient(snapshot, 'special', now);
        break;
      case 'taskComplete':
      case 'pinNote':
        snapshot.lastActiveAt = now;
        applyTransient(snapshot, 'dance', now);
        break;
      case 'reminder':
        snapshot.lastActiveAt = now;
        applyTransient(snapshot, 'notification', now);
        break;
      case 'dailyIntent':
        snapshot.lastActiveAt = now;
        applyTransient(snapshot, 'working', now);
        break;
      case 'error':
        snapshot.lastActiveAt = now;
        applyTransient(snapshot, 'error', now);
        break;
      case 'tuck':
        snapshot.tucked = event.tucked;
        if (!event.tucked) {
          snapshot.lastActiveAt = now;
        }
        break;
      case 'hidden':
        snapshot.hidden = event.hidden;
        if (!event.hidden) {
          snapshot.lastActiveAt = now;
        }
        break;
      default:
        break;
    }
    if (snapshot.transient && now >= snapshot.transient.until) {
      snapshot.transient = null;
    }
    snapshot.state = resolveState(snapshot, now);
    return snapshot.state;
  };

  return {
    getState(): AssistantState {
      return snapshot.state;
    },
    getSnapshot(): AssistantSnapshot {
      return {
        ...snapshot,
        transient: snapshot.transient ? { ...snapshot.transient } : null,
      };
    },
    dispatch,
  };
}
