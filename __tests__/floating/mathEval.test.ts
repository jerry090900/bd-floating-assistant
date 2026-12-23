import {
  evaluateMath,
  formatMathResult,
  normalizeMathInput,
} from '../../src/floating/mathEval';

describe('offline math', () => {
  test('answers percentages and plain arithmetic', () => {
    expect(evaluateMath('18% of 2450')).toBe('441');
    expect(evaluateMath('250 * 14')).toBe('3500');
    expect(evaluateMath('(1200 + 350) / 3')).toBe('516.666667');
    expect(evaluateMath('what is 12.5 + 7.5?')).toBe('20');
    expect(evaluateMath('2 ^ 10')).toBe('1024');
  });

  test('answers fast enough for a chat turn', () => {
    const started = Date.now();
    for (let index = 0; index < 200; index += 1) {
      evaluateMath('(1200 + 350) / 3');
    }
    expect(Date.now() - started).toBeLessThan(500);
  });

  test('leaves normal chat to the model', () => {
    expect(evaluateMath('hello there')).toBeNull();
    expect(evaluateMath('what is the weather today')).toBeNull();
    expect(evaluateMath('1 / 0')).toBeNull();
    expect(evaluateMath('')).toBeNull();
    expect(evaluateMath('18% of the price of tea')).toBeNull();
  });

  test('formats results without trailing zeros', () => {
    expect(formatMathResult(441)).toBe('441');
    expect(formatMathResult(0.125)).toBe('0.125');
    expect(formatMathResult(10 / 4)).toBe('2.5');
    expect(normalizeMathInput('  Calculate 18% of 2450? ')).toBe(
      '18% of 2450',
    );
  });
});
