import {
  EMPTY_BONDING_STATS,
  bondingBadge,
  bondingDayKey,
  bondingLevel,
  bondingXp,
  normalizeBondingStats,
  previousBondingDay,
  recordBonding,
} from '../../src/pets/bonding';

describe('offline bonding stats', () => {
  test('normalizes broken values to safe counts', () => {
    expect(normalizeBondingStats(null)).toEqual(EMPTY_BONDING_STATS);
    expect(normalizeBondingStats({taps: -5, answers: '3', streak: 2.4, lastActiveDay: 'bad'})).toEqual({
      taps: 0,
      answers: 3,
      streak: 2,
      lastActiveDay: '',
    });
  });

  test('counts taps and answers and builds a daily streak', () => {
    let stats = recordBonding(EMPTY_BONDING_STATS, 'tap', '2026-12-21');
    expect(stats).toEqual({taps: 1, answers: 0, streak: 1, lastActiveDay: '2026-12-21'});
    stats = recordBonding(stats, 'answer', '2026-12-21');
    expect(stats).toEqual({taps: 1, answers: 1, streak: 1, lastActiveDay: '2026-12-21'});
    stats = recordBonding(stats, 'tap', '2026-12-22');
    expect(stats.streak).toBe(2);
    stats = recordBonding(stats, 'tap', '2026-12-23');
    expect(stats.streak).toBe(3);
    expect(stats.taps).toBe(3);
    // A two-day gap restarts the streak.
    stats = recordBonding(stats, 'answer', '2026-12-26');
    expect(stats.streak).toBe(1);
    expect(stats.answers).toBe(2);
  });

  test('day keys and previous day work across month and year ends', () => {
    expect(bondingDayKey(new Date('2026-12-23T23:59:00.000Z'))).toBe('2026-12-23');
    expect(previousBondingDay('2027-01-01')).toBe('2026-12-31');
    expect(previousBondingDay('2026-03-01')).toBe('2026-02-28');
    expect(previousBondingDay('bad')).toBe('');
  });

  test('level grows with XP and shows level 1 at the start', () => {
    expect(bondingXp(EMPTY_BONDING_STATS)).toBe(0);
    const start = bondingLevel(EMPTY_BONDING_STATS);
    expect(start).toMatchObject({level: 1, title: 'New friend', floor: 0, next: 10});
    expect(start.progress).toBe(0);
    // 2 answers + 4 taps = 10 XP -> level 2
    const lvl2 = bondingLevel({taps: 4, answers: 2, streak: 1, lastActiveDay: '2026-12-23'});
    expect(lvl2).toMatchObject({level: 2, title: 'Buddy', xp: 10, floor: 10, next: 40});
    expect(lvl2.progress).toBe(0);
    // 15 taps + 10 answers = 45 XP -> level 3 (40 XP floor)
    const lvl3 = bondingLevel({taps: 15, answers: 10, streak: 9, lastActiveDay: '2026-12-23'});
    expect(lvl3).toMatchObject({level: 3, title: 'Companion', floor: 40, next: 90});
    expect(bondingBadge({taps: 4, answers: 2, streak: 3, lastActiveDay: '2026-12-23'})).toBe(
      'Lv 2 Buddy · 4 taps · 2 answers · 3-day streak',
    );
  });
});
