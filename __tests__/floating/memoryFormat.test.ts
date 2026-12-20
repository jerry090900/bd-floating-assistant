import {
  EMPTY_MEMORY_INFO,
  formatRamBadge,
  normalizeMemoryInfo,
  usedRamPercent,
} from '../../src/floating/memoryFormat';

describe('memory badge', () => {
  test('formats GB with one decimal', () => {
    expect(
      formatRamBadge({ totalRamMb: 7980, availRamMb: 3174, lowMemory: false }),
    ).toBe('RAM: 3.1 / 7.8 GB free');
  });

  test('marks low memory and unknown values', () => {
    expect(
      formatRamBadge({ totalRamMb: 7980, availRamMb: 512, lowMemory: true }),
    ).toContain('low memory');
    expect(formatRamBadge(EMPTY_MEMORY_INFO)).toBe('RAM: unknown');
  });

  test('normalizes odd native values safely', () => {
    expect(normalizeMemoryInfo({ totalRamMb: -5, availRamMb: 'x' })).toEqual(
      EMPTY_MEMORY_INFO,
    );
    expect(usedRamPercent({ totalRamMb: 8000, availRamMb: 4000, lowMemory: false })).toBe(50);
    expect(usedRamPercent(EMPTY_MEMORY_INFO)).toBe(0);
  });
});
