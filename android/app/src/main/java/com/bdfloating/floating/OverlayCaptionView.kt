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
 * Compact live caption pill shown at the top of the screen while the user
 * holds the bubble and speaks.
 *
 * Dark translucent background `#CC111318` with crisp white text `#FFFFFF`,
 * so it stays readable over any app. Never focusable and never tappable.
 */
class OverlayCaptionView(context: Context) : TextView(context) {

  init {
    gravity = Gravity.CENTER_VERTICAL or Gravity.START
    setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
    setTypeface(typeface, Typeface.BOLD)
    setTextColor(Color.WHITE)
    setLineSpacing(dp(2).toFloat(), 1f)
    maxLines = 3
    ellipsize = TextUtils.TruncateAt.END
    setPadding(dp(14), dp(10), dp(14), dp(10))
    background = GradientDrawable().apply {
      shape = GradientDrawable.RECTANGLE
      cornerRadius = dp(18).toFloat()
      setColor(Color.parseColor("#CC111318"))
    }
    contentDescription = "Live voice caption"
    isClickable = false
    isFocusable = false
  }

  private fun dp(value: Int): Int =
    TypedValue.applyDimension(
      TypedValue.COMPLEX_UNIT_DIP,
      value.toFloat(),
      resources.displayMetrics,
    ).toInt()

  fun showWords(words: String) {
    val clean = words.trim()
    text = if (clean.isEmpty()) "Listening…" else "Listening… $clean"
  }

  fun showHint(message: String) {
    text = message.trim()
  }
}
