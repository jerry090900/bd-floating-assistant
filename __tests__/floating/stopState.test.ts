import { resolveStopOutcome, STOPPED_MESSAGE } from '../../src/floating/stopState';

describe('stop state reset', () => {
  test('keeps the partial answer when one arrived', () => {
    expect(resolveStopOutcome('The answer so far')).toEqual({
      kind: 'partial',
      reply: 'The answer so far',
      message: STOPPED_MESSAGE,
    });
  });

  test('fails at once when nothing streamed yet', () => {
    expect(resolveStopOutcome('')).toEqual({
      kind: 'failed',
      message: STOPPED_MESSAGE,
    });
    expect(resolveStopOutcome('   ').kind).toBe('failed');
  });
});
