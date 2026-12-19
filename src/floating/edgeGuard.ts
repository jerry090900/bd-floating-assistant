/**
 * Edge guard for safe gestures. Mirrors Kotlin `FloatingEdgeGuard`.
 *
 * Android's system gesture strips live at the left, right and bottom edges
 * (and the status bar at the top). Injected touches are clamped away from
 * them so an action never turns into Back, Home or the notification shade.
 *
 * Pattern inspired by joungminsung/OpenPhoneUse (MIT License).
 */

export interface EdgeGuardArea {
  width: number;
  height: number;
  /** Width of the left and right system gesture strips in px. */
  side: number;
  /** Height of the top strip (status bar) in px. */
  top: number;
  /** Height of the bottom strip (gesture bar) in px. */
  bottom: number;
}

export interface EdgePoint {
  x: number;
  y: number;
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

/** Clamp one point so it stays away from the system gesture edges. */
export function clampPointToSafeArea(
  x: number,
  y: number,
  area: EdgeGuardArea,
): EdgePoint {
  const width = Math.max(1, Math.round(area.width));
  const height = Math.max(1, Math.round(area.height));
  const side = Math.max(0, Math.round(area.side));
  const top = Math.max(0, Math.round(area.top));
  const bottom = Math.max(0, Math.round(area.bottom));
  const minX = Math.min(side, Math.floor((width - 1) / 2));
  const maxX = Math.max(minX, width - 1 - minX);
  const minY = Math.min(top, Math.floor((height - 1) / 2));
  const maxY = Math.max(minY, height - 1 - bottom);
  return {
    x: clamp(Math.round(x), minX, maxX),
    y: clamp(Math.round(y), minY, maxY),
  };
}

/** Build a default area from a screen size and density (24 dp strips). */
export function defaultEdgeGuardArea(
  width: number,
  height: number,
  density = 1,
): EdgeGuardArea {
  const strip = Math.max(1, Math.round(24 * density));
  return { width, height, side: strip, top: strip, bottom: strip };
}
