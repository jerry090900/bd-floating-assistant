/**
 * Three ways to show the floating assistant on screen.
 *
 * - `bubble`: the clean 44–76 dp circle.
 * - `edge_handle`: a slim translucent pill on the right screen edge, with
 *   its own height and idle opacity.
 * - `character`: the user's own `.png` or animated `.gif` sprite.
 *
 * The Kotlin mirror is `OverlayBubbleView` + `FloatingAssistantService`.
 * Pure TypeScript, so Jest tests the saved values and the limits.
 */

import {
  normalizeBubbleSettings,
  type BubbleSettings,
} from './bubbleSettings';

export type OverlayStyleMode = 'bubble' | 'edge_handle' | 'character';

export const OVERLAY_STYLE_STORAGE_KEY = 'bd.floating.overlay.style.v1';

export const EDGE_HANDLE_HEIGHT_MIN_DP = 72;
export const EDGE_HANDLE_HEIGHT_MAX_DP = 220;
export const EDGE_HANDLE_HEIGHT_DEFAULT_DP = 132;

export const EDGE_HANDLE_OPACITY_MIN = 0.2;
export const EDGE_HANDLE_OPACITY_MAX = 1;
export const EDGE_HANDLE_OPACITY_DEFAULT = 0.6;

/** Edge handle widths offered in the app screen, in dp. */
export const EDGE_HANDLE_HEIGHT_OPTIONS: readonly number[] = [
  88, 110, 132, 160, 200,
];

/** Idle opacity choices for the edge handle. */
export const EDGE_HANDLE_OPACITY_OPTIONS: readonly number[] = [
  0.2, 0.4, 0.6, 0.8, 1,
];

export interface OverlayStyleOption {
  mode: OverlayStyleMode;
  label: string;
  description: string;
}

/** The selector in the app screen, in display order. */
export const OVERLAY_STYLE_OPTIONS: readonly OverlayStyleOption[] = [
  {
    mode: 'bubble',
    label: 'Bubble',
    description: 'Clean circle. Tap to chat, drag to either edge.',
  },
  {
    mode: 'edge_handle',
    label: 'Right edge handle',
    description:
      'Slim translucent pill on the right edge. Tap or swipe inward to open. Hold to talk.',
  },
  {
    mode: 'character',
    label: 'Character assistant',
    description: 'Rem, the animated 12-state assistant, shown full body.',
  },
];

export interface OverlayStyleSettings {
  mode: OverlayStyleMode;
  /** Circle diameter in dp, 44–76. Also the sprite box. */
  sizeDp: number;
  /** Circle / sprite opacity, 0.4–1. */
  opacity: number;
  /** Edge handle height in dp, 72–220. */
  edgeHeightDp: number;
  /** Edge handle idle opacity, 0.2–1. */
  edgeOpacity: number;
}

/**
 * Fresh installs start with the Rem character assistant. A saved style from
 * an older build always wins (see `parseOverlayStyle`).
 */
export const DEFAULT_OVERLAY_STYLE: OverlayStyleSettings = {
  mode: 'character',
  sizeDp: 60,
  opacity: 1,
  edgeHeightDp: EDGE_HANDLE_HEIGHT_DEFAULT_DP,
  edgeOpacity: EDGE_HANDLE_OPACITY_DEFAULT,
};

export function isOverlayStyleMode(value: unknown): value is OverlayStyleMode {
  return value === 'bubble' || value === 'edge_handle' || value === 'character';
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && /^\d+(\.\d+)?$/.test(value.trim())) {
    return Number(value.trim());
  }
  return null;
}

function clampNumber(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  const number = toNumber(value);
  if (number === null) {
    return fallback;
  }
  return Math.round(Math.min(max, Math.max(min, number)));
}

function clampFraction(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  const number = toNumber(value);
  if (number === null) {
    return fallback;
  }
  return Math.round(Math.min(max, Math.max(min, number)) * 100) / 100;
}

/** Keep every value inside the supported range. */
export function normalizeOverlayStyle(
  input: Partial<OverlayStyleSettings> | null | undefined,
): OverlayStyleSettings {
  const raw = input ?? {};
  const bubble: BubbleSettings = normalizeBubbleSettings({
    sizeDp: raw.sizeDp,
    opacity: raw.opacity,
  });
  return {
    mode: isOverlayStyleMode(raw.mode) ? raw.mode : DEFAULT_OVERLAY_STYLE.mode,
    sizeDp: bubble.sizeDp,
    opacity: bubble.opacity,
    edgeHeightDp: clampNumber(
      raw.edgeHeightDp,
      EDGE_HANDLE_HEIGHT_MIN_DP,
      EDGE_HANDLE_HEIGHT_MAX_DP,
      EDGE_HANDLE_HEIGHT_DEFAULT_DP,
    ),
    edgeOpacity: clampFraction(
      raw.edgeOpacity,
      EDGE_HANDLE_OPACITY_MIN,
      EDGE_HANDLE_OPACITY_MAX,
      EDGE_HANDLE_OPACITY_DEFAULT,
    ),
  };
}

export function serializeOverlayStyle(style: OverlayStyleSettings): string {
  return JSON.stringify(normalizeOverlayStyle(style));
}

/** Read saved JSON; anything broken falls back to the defaults. */
export function parseOverlayStyle(
  raw: string | null,
): OverlayStyleSettings {
  if (!raw) {
    return { ...DEFAULT_OVERLAY_STYLE };
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_OVERLAY_STYLE };
    }
    return normalizeOverlayStyle(parsed as Partial<OverlayStyleSettings>);
  } catch {
    return { ...DEFAULT_OVERLAY_STYLE };
  }
}

export function overlayStyleLabel(mode: OverlayStyleMode): string {
  const found = OVERLAY_STYLE_OPTIONS.find(option => option.mode === mode);
  return found?.label ?? OVERLAY_STYLE_OPTIONS[0].label;
}

export function formatEdgeHandleHeight(heightDp: number): string {
  return `${normalizeOverlayStyle({ edgeHeightDp: heightDp }).edgeHeightDp} dp`;
}

export function formatEdgeHandleOpacity(opacity: number): string {
  return `${Math.round(
    normalizeOverlayStyle({ edgeOpacity: opacity }).edgeOpacity * 100,
  )}%`;
}
