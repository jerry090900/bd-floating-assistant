import {
  BORED_AFTER_MS,
  CharacterStateMachine,
  SLEEP_AFTER_MS,
  reduceCharacterState,
} from '../../src/characters';

describe('8-state character machine', () => {
  test('assistant activity drives the main states', () => {
    expect(reduceCharacterState('idle', 'ask')).toBe('thinking');
    expect(reduceCharacterState('idle', 'think')).toBe('thinking');
    expect(reduceCharacterState('thinking', 'speak-start')).toBe('speaking');
    expect(reduceCharacterState('speaking', 'speak-done')).toBe('happy');
    expect(reduceCharacterState('thinking', 'reply-done')).toBe('happy');
    expect(reduceCharacterState('happy', 'action-done')).toBe('happy');
    expect(reduceCharacterState('thinking', 'error')).toBe('error');
    expect(reduceCharacterState('error', 'stop')).toBe('idle');
  });

  test('a tap plays, and a sleeping Rem wakes up', () => {
    expect(reduceCharacterState('idle', 'tap')).toBe('playful');
    expect(reduceCharacterState('happy', 'tap')).toBe('playful');
    expect(reduceCharacterState('sleeping', 'tap')).toBe('idle');
  });

  test('idle time moves Awake -> Bored -> Sleeping', () => {
    let now = 1_000;
    const machine = new CharacterStateMachine('idle', () => now);
    now += BORED_AFTER_MS - 1;
    expect(machine.idleTick(now)).toBe('idle');
    now += 2;
    expect(machine.idleTick(now)).toBe('bored');
    now += SLEEP_AFTER_MS;
    expect(machine.idleTick(now)).toBe('sleeping');
    // A tap wakes her again.
    expect(machine.dispatch('tap', now)).toBe('idle');
  });

  test('busy and error states never fall asleep', () => {
    let now = 5_000;
    const machine = new CharacterStateMachine('thinking', () => now);
    now += SLEEP_AFTER_MS * 2;
    expect(machine.idleTick(now)).toBe('thinking');
    machine.dispatch('error', now);
    expect(machine.idleTick(now)).toBe('error');
    expect(machine.isBusy).toBe(false);
  });

  test('activity resets the idle clock', () => {
    let now = 0;
    const machine = new CharacterStateMachine('idle', () => now);
    now = BORED_AFTER_MS + 1;
    expect(machine.idleTick(now)).toBe('bored');
    machine.dispatch('ask', now);
    expect(machine.state).toBe('thinking');
    machine.dispatch('reply-done', now);
    expect(machine.state).toBe('happy');
    // The clock restarted at the ask, so she is not bored yet.
    expect(machine.idleTick(now + 10)).toBe('happy');
  });

  test('subscribers hear real changes only', () => {
    const machine = new CharacterStateMachine('idle');
    const seen: string[] = [];
    const unsubscribe = machine.subscribe((next, previous) => {
      seen.push(`${previous}->${next}`);
    });
    machine.dispatch('ask');
    machine.dispatch('think');
    machine.dispatch('reply-done');
    unsubscribe();
    machine.dispatch('stop');
    expect(seen).toEqual(['idle->thinking', 'thinking->happy']);
  });
});
