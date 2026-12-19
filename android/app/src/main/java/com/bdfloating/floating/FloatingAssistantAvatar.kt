package com.bdfloating.floating

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import java.io.File

/**
 * Neutral BD Assistant avatar helpers.
 *
 * The public app ships no character artwork: the bubble draws a theme-aware
 * "BD" circular badge by default. A user can pick a private custom bubble
 * image in the app; it is stored only in private app storage
 * (`filesDir/bubble_avatar.png`), downsampled to 128x128 and never committed.
 */
object FloatingAssistantAvatar {
  const val STATE_IDLE = "idle"
  const val STATE_THINKING = "thinking"
  const val STATE_SPEAKING = "speaking"
  const val STATE_READING = "reading"
  const val STATE_SEARCHING = "searching"

  const val CUSTOM_BUBBLE_FILE = "bubble_avatar.png"
  const val CUSTOM_BUBBLE_PX = 128

  fun normalizeState(state: String?): String = when (state) {
    STATE_THINKING, STATE_SPEAKING, STATE_READING, STATE_SEARCHING -> state
    else -> STATE_IDLE
  }

  fun stateLabel(state: String?): String = when (normalizeState(state)) {
    STATE_THINKING -> "Thinking…"
    STATE_SPEAKING -> "Speaking…"
    STATE_READING -> "Reading screen…"
    STATE_SEARCHING -> "Searching web…"
    else -> "Ready"
  }

  fun customBubbleFile(context: Context): File =
    File(context.filesDir, CUSTOM_BUBBLE_FILE)

  fun hasCustomBubble(context: Context): Boolean =
    runCatching { customBubbleFile(context).isFile }.getOrDefault(false)

  /**
   * Decode the private custom bubble image with `inSampleSize`, so the
   * overlay keeps only a small bitmap in memory. Returns null when no custom
   * image exists.
   */
  fun loadCustomBubbleBitmap(context: Context, targetPx: Int): Bitmap? {
    val file = customBubbleFile(context)
    if (!runCatching { file.isFile && file.length() > 0L }.getOrDefault(false)) {
      return null
    }
    val size = targetPx.coerceIn(24, 512)
    return try {
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeFile(file.absolutePath, bounds)
      val maxSide = maxOf(bounds.outWidth, bounds.outHeight)
      if (maxSide <= 0) {
        return null
      }
      var sample = 1
      while (maxSide / (sample * 2) >= size) {
        sample *= 2
      }
      BitmapFactory.decodeFile(
        file.absolutePath,
        BitmapFactory.Options().apply { inSampleSize = sample },
      )
    } catch (_: Throwable) {
      null
    }
  }
}
