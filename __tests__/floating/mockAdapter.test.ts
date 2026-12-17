import {
  buildMockReply,
  createMockAdapter,
  MockFloatingAdapter,
} from '../../src/floating/mockAdapter';
import type { FloatingPlaybackProgress } from '../../src/floating/types';

describe('mockAdapter contract', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  test('onAsk resolves with a mock reply after the delay and streams it', async () => {
    const adapter = createMockAdapter({ replyDelayMs: 500 });
    const chunks: string[] = [];
    const promise = adapter.onAsk('Hello there', chunk => chunks.push(chunk));

    jest.advanceTimersByTime(499);
    await Promise.resolve();
    expect(chunks).toHaveLength(0);

    jest.advanceTimersByTime(1);
    const reply = await promise;
    expect(reply).toContain('Hello');
    expect(reply).toContain('Hello there');
    expect(chunks).toEqual([reply]);
  });

  test('onAsk gives a readable reply for empty and unknown prompts', async () => {
    const adapter = createMockAdapter({ replyDelayMs: 1 });
    const emptyPromise = adapter.onAsk('   ');
    jest.advanceTimersByTime(1);
    const emptyReply = await emptyPromise;
    expect(emptyReply).toContain('Ask me anything');

    const otherPromise = adapter.onAsk('What is the weather?');
    jest.advanceTimersByTime(1);
    const otherReply = await otherPromise;
    expect(otherReply).toContain('Mock reply');
    expect(otherReply).toContain('What is the weather?');
  });

  test('onSpeak reports progress, clamps at the duration, and finishes', async () => {
    const adapter = createMockAdapter({ tickMs: 200 });
    const events: FloatingPlaybackProgress[] = [];
    const promise = adapter.onSpeak('one two', progress =>
      events.push(progress),
    );

    expect(adapter.isSpeaking()).toBe(true);
    expect(events[0]).toEqual({
      elapsedSec: 0,
      durationSec: 3,
      playing: true,
    });

    await jest.advanceTimersByTimeAsync(1000);
    const mid = events[events.length - 1];
    expect(mid.elapsedSec).toBeGreaterThan(0);
    expect(mid.elapsedSec).toBeLessThan(3);
    expect(mid.playing).toBe(true);

    await jest.advanceTimersByTimeAsync(5000);
    await expect(promise).resolves.toBeUndefined();
    const last = events[events.length - 1];
    expect(last.playing).toBe(false);
    expect(last.elapsedSec).toBe(last.durationSec);
    expect(last.durationSec).toBe(3);
    expect(adapter.isSpeaking()).toBe(false);

    const count = events.length;
    await jest.advanceTimersByTimeAsync(1000);
    expect(events).toHaveLength(count);
  });

  test('onStop cancels the fake playback timer cleanly', async () => {
    const adapter = createMockAdapter({ tickMs: 200 });
    const events: FloatingPlaybackProgress[] = [];
    const promise = adapter.onSpeak('one two three', progress =>
      events.push(progress),
    );

    await jest.advanceTimersByTimeAsync(600);
    expect(events[events.length - 1].playing).toBe(true);
    expect(adapter.isSpeaking()).toBe(true);

    adapter.onStop();
    await expect(promise).resolves.toBeUndefined();
    expect(events[events.length - 1].playing).toBe(false);
    expect(adapter.isSpeaking()).toBe(false);

    const count = events.length;
    await jest.advanceTimersByTimeAsync(3000);
    expect(events).toHaveLength(count);
  });

  test('onSpeak of empty text resolves at once with zero progress', async () => {
    const adapter = createMockAdapter();
    const events: FloatingPlaybackProgress[] = [];
    await expect(
      adapter.onSpeak('   ', progress => events.push(progress)),
    ).resolves.toBeUndefined();
    expect(adapter.isSpeaking()).toBe(false);
    expect(events).toHaveLength(0);
  });

  test('onClose and onOpenMainApp log their action and onClose clears work', async () => {
    const logs: string[] = [];
    const adapter: MockFloatingAdapter = createMockAdapter({
      replyDelayMs: 50,
      onLog: message => logs.push(message),
    });

    const pendingAsk = adapter.onAsk('Will this be cancelled?');
    const speakPromise = adapter.onSpeak('hello world', () => {});
    adapter.onClose();
    await expect(pendingAsk).resolves.toBe('Closed.');
    await expect(speakPromise).resolves.toBeUndefined();
    expect(adapter.isSpeaking()).toBe(false);

    adapter.onOpenMainApp();
    expect(logs.some(entry => entry.includes('close'))).toBe(true);
    expect(logs.some(entry => entry.includes('open main app'))).toBe(true);
  });

  test('buildMockReply is deterministic', () => {
    expect(buildMockReply('hello')).toContain('Hello');
    expect(buildMockReply('What time is it?')).toContain('time');
    expect(buildMockReply('x'.repeat(200))).toContain('Mock reply');
  });
});
