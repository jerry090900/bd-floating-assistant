package com.bdfloating.floating

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.util.TypedValue
import android.view.View

/**
 * Bottom-center X target shown while the bubble is dragged.
 * `hoverAmount` (0..1) expands and brightens the target as the bubble gets close.
 */
class OverlayDismissTargetView(context: Context) : View(context) {

  var palette: FloatingAssistantPalette = FloatingAssistantPalette.DARK
    set(value) {
      field = value
      invalidate()
    }

  var hoverAmount: Float = 0f
    set(value) {
      field = value.coerceIn(0f, 1f)
      invalidate()
    }

  val targetSizePx: Int = dp(62)

  private val density = resources.displayMetrics.density
  private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
  private val crossPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeCap = Paint.Cap.ROUND
  }
  private val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    textAlign = Paint.Align.CENTER
    typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
    textSize = sp(10)
  }

  private fun dp(value: Int): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt()

  private fun sp(value: Float): Float =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, value, resources.displayMetrics)

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(targetSizePx, targetSizePx)
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val cx = width / 2f
    val cy = height / 2f
    val baseRadius = width / 2f - dp(6)
    val radius = baseRadius * (1f + 0.14f * hoverAmount)

    // Error fill gets more opaque as the bubble gets closer.
    val baseAlpha = 190
    val alpha = (baseAlpha + (255 - baseAlpha) * hoverAmount).toInt().coerceIn(0, 255)
    fillPaint.color = withAlpha(palette.error, alpha)
    canvas.drawCircle(cx, cy, radius, fillPaint)

    // Outer ring grows into view while hovering.
    ringPaint.color = withAlpha(palette.surface, (60 + 150 * hoverAmount).toInt().coerceIn(0, 255))
    ringPaint.strokeWidth = dp(2).toFloat()
    canvas.drawCircle(cx, cy, radius + dp(3), ringPaint)

    // White X with a soft shadow for contrast on both themes.
    crossPaint.color = Color.WHITE
    crossPaint.strokeWidth = dp(3).toFloat()
    val arm = radius * 0.30f
    canvas.drawLine(cx - arm, cy - arm, cx + arm, cy + arm, crossPaint)
    canvas.drawLine(cx + arm, cy - arm, cx - arm, cy + arm, crossPaint)

    // Tiny "Drop to stop" label under the X.
    labelPaint.color = withAlpha(Color.WHITE, (170 + 85 * hoverAmount).toInt().coerceIn(0, 255))
    canvas.drawText("Stop", cx, height - dp(2).toFloat(), labelPaint)
  }

  private fun withAlpha(color: Int, alpha: Int): Int =
    Color.argb(alpha.coerceIn(0, 255), Color.red(color), Color.green(color), Color.blue(color))
}
