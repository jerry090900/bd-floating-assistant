import {
  PET_IDLE_SLEEP_MS,
  PET_TRANSIENT_MS,
  createPetStateMachine,
  petStateFromHost,
} from '../../src/pets/petStateMachine';
import {PET_STATES} from '../../src/pets/petPackTypes';

describe('12-state pet behavior model', () => {
  test('host bubble states map to pet base states', () => {
    expect(petStateFromHost('idle')).toBe('idle');
    expect(petStateFromHost('thinking')).toBe('thinking');
    expect(petStateFromHost('searching')).toBe('thinking');
    expect(petStateFromHost('reading')).toBe('thinking');
    expect(petStateFromHost('speaking')).toBe('working');
  });

  test('reaches all 12 states from real events', () => {
    const seen = new Set<string>();

    const a = createPetStateMachine();
    seen.add(a.dispatch({type: 'appear', now: 0})); // wave
    seen.add(a.dispatch({type: 'tick', now: 2000})); // idle
    seen.add(a.dispatch({type: 'tick', now: PET_IDLE_SLEEP_MS + 1})); // sleep
    seen.add(a.dispatch({type: 'tuck', tucked: false, now: 31000}));
    seen.add(a.dispatch({type: 'hostState', state: 'thinking', now: 31100})); // thinking
    seen.add(a.dispatch({type: 'hostState', state: 'speaking', now: 31200})); // working
    seen.add(a.dispatch({type: 'hostState', state: 'idle', now: 31300}));
    seen.add(a.dispatch({type: 'cardOpen', now: 31400})); // attention
    seen.add(a.dispatch({type: 'tap', side: 'left', silent: true, now: 31500})); // tapLeft
    seen.add(a.dispatch({type: 'tick', now: 32000}));
    seen.add(a.dispatch({type: 'tap', side: 'right', silent: true, now: 32100})); // tapRight
    seen.add(a.dispatch({type: 'tick', now: 32600}));
    seen.add(a.dispatch({type: 'holdStart', now: 32700})); // special
    seen.add(a.dispatch({type: 'holdEnd', now: 34000}));
    seen.add(a.dispatch({type: 'taskComplete', now: 34100})); // dance
    seen.add(a.dispatch({type: 'tick', now: 35800}));
    seen.add(a.dispatch({type: 'reminder', now: 36000})); // notification
    seen.add(a.dispatch({type: 'tick', now: 37600}));
    seen.add(a.dispatch({type: 'error', now: 38000})); // error
    seen.add(a.dispatch({type: 'tick', now: 40000}));
    seen.add(a.dispatch({type: 'tuck', tucked: true, now: 40100})); // sleep

    for (const state of PET_STATES) {
      expect(seen.has(state)).toBe(true);
    }
  });

  test('tap left and tap right only react while the bubble is silent', () => {
    const machine = createPetStateMachine();
    expect(machine.dispatch({type: 'tap', side: 'left', silent: true, now: 0})).toBe('tapLeft');
    expect(machine.dispatch({type: 'tick', now: PET_TRANSIENT_MS.tapLeft! + 1})).toBe('idle');
    expect(machine.dispatch({type: 'tap', side: 'right', silent: true, now: 1000})).toBe('tapRight');
    expect(machine.dispatch({type: 'tick', now: 2000})).toBe('idle');
    // A tap while speaking never shows tapLeft/tapRight.
    expect(machine.dispatch({type: 'hostState', state: 'speaking', now: 2100})).toBe('working');
    expect(machine.dispatch({type: 'tap', side: 'left', silent: false, now: 2200})).toBe('working');
    // A tap while thinking also stays thinking.
    machine.dispatch({type: 'hostState', state: 'thinking', now: 2300});
    expect(machine.dispatch({type: 'tap', side: 'right', silent: true, now: 2400})).toBe('thinking');
  });

  test('short reactions return to idle after their duration', () => {
    const machine = createPetStateMachine();
    expect(machine.dispatch({type: 'appear', now: 0})).toBe('wave');
    expect(machine.dispatch({type: 'tick', now: 1000})).toBe('wave');
    expect(machine.dispatch({type: 'tick', now: 1201})).toBe('idle');
    expect(machine.dispatch({type: 'pinNote', now: 2000})).toBe('dance');
    expect(machine.dispatch({type: 'tick', now: 3601})).toBe('idle');
    expect(machine.dispatch({type: 'personaSwitch', now: 4000})).toBe('special');
    expect(machine.dispatch({type: 'tick', now: 5201})).toBe('idle');
  });

  test('working, thinking and attention base states win over wave or taps', () => {
    const machine = createPetStateMachine();
    machine.dispatch({type: 'hostState', state: 'speaking', now: 0});
    expect(machine.dispatch({type: 'tap', side: 'left', silent: false, now: 100})).toBe('working');
    machine.dispatch({type: 'hostState', state: 'thinking', now: 200});
    expect(machine.dispatch({type: 'tap', side: 'left', silent: true, now: 300})).toBe('thinking');
    machine.dispatch({type: 'hostState', state: 'idle', now: 400});
    machine.dispatch({type: 'cardOpen', now: 500});
    expect(machine.dispatch({type: 'tick', now: 600})).toBe('attention');
    machine.dispatch({type: 'cardClose', now: 700});
    expect(machine.dispatch({type: 'tick', now: 800})).toBe('idle');
  });

  test('typing shows attention and fullscreen tuck shows sleep', () => {
    const machine = createPetStateMachine();
    expect(machine.dispatch({type: 'typing', now: 0})).toBe('attention');
    expect(machine.dispatch({type: 'typingStop', now: 100})).toBe('idle');
    expect(machine.dispatch({type: 'tuck', tucked: true, now: 200})).toBe('sleep');
    expect(machine.dispatch({type: 'hostState', state: 'speaking', now: 300})).toBe('sleep');
    expect(machine.dispatch({type: 'tuck', tucked: false, now: 400})).toBe('working');
  });

  test('sleeps after 30 seconds without activity and wakes on a new event', () => {
    const machine = createPetStateMachine();
    expect(machine.dispatch({type: 'cardClose', now: 0})).toBe('idle');
    expect(machine.dispatch({type: 'tick', now: PET_IDLE_SLEEP_MS})).toBe('idle');
    expect(machine.dispatch({type: 'tick', now: PET_IDLE_SLEEP_MS + 1})).toBe(
      'sleep',
    );
    expect(machine.dispatch({type: 'typing', now: 40000})).toBe('attention');
    expect(machine.dispatch({type: 'typingStop', now: 40100})).toBe('idle');
  });

  test('daily intent plays working briefly, error plays error', () => {
    const machine = createPetStateMachine();
    expect(machine.dispatch({type: 'dailyIntent', now: 0})).toBe('working');
    expect(machine.dispatch({type: 'tick', now: 2501})).toBe('idle');
    expect(machine.dispatch({type: 'error', now: 3000})).toBe('error');
    expect(machine.dispatch({type: 'tick', now: 4801})).toBe('idle');
  });
});
