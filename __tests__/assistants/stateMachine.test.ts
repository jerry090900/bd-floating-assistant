import {
  ASSISTANT_TRANSIENT_MS,
  assistantStateFromHost,
  createAssistantStateMachine,
} from '../../src/assistants/stateMachine';
import {ASSISTANT_STATES} from '../../src/assistants/types';

describe('12-state assistant transitions', () => {
  test('covers all twelve states', () => {
    expect([...ASSISTANT_STATES]).toEqual([
      'idle',
      'thinking',
      'working',
      'attention',
      'notification',
      'dance',
      'wave',
      'special',
      'tapLeft',
      'tapRight',
      'sleep',
      'error',
    ]);
  });

  test('appears with a wave, then rests', () => {
    const machine = createAssistantStateMachine();
    expect(machine.dispatch({type: 'appear', now: 0})).toBe('wave');
    expect(machine.dispatch({type: 'tick', now: 1000})).toBe('wave');
    expect(machine.dispatch({type: 'tick', now: 1300})).toBe('idle');
  });

  test('thinking and speaking follow the host, and beat a reaction', () => {
    const machine = createAssistantStateMachine();
    expect(machine.dispatch({type: 'hostState', state: 'thinking', now: 10})).toBe(
      'thinking',
    );
    expect(machine.dispatch({type: 'hostState', state: 'searching', now: 20})).toBe(
      'thinking',
    );
    expect(machine.dispatch({type: 'hostState', state: 'reading', now: 30})).toBe(
      'thinking',
    );
    expect(machine.dispatch({type: 'hostState', state: 'speaking', now: 40})).toBe(
      'working',
    );
    // A reaction never hides active work.
    expect(machine.dispatch({type: 'error', now: 50})).toBe('working');
    expect(machine.dispatch({type: 'hostState', state: 'idle', now: 60})).toBe('error');
    expect(assistantStateFromHost('speaking')).toBe('working');
    expect(assistantStateFromHost('idle')).toBe('idle');
  });

  test('the open card and typing show attention', () => {
    const machine = createAssistantStateMachine();
    expect(machine.dispatch({type: 'cardOpen', now: 100})).toBe('attention');
    expect(machine.dispatch({type: 'cardClose', now: 200})).toBe('idle');
    expect(machine.dispatch({type: 'typing', now: 300})).toBe('attention');
    expect(machine.dispatch({type: 'typingStop', now: 400})).toBe('idle');
  });

  test('taps pick the left and right sheet while silent', () => {
    const machine = createAssistantStateMachine();
    expect(machine.dispatch({type: 'tap', side: 'left', silent: true, now: 100})).toBe(
      'tapLeft',
    );
    expect(machine.dispatch({type: 'tap', side: 'right', silent: true, now: 600})).toBe(
      'tapRight',
    );
    expect(
      machine.dispatch({type: 'tap', side: 'left', silent: false, now: 1100}),
    ).toBe('idle');
  });

  test('hold, persona switch, task, note and reminder reactions', () => {
    const machine = createAssistantStateMachine();
    expect(machine.dispatch({type: 'holdStart', now: 0})).toBe('special');
    expect(machine.dispatch({type: 'holdEnd', now: 1300})).toBe('idle');
    expect(machine.dispatch({type: 'personaSwitch', now: 1400})).toBe('special');
    expect(machine.dispatch({type: 'taskComplete', now: 2700})).toBe('dance');
    expect(machine.dispatch({type: 'pinNote', now: 4400})).toBe('dance');
    expect(machine.dispatch({type: 'reminder', now: 6100})).toBe('notification');
    expect(machine.dispatch({type: 'dailyIntent', now: 7700})).toBe('working');
  });

  test('tuck, hide and the 30 s idle timer show sleep', () => {
    const machine = createAssistantStateMachine();
    expect(machine.dispatch({type: 'cardOpen', now: 100})).toBe('attention');
    expect(machine.dispatch({type: 'tuck', tucked: true, now: 200})).toBe('sleep');
    expect(machine.dispatch({type: 'tuck', tucked: false, now: 300})).toBe('attention');
    // The open card keeps attention; it hides the idle timer.
    expect(machine.dispatch({type: 'tick', now: 300 + 31_000})).toBe('attention');
    expect(machine.dispatch({type: 'cardClose', now: 300})).toBe('idle');
    expect(machine.dispatch({type: 'tick', now: 300 + 31_000})).toBe('sleep');
    const hidden = createAssistantStateMachine();
    expect(hidden.dispatch({type: 'hidden', hidden: true, now: 0})).toBe('sleep');
  });

  test('every reaction has a short duration', () => {
    const reactions = [
      'wave',
      'tapLeft',
      'tapRight',
      'dance',
      'special',
      'notification',
      'working',
      'error',
    ] as const;
    for (const state of reactions) {
      const duration = ASSISTANT_TRANSIENT_MS[state];
      expect(typeof duration).toBe('number');
      expect(duration).toBeGreaterThan(0);
    }
  });
});
