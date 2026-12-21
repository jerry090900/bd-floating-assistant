package com.bdfloating.floating

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.widget.TextView

/**
 * AntiGem "Pet"-style mini status pill that sits beside the minimized bubble.
 *
 * Dark translucent `#CC111318` with crisp white text `#FFFFFF`, at most two
 * lines. Never focusable and never touchable: touches pass through to the app
 * below, exactly like the hold caption.
 *
 * Position and text rules live in `src/floating/petPill.ts`.
 */
class OverlayPetPillView(context: Context) : TextView(context) {

  init {
    gravity = Gravity.CENTER_VERTICAL or Gravity.START
    setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
    setTypeface(typeface, Typeface.BOLD)
    setTextColor(Color.WHITE)
    setLineSpacing(dp(2).toFloat(), 1f)
    maxLines = MAX_LINES
    ellipsize = TextUtils.TruncateAt.END
    setPadding(dp(12), dp(8), dp(12), dp(8))
    background = GradientDrawable().apply {
      shape = GradientDrawable.RECTANGLE
      cornerRadius = dp(18).toFloat()
      setColor(Color.parseColor("#CC111318"))
    }
    contentDescription = "Assistant status"
    isClickable = false
    isFocusable = false
    alpha = 0f
  }

  private fun dp(value: Int): Int =
    TypedValue.applyDimension(
      TypedValue.COMPLEX_UNIT_DIP,
      value.toFloat(),
      resources.displayMetrics,
    ).toInt()

  /** Show new text and fade in. */
  fun setPillText(message: String) {
    val clean = message.trim()
    text = clean
    if (alpha < 1f) {
      animate().cancel()
      animate().alpha(1f).setDuration(FADE_MS).start()
    }
  }

  /** Fade out after speech ends, then the service removes the window. */
  fun fadeOut(onEnd: () -> Unit) {
    animate().cancel()
    animate().alpha(0f).setDuration(FADE_MS).withEndAction(onEnd).start()
  }

  companion object {
    const val MAX_LINES = 2
    const val MAX_WIDTH_DP = 230
    private const val FADE_MS = 160L
  }
}
