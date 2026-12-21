package com.bdfloating.floating

import kotlin.math.abs

/** Small pure helpers for bubble placement and edge snap. */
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

  fun lerp(start: Int, end: Int, fraction: Float): Int =
    (start + (end - start) * fraction.coerceIn(0f, 1f)).toInt()

  fun near(a: Float, b: Float, tolerance: Float): Boolean = abs(a - b) <= tolerance
}
