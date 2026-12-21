/**
 * Glue between the assistant activity and the standalone character engine.
 *
 * The character engine stays pure; this file owns the timers, local storage
 * and the native event listeners. Rem moves Idle -> Thinking -> Speaking ->
 * Happy -> Bored -> Sleeping by herself, from real assistant activity.
 */

import {
  AnimatorRegistry,
  BehaviorHookRegistry,
  CharacterStateMachine,
  EMPTY_USER_MEMORY,
  addPreference,
  createHookRegistry,
  loadUserMemory,
  rememberName,
  remLine,
  saveUserMemory,
  userMemoryPromptLine,
  type CharacterEvent,
  type CharacterState,
  type CharacterStorage,
  type UserMemory,
} from '../characters';
import { addFloatingEventListener, FLOATING_EVENTS } from './bridge';
import { readStorageValue, writeStorageValue } from './storage';

/** What the assistant is doing, without any character detail. */
export type AssistantActivity =
  | 'idle'
  | 'thinking'
  | 'speaking'
  | 'reply'
  | 'error'
  | 'stopped';

/** Events for a change of activity. Pure and test friendly. */
export function characterEventsForActivity(
  previous: AssistantActivity,
  next: AssistantActivity,
): CharacterEvent[] {
  if (previous === next) {
    return [];
  }
  switch (next) {
    case 'thinking':
      return [previous === 'reply' ? 'ask' : 'think'];
    case 'speaking':
      return ['speak-start'];
    case 'reply':
      return previous === 'speaking' ? ['speak-done'] : ['reply-done'];
    case 'error':
      return ['error'];
    case 'stopped':
      return ['stop'];
    case 'idle':
      if (previous === 'speaking') {
        return ['speak-done'];
      }
      if (previous === 'thinking') {
        return ['stop'];
      }
      return [];
    default:
      return [];
  }
}

/** Native events -> assistant activity. */
export function activityForEvent(
  eventName: string,
  payload?: { playing?: boolean },
): AssistantActivity | null {
  switch (eventName) {
    case FLOATING_EVENTS.ask:
    case FLOATING_EVENTS.toggleSpeak:
    case FLOATING_EVENTS.stop:
      return 'thinking';
    case FLOATING_EVENTS.speechProgress:
      return payload?.playing ? 'speaking' : 'reply';
    case FLOATING_EVENTS.speechDone:
    case FLOATING_EVENTS.streamDone:
      return 'reply';
    case FLOATING_EVENTS.streamError:
    case FLOATING_EVENTS.speechError:
      return 'error';
    default:
      return null;
  }
}

export const IDLE_TICK_MS = 15_000;

export interface RemRuntimeOptions {
  storage?: CharacterStorage;
  now?: () => number;
  /** Idle timer step. Set 0 to turn the timer off (tests, previews). */
  idleTickMs?: number;
}

export interface RemRuntime {
  machine: CharacterStateMachine;
  hooks: BehaviorHookRegistry;
  animators: AnimatorRegistry;
  memory: UserMemory;
  /** Apply a new assistant activity. */
  setActivity(next: AssistantActivity): CharacterState;
  /** Wake Rem and show a playful reaction to a tap. */
  tap(): CharacterState;
  rememberName(name: string): Promise<UserMemory>;
  addPreference(preference: string): Promise<UserMemory>;
  /** Resolves when the saved local memory is loaded. */
  whenReady(): Promise<UserMemory>;
  /** Local memory, for the provider prompt only. */
  promptLine(): string;
  /** Current short line, for the pillow/card preview. */
  line(): string;
  dispose(): void;
}

const appStorage: CharacterStorage = {
  read: readStorageValue,
  write: writeStorageValue,
};

/**
 * Create Rem and load her local memory. The caller must call `dispose()`.
 */
export function createRemRuntime(options: RemRuntimeOptions = {}): RemRuntime {
  const storage = options.storage ?? appStorage;
  const now = options.now ?? (() => Date.now());
  const machine = new CharacterStateMachine('idle', now);
  const hooks = createHookRegistry();
  const animators = new AnimatorRegistry();
  let memory: UserMemory = { ...EMPTY_USER_MEMORY, preferences: [] };
  let activity: AssistantActivity = 'idle';
  let timer: ReturnType<typeof setInterval> | null = null;
  let disposed = false;

  const applyEvents = (events: CharacterEvent[]): CharacterState => {
    for (const event of events) {
      machine.dispatch(event, now());
    }
    return machine.state;
  };

  const tickMs = options.idleTickMs ?? IDLE_TICK_MS;
  if (tickMs > 0) {
    timer = setInterval(() => {
      if (!disposed) {
        machine.idleTick(now());
      }
    }, tickMs);
    // Do not keep a Node or Jest process alive for the timer.
    const maybeTimer = timer as unknown as { unref?: () => void };
    maybeTimer?.unref?.();
  }

  const ready = loadUserMemory(storage)
    .then(saved => {
      if (!disposed) {
        memory = saved;
      }
      return memory;
    })
    .catch(() => memory);

  return {
    machine,
    hooks,
    animators,
    get memory(): UserMemory {
      return memory;
    },
    setActivity(next: AssistantActivity): CharacterState {
      const events = characterEventsForActivity(activity, next);
      activity = next;
      return applyEvents(events);
    },
    tap(): CharacterState {
      return machine.dispatch('tap', now());
    },
    async rememberName(name: string): Promise<UserMemory> {
      memory = rememberName(memory, name, now());
      await saveUserMemory(storage, memory, now());
      return memory;
    },
    async addPreference(preference: string): Promise<UserMemory> {
      memory = addPreference(memory, preference);
      await saveUserMemory(storage, memory, now());
      return memory;
    },
    whenReady(): Promise<UserMemory> {
      return ready;
    },
    promptLine(): string {
      return userMemoryPromptLine(memory);
    },
    line(): string {
      return remLine(machine.state);
    },
    dispose(): void {
      disposed = true;
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    },
  };
}

/** Follow the native assistant events and forward them to Rem. */
export function watchAssistantActivity(runtime: RemRuntime): {
  remove(): void;
} {
  const events = [
    FLOATING_EVENTS.ask,
    FLOATING_EVENTS.toggleSpeak,
    FLOATING_EVENTS.stop,
    FLOATING_EVENTS.speechProgress,
    FLOATING_EVENTS.speechDone,
    FLOATING_EVENTS.speechError,
    FLOATING_EVENTS.streamDone,
    FLOATING_EVENTS.streamError,
  ];
  const subscriptions = events.map(name =>
    addFloatingEventListener<{ playing?: boolean }>(name, payload => {
      const next = activityForEvent(name, payload);
      if (next) {
        runtime.setActivity(next);
      }
    }),
  );
  return {
    remove(): void {
      subscriptions.forEach(subscription => subscription.remove());
    },
  };
}
