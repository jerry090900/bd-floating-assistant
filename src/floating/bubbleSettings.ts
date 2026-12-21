/**
 * Bubble size and opacity settings for the floating bubble.
 *
 * The app screen saves the values and pushes them to the overlay at once.
 * Kotlin mirror: `FloatingAssistantService.applyBubbleAppearance` uses the same
 * 64–120 dp and 40–100 % limits. Pure TypeScript so Jest can test it.
 */

export const BUBBLE_SIZE_MIN_DP = 64;
export const BUBBLE_SIZE_MAX_DP = 120;
export const BUBBLE_SIZE_DEFAULT_DP = 84;

export const BUBBLE_OPACITY_MIN = 0.4;
export const BUBBLE_OPACITY_MAX = 1;
export const BUBBLE_OPACITY_DEFAULT = 1;

export const BUBBLE_STORAGE_KEY = 'bd.floating.bubble.v1';

/** Offered sizes in the app screen, in dp. */
export const BUBBLE_SIZE_OPTIONS: readonly number[] = [64, 72, 84, 96, 120];

/** Offered opacities in the app screen, as a fraction. */
export const BUBBLE_OPACITY_OPTIONS: readonly number[] = [0.4, 0.6, 0.8, 1];

export interface BubbleSettings {
  /** Character height in dp. */
  sizeDp: number;
  /** 0.4 – 1.0, applied as the view alpha. */
  opacity: number;
}

export const DEFAULT_BUBBLE_SETTINGS: BubbleSettings = {
  sizeDp: BUBBLE_SIZE_DEFAULT_DP,
  opacity: BUBBLE_OPACITY_DEFAULT,
};

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && /^\d+(\.\d+)?$/.test(value.trim())) {
    return Number(value.trim());
  }
  return null;
}

/** Keep the size and opacity inside the supported range. */
export function normalizeBubbleSettings(
  input: Partial<BubbleSettings> | null | undefined,
): BubbleSettings {
  const raw = input ?? {};
  const size = toNumber(raw.sizeDp);
  const opacity = toNumber(raw.opacity);
  return {
    sizeDp:
      size === null
        ? BUBBLE_SIZE_DEFAULT_DP
        : Math.round(
            Math.min(BUBBLE_SIZE_MAX_DP, Math.max(BUBBLE_SIZE_MIN_DP, size)),
          ),
    opacity:
      opacity === null
        ? BUBBLE_OPACITY_DEFAULT
        : Math.round(
            Math.min(BUBBLE_OPACITY_MAX, Math.max(BUBBLE_OPACITY_MIN, opacity)) *
              100,
          ) / 100,
  };
}

/** JSON for storage. */
export function serializeBubbleSettings(settings: BubbleSettings): string {
  return JSON.stringify(normalizeBubbleSettings(settings));
}

/** Read saved JSON; anything broken falls back to the defaults. */
export function parseBubbleSettings(raw: string | null): BubbleSettings {
  if (!raw) {
    return { ...DEFAULT_BUBBLE_SETTINGS };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_BUBBLE_SETTINGS };
    }
    return normalizeBubbleSettings(parsed as Partial<BubbleSettings>);
  } catch {
    return { ...DEFAULT_BUBBLE_SETTINGS };
  }
}

export function formatBubbleSize(sizeDp: number): string {
  return `${normalizeBubbleSettings({ sizeDp }).sizeDp} dp`;
}

export function formatBubbleOpacity(opacity: number): string {
  return `${Math.round(normalizeBubbleSettings({ opacity }).opacity * 100)}%`;
}
