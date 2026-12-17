package com.bdfloating.floating

import kotlin.math.abs
import kotlin.math.hypot

/** Small pure helpers for bubble placement, edge snap, and dismiss hit tests. */
internal object FloatingAssistantGeometry {
  fun clamp(value: Int, min: Int, max: Int): Int {
    if (max < min) {
      return min
    }
    return value.coerceIn(min, max)
  }

  /** Snap left or right based on the bubble center. Returns the window x. */
  fun snapX(centerX: Int, screenWidth: Int, bubbleSize: Int): Int {
    val maxX = (screenWidth - bubbleSize).coerceAtLeast(0)
    return if (centerX < screenWidth / 2) 0 else maxX
  }

  /** Keep the bubble between the status bar and gesture bar insets. */
  fun clampY(
    y: Int,
    topInset: Int,
    bottomInset: Int,
    screenHeight: Int,
    bubbleSize: Int,
  ): Int {
    val minY = topInset.coerceAtLeast(0)
    val maxY = (screenHeight - bottomInset - bubbleSize).coerceAtLeast(minY)
    return clamp(y, minY, maxY)
  }

  /** True when the bubble center is inside the dismiss target's hit circle. */
  fun isInsideDismissTarget(
    centerX: Int,
    centerY: Int,
    targetCenterX: Int,
    targetCenterY: Int,
    hitRadius: Float,
  ): Boolean {
    val dx = (centerX - targetCenterX).toDouble()
    val dy = (centerY - targetCenterY).toDouble()
    return hypot(dx, dy) <= hitRadius.toDouble()
  }

  /** 0 = far away, 1 = directly over the target. Used for hover expansion. */
  fun hoverAmount(distancePx: Float, nearRadiusPx: Float, fullRadiusPx: Float): Float {
    if (nearRadiusPx <= 0f) {
      return 0f
    }
    if (distancePx >= nearRadiusPx) {
      return 0f
    }
    if (distancePx <= fullRadiusPx) {
      return 1f
    }
    val span = nearRadiusPx - fullRadiusPx
    if (span <= 0f) {
      return 1f
    }
    return ((nearRadiusPx - distancePx) / span).coerceIn(0f, 1f)
  }

  fun distancePx(x1: Int, y1: Int, x2: Int, y2: Int): Float =
    hypot((x1 - x2).toDouble(), (y1 - y2).toDouble()).toFloat()

  fun lerp(start: Int, end: Int, fraction: Float): Int =
    (start + (end - start) * fraction.coerceIn(0f, 1f)).toInt()

  fun near(a: Float, b: Float, tolerance: Float): Boolean = abs(a - b) <= tolerance
}
