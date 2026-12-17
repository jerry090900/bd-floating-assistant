package com.bdfloating.floating

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
import com.bdfloating.R

/**
 * DeviG visual character helpers. DeviG is the face of the assistant:
 * a circular avatar on the bubble and a half-body portrait in the card.
 *
 * Images live in res/drawable-nodpi as PNG files:
 *   devig_avatar.png, devig_idle.png, devig_thinking.png,
 *   devig_speaking.png, devig_happy.png
 *
 * Keep this object tiny: bitmaps are decoded once and kept in a small cache so
 * the overlay stays smooth on mid-range phones.
 */
object FloatingAssistantDeviG {
  const val STATE_IDLE = "idle"
  const val STATE_THINKING = "thinking"
  const val STATE_SPEAKING = "speaking"
  const val STATE_HAPPY = "happy"

  fun normalizeState(state: String?): String {
    val clean = state ?: return STATE_IDLE
    return when (clean) {
      STATE_THINKING, STATE_SPEAKING, STATE_HAPPY -> clean
      else -> STATE_IDLE
    }
  }

  fun avatarResId(): Int = R.drawable.devig_avatar

  fun stateResId(state: String?): Int = when (normalizeState(state)) {
    STATE_THINKING -> R.drawable.devig_thinking
    STATE_SPEAKING -> R.drawable.devig_speaking
    STATE_HAPPY -> R.drawable.devig_happy
    else -> R.drawable.devig_idle
  }

  fun stateLabel(state: String?): String = when (normalizeState(state)) {
    STATE_THINKING -> "Thinking…"
    STATE_SPEAKING -> "Speaking…"
    STATE_HAPPY -> "Teasing you"
    else -> "Idle"
  }

  private val cache = LruCache<String, Bitmap>(8)

  /** Decode a drawable once and keep it in a tiny memory cache. */
  fun loadBitmap(context: Context, resId: Int, targetPx: Int): Bitmap? {
    val size = targetPx.coerceIn(48, 1024)
    val key = "$resId@$size"
    cache.get(key)?.let { return it }
    return try {
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeResource(context.resources, resId, bounds)
      val maxSide = maxOf(bounds.outWidth, bounds.outHeight)
      var sample = 1
      while (maxSide / (sample * 2) >= size) {
        sample *= 2
      }
      val bitmap = BitmapFactory.decodeResource(
        context.resources,
        resId,
        BitmapFactory.Options().apply { inSampleSize = sample },
      ) ?: return null
      cache.put(key, bitmap)
      bitmap
    } catch (_: Throwable) {
      // Missing or unreadable drawable: the views fall back to plain shapes.
      null
    }
  }

  fun loadAvatar(context: Context, targetPx: Int): Bitmap? =
    loadBitmap(context, avatarResId(), targetPx)

  fun loadState(context: Context, state: String?, targetPx: Int): Bitmap? =
    loadBitmap(context, stateResId(state), targetPx)
}
