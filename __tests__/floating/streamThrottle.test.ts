import {
  STREAM_FLUSH_MS,
  createStreamBatcher,
} from '../../src/floating/streamThrottle';

describe('stream batcher', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('paints many token updates once per interval', () => {
    const painted: string[] = [];
    const batcher = createStreamBatcher(text => painted.push(text), 76);

    batcher.push('H');
    batcher.push('He');
    batcher.push('Hel');
    batcher.push('Hello');
    expect(painted).toEqual([]);

    jest.advanceTimersByTime(75);
    expect(painted).toEqual([]);
    jest.advanceTimersByTime(1);
    expect(painted).toEqual(['Hello']);

    batcher.push('Hello there');
    jest.advanceTimersByTime(76);
    expect(painted).toEqual(['Hello', 'Hello there']);
  });

  test('flush paints the newest text at once', () => {
    const painted: string[] = [];
    const batcher = createStreamBatcher(text => painted.push(text), 76);
    batcher.push('partial');
    batcher.flush();
    expect(painted).toEqual(['partial']);
    // The pending timer must not paint a second time.
    jest.advanceTimersByTime(200);
    expect(painted).toEqual(['partial']);
  });

  test('cancel drops the pending text (Stop, New chat)', () => {
    const painted: string[] = [];
    const batcher = createStreamBatcher(text => painted.push(text), 76);
    batcher.push('never shown');
    batcher.cancel();
    jest.advanceTimersByTime(500);
    expect(painted).toEqual([]);
    batcher.flush();
    expect(painted).toEqual([]);
  });

  test('keeps the default 60-80 ms window', () => {
    expect(STREAM_FLUSH_MS).toBeGreaterThanOrEqual(60);
    expect(STREAM_FLUSH_MS).toBeLessThanOrEqual(80);
  });
});
