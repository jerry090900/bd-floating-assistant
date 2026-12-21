import {
  activityForEvent,
  characterEventsForActivity,
  createRemRuntime,
} from '../../src/floating/characterRuntime';
import { createMemoryCharacterStorage } from '../../src/characters';
import { FLOATING_EVENTS } from '../../src/floating/bridge';

describe('assistant activity drives Rem', () => {
  test('thinking, speaking, reply and error map to events', () => {
    expect(characterEventsForActivity('idle', 'thinking')).toEqual(['think']);
    expect(characterEventsForActivity('reply', 'thinking')).toEqual(['ask']);
    expect(characterEventsForActivity('thinking', 'speaking')).toEqual([
      'speak-start',
    ]);
    expect(characterEventsForActivity('speaking', 'reply')).toEqual([
      'speak-done',
    ]);
    expect(characterEventsForActivity('thinking', 'reply')).toEqual([
      'reply-done',
    ]);
    expect(characterEventsForActivity('reply', 'error')).toEqual(['error']);
    expect(characterEventsForActivity('thinking', 'stopped')).toEqual(['stop']);
    expect(characterEventsForActivity('idle', 'idle')).toEqual([]);
  });

  test('native events map to activity', () => {
    expect(activityForEvent(FLOATING_EVENTS.ask)).toBe('thinking');
    expect(
      activityForEvent(FLOATING_EVENTS.speechProgress, { playing: true }),
    ).toBe('speaking');
    expect(
      activityForEvent(FLOATING_EVENTS.speechProgress, { playing: false }),
    ).toBe('reply');
    expect(activityForEvent(FLOATING_EVENTS.speechDone)).toBe('reply');
    expect(activityForEvent(FLOATING_EVENTS.streamError)).toBe('error');
    expect(activityForEvent('unknown-event')).toBeNull();
  });

  test('the runtime follows a full reply with speech', async () => {
    const runtime = createRemRuntime({
      storage: createMemoryCharacterStorage(),
      idleTickMs: 0,
    });
    await runtime.whenReady();
    expect(runtime.setActivity('thinking')).toBe('thinking');
    expect(runtime.setActivity('speaking')).toBe('speaking');
    expect(runtime.setActivity('reply')).toBe('happy');
    expect(runtime.line()).toContain('Done');
    expect(runtime.tap()).toBe('playful');
    runtime.dispose();
  });

  test('the local name is saved and used in the prompt line', async () => {
    const storage = createMemoryCharacterStorage();
    const runtime = createRemRuntime({ storage, idleTickMs: 0 });
    await runtime.whenReady();
    expect(runtime.promptLine()).toBe('');
    const memory = await runtime.rememberName(' Alex ');
    expect(memory.name).toBe('Alex');
    expect(runtime.promptLine()).toBe("The user's name is Alex.");
    await runtime.addPreference('short answers');
    expect(runtime.promptLine()).toContain('short answers');
    runtime.dispose();

    // A fresh runtime reads the saved name back from the same storage.
    const again = createRemRuntime({ storage, idleTickMs: 0 });
    await again.whenReady();
    expect(again.memory.name).toBe('Alex');
    again.dispose();
  });
});
