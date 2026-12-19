package com.bdfloating.floating

/**
 * Keeps injected touches out of Android's system gesture strips: a start near
 * the left/right edge acts as Back, near the bottom as Home, near the top as
 * the notification shade.
 *
 * Pattern ported from joungminsung/OpenPhoneUse (MIT License, EdgeGuard.kt),
 * reduced to the single-touch clamping this app needs. TypeScript mirror:
 * `src/floating/edgeGuard.ts`.
 */
object FloatingEdgeGuard {
  const val DEFAULT_STRIP_DP = 24

  data class Point(val x: Int, val y: Int)

  data class Area(
    val width: Int,
    val height: Int,
    val side: Int,
    val top: Int,
    val bottom: Int,
  )

  /** Build a default area from a screen size and density (24 dp strips). */
  fun areaFor(width: Int, height: Int, density: Float): Area {
    val strip = (DEFAULT_STRIP_DP * density).toInt().coerceAtLeast(1)
    return Area(
      width = width.coerceAtLeast(1),
      height = height.coerceAtLeast(1),
      side = strip,
      top = strip,
      bottom = strip,
    )
  }

  /** Clamp one point so it stays away from the system gesture edges. */
  fun keepOff(point: Point, area: Area): Point {
    val width = area.width.coerceAtLeast(1)
    val height = area.height.coerceAtLeast(1)
    val minX = minOf(area.side.coerceAtLeast(0), (width - 1) / 2)
    val maxX = maxOf(minX, width - 1 - minX)
    val minY = minOf(area.top.coerceAtLeast(0), (height - 1) / 2)
    val maxY = maxOf(minY, height - 1 - area.bottom.coerceAtLeast(0))
    return Point(
      x = point.x.coerceIn(minX, maxX),
      y = point.y.coerceIn(minY, maxY),
    )
  }

  fun keepOff(x: Int, y: Int, area: Area): Point = keepOff(Point(x, y), area)
}
