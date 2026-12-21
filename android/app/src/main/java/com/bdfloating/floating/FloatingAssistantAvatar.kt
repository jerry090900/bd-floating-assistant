package com.bdfloating.floating

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.graphics.drawable.AnimatedImageDrawable
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.os.Build
import androidx.annotation.RequiresApi
import java.io.File

/**
 * Neutral BD Assistant avatar helpers.
 *
 * The public app ships no character artwork: the bubble draws a theme-aware
 * "BD" circular badge by default. A user can pick a private custom bubble
 * image in the app. A still image is stored only in private app storage
 * (`filesDir/bubble_avatar.png`), downsampled to 128x128. An animated image
 * is kept as `filesDir/bubble_avatar.gif` and played with
 * `AnimatedImageDrawable` on Android 9+ (API 28). Nothing is committed.
 */
object FloatingAssistantAvatar {
  const val STATE_IDLE = "idle"
  const val STATE_THINKING = "thinking"
  const val STATE_SPEAKING = "speaking"
  const val STATE_READING = "reading"
  const val STATE_SEARCHING = "searching"

  const val CUSTOM_BUBBLE_FILE = "bubble_avatar.png"
  const val CUSTOM_BUBBLE_GIF_FILE = "bubble_avatar.gif"
  const val CUSTOM_BUBBLE_PX = 128

  /** Keep one animation in RAM small: 8 GB phones still have a budget. */
  const val MAX_GIF_BYTES = 8 * 1024 * 1024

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

  fun customBubbleGifFile(context: Context): File =
    File(context.filesDir, CUSTOM_BUBBLE_GIF_FILE)

  fun hasCustomBubble(context: Context): Boolean = runCatching {
    customBubbleFile(context).isFile || customBubbleGifFile(context).isFile
  }.getOrDefault(false)

  /**
   * Load the private avatar: an animated GIF on Android 9+, else a still
   * bitmap. Returns null when no custom image exists. The caller owns the
   * drawable and must stop and recycle it.
   */
  fun loadCustomBubbleDrawable(context: Context, targetPx: Int): Drawable? {
    val size = targetPx.coerceIn(24, 512)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      decodeAnimated(customBubbleGifFile(context), size)?.let { return it }
    }
    val bitmap = loadCustomBubbleBitmap(context, size) ?: return null
    return BitmapDrawable(context.resources, bitmap)
  }

  @RequiresApi(Build.VERSION_CODES.P)
  private fun decodeAnimated(file: File, size: Int): Drawable? {
    val usable = runCatching {
      file.isFile && file.length() in 1..MAX_GIF_BYTES.toLong()
    }.getOrDefault(false)
    if (!usable) {
      return null
    }
    return runCatching {
      ImageDecoder.decodeDrawable(ImageDecoder.createSource(file)) { decoder, info, _ ->
        val maxSide = maxOf(info.size.width, info.size.height).coerceAtLeast(1)
        var sample = 1
        while (maxSide / (sample * 2) >= size) {
          sample *= 2
        }
        decoder.setTargetSampleSize(sample)
      }.also { drawable ->
        (drawable as? AnimatedImageDrawable)?.repeatCount =
          AnimatedImageDrawable.REPEAT_INFINITE
      }
    }.getOrNull()
  }

  /**
   * Decode the private still image with `inSampleSize`, so the overlay keeps
   * only a small bitmap in memory. Returns null when no image exists.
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
