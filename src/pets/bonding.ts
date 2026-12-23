/**
 * Offline bonding stats stored in `pets/<id>/store.json`.
 *
 * No network, no account: taps, answered questions and a daily streak stay
 * on the phone. `PetBondingState.kt` mirrors `recordBonding` and `level`.
 */

export interface BondingStats {
  taps: number;
  answers: number;
  streak: number;
  /** Last active day as `YYYY-MM-DD` (UTC), empty when never active. */
  lastActiveDay: string;
}

export const EMPTY_BONDING_STATS: BondingStats = {
  taps: 0,
  answers: 0,
  streak: 0,
  lastActiveDay: '',
};

const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function toCount(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.round(value);
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    return Number(value.trim());
  }
  return 0;
}

export function normalizeBondingStats(raw: unknown): BondingStats {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...EMPTY_BONDING_STATS };
  }
  const record = raw as Record<string, unknown>;
  const day =
    typeof record.lastActiveDay === 'string' &&
    DAY_PATTERN.test(record.lastActiveDay)
      ? record.lastActiveDay
      : '';
  return {
    taps: toCount(record.taps),
    answers: toCount(record.answers),
    streak: toCount(record.streak),
    lastActiveDay: day,
  };
}

/** Day key in UTC, for example `2026-12-23`. */
export function bondingDayKey(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function previousBondingDay(dayKey: string): string {
  const [year, month, day] = dayKey.split('-').map(Number);
  if (!year || !month || !day) {
    return '';
  }
  const stamp = Date.UTC(year, month - 1, day) - DAY_MS;
  return new Date(stamp).toISOString().slice(0, 10);
}

export type BondingEvent = 'tap' | 'answer';

/**
 * Add one local event. A new day after yesterday grows the streak; a gap of
 * two or more days starts again at 1. Several events on the same day keep the
 * streak.
 */
export function recordBonding(
  current: unknown,
  event: BondingEvent,
  today: string = bondingDayKey(),
): BondingStats {
  const stats = normalizeBondingStats(current);
  const next: BondingStats = {
    ...stats,
    taps: stats.taps + (event === 'tap' ? 1 : 0),
    answers: stats.answers + (event === 'answer' ? 1 : 0),
  };
  if (!DAY_PATTERN.test(today)) {
    return next;
  }
  if (stats.lastActiveDay === today) {
    next.streak = Math.max(1, stats.streak);
  } else if (
    stats.lastActiveDay &&
    stats.lastActiveDay === previousBondingDay(today)
  ) {
    next.streak = stats.streak + 1;
  } else {
    next.streak = 1;
  }
  next.lastActiveDay = today;
  return next;
}

/** Small score used for the level badge. */
export function bondingXp(stats: unknown): number {
  const clean = normalizeBondingStats(stats);
  return clean.taps + clean.answers * 3;
}

const LEVEL_TITLES = [
  'New friend',
  'Buddy',
  'Companion',
  'Bestie',
  'Soulmate',
  'Legend',
];

export interface BondingLevel {
  level: number;
  title: string;
  xp: number;
  /** XP at the start of this level. */
  floor: number;
  /** XP needed for the next level. */
  next: number;
  /** 0..1 progress inside the current level. */
  progress: number;
}

/**
 * Level from XP: level n starts at `10 * (n - 1)^2`.
 * Level 1: 0 XP, level 2: 10 XP, level 3: 40 XP, level 4: 90 XP.
 */
export function bondingLevel(stats: unknown): BondingLevel {
  const xp = bondingXp(stats);
  const level = Math.floor(Math.sqrt(xp / 10)) + 1;
  const floor = 10 * (level - 1) * (level - 1);
  const next = 10 * level * level;
  const span = Math.max(1, next - floor);
  return {
    level,
    title: LEVEL_TITLES[Math.min(LEVEL_TITLES.length - 1, level - 1)],
    xp,
    floor,
    next,
    progress: Math.min(1, Math.max(0, (xp - floor) / span)),
  };
}

/** One compact line for the Pet Studio badge. */
export function bondingBadge(stats: unknown): string {
  const clean = normalizeBondingStats(stats);
  const level = bondingLevel(clean);
  const streak = clean.streak === 1 ? '1-day streak' : `${clean.streak}-day streak`;
  return `Lv ${level.level} ${level.title} · ${clean.taps} taps · ${clean.answers} answers · ${streak}`;
}
