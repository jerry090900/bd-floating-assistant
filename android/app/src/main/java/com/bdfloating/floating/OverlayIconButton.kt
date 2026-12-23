package com.bdfloating.floating

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.util.TypedValue
import android.view.View

/**
 * One small, crisp icon button for the floating card.
 *
 * Text labels like "Summarize" or "Web: Auto" were clipped on narrow screens,
 * so every card action is now a drawn icon. Each icon is a few vector strokes
 * on a rounded background: no image files, no extra dependencies.
 *
 * Accessibility: every button sets `contentDescription`, and it reports its
 * pressed state with an alpha change, so TalkBack reads a clear name.
 */
class OverlayIconButton(context: Context) : View(context) {

  /** Icon name: send, stop, play, pause, open, summarize, reply, … */
  var icon: String = ICON_SEND
    set(value) {
      if (field != value) {
        field = value
        invalidate()
      }
    }

  /** TalkBack text. Set the same time as the icon. */
  var label: String = ""
    set(value) {
      field = value
      contentDescription = value
    }

  var fillColor: Int = 0
    set(value) {
      field = value
      invalidate()
    }

  var strokeColor: Int = 0
    set(value) {
      field = value
      invalidate()
    }

  var iconColor: Int = 0
    set(value) {
      field = value
      invalidate()
    }

  /** Primary fill, for the Send button and a highlighted chip. */
  var highlighted: Boolean = false
    set(value) {
      if (field != value) {
        field = value
        invalidate()
      }
    }

  private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeCap = Paint.Cap.ROUND
    strokeJoin = Paint.Join.ROUND
  }
  private val iconPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    strokeCap = Paint.Cap.ROUND
    strokeJoin = Paint.Join.ROUND
  }
  private val path = Path()
  private val frame = RectF()

  init {
    isClickable = true
    isFocusable = true
    contentDescription = ""
    minimumWidth = dp(40)
    minimumHeight = dp(40)
    setLayerType(View.LAYER_TYPE_HARDWARE, null)
    background = null
  }

  /** Set the icon and its spoken label together. */
  fun setIcon(name: String, description: String) {
    icon = name
    label = description
  }

  private fun dp(value: Int): Int =
    TypedValue.applyDimension(
      TypedValue.COMPLEX_UNIT_DIP,
      value.toFloat(),
      resources.displayMetrics,
    ).toInt()

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    val width = resolveSize(minimumWidth, widthMeasureSpec)
    val height = resolveSize(minimumHeight, heightMeasureSpec)
    setMeasuredDimension(width, height)
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val radius = dp(12).toFloat()
    frame.set(0f, 0f, width.toFloat(), height.toFloat())
    fillPaint.color = fillColor
    canvas.drawRoundRect(frame, radius, radius, fillPaint)
    if (strokeColor != 0) {
      strokePaint.color = strokeColor
      strokePaint.strokeWidth = dp(1).toFloat()
      canvas.drawRoundRect(frame, radius, radius, strokePaint)
    }

    val size = minOf(width, height) * 0.52f
    val left = (width - size) / 2f
    val top = (height - size) / 2f
    iconPaint.color = iconColor
    iconPaint.strokeWidth = dp(2).toFloat()
    iconPaint.style = if (isFilledIcon(icon)) Paint.Style.FILL else Paint.Style.STROKE
    drawIcon(canvas, left, top, size)
  }

  private fun isFilledIcon(name: String): Boolean = name == ICON_STOP ||
    name == ICON_PLAY ||
    name == ICON_SEND ||
    name == ICON_PAUSE ||
    name == ICON_PIN

  private fun drawIcon(canvas: Canvas, left: Float, top: Float, size: Float) {
    val right = left + size
    val bottom = top + size
    val cx = left + size / 2f
    val cy = top + size / 2f
    val thin = size * 0.4f
    when (icon) {
      ICON_SEND -> {
        path.reset()
        path.moveTo(left + size * 0.08f, top + size * 0.18f)
        path.lineTo(right - size * 0.04f, cy)
        path.lineTo(left + size * 0.08f, bottom - size * 0.18f)
        path.lineTo(left + size * 0.30f, cy)
        path.close()
        canvas.drawPath(path, iconPaint)
      }
      ICON_STOP -> {
        frame.set(cx - size * 0.24f, cy - size * 0.24f, cx + size * 0.24f, cy + size * 0.24f)
        canvas.drawRoundRect(frame, size * 0.08f, size * 0.08f, iconPaint)
      }
      ICON_PLAY -> {
        path.reset()
        path.moveTo(left + size * 0.22f, top + size * 0.12f)
        path.lineTo(right - size * 0.08f, cy)
        path.lineTo(left + size * 0.22f, bottom - size * 0.12f)
        path.close()
        canvas.drawPath(path, iconPaint)
      }
      ICON_PAUSE -> {
        frame.set(cx - size * 0.22f, top + size * 0.14f, cx - size * 0.06f, bottom - size * 0.14f)
        canvas.drawRoundRect(frame, size * 0.04f, size * 0.04f, iconPaint)
        frame.set(cx + size * 0.06f, top + size * 0.14f, cx + size * 0.22f, bottom - size * 0.14f)
        canvas.drawRoundRect(frame, size * 0.04f, size * 0.04f, iconPaint)
      }
      ICON_OPEN -> {
        // A box with an arrow leaving it.
        path.reset()
        path.moveTo(left + size * 0.12f, top + size * 0.38f)
        path.lineTo(left + size * 0.12f, bottom - size * 0.12f)
        path.lineTo(right - size * 0.38f, bottom - size * 0.12f)
        path.lineTo(right - size * 0.38f, top + size * 0.58f)
        canvas.drawPath(path, iconPaint)
        path.reset()
        path.moveTo(cx - size * 0.06f, bottom - size * 0.44f)
        path.lineTo(right - size * 0.10f, top + size * 0.14f)
        canvas.drawPath(path, iconPaint)
        path.reset()
        path.moveTo(cx + size * 0.10f, top + size * 0.14f)
        path.lineTo(right - size * 0.10f, top + size * 0.14f)
        path.lineTo(right - size * 0.10f, top + size * 0.36f)
        canvas.drawPath(path, iconPaint)
      }
      ICON_SUMMARIZE -> {
        stroke(0.12f, 0.24f, 0.88f, 0.24f, left, top, size, canvas)
        stroke(0.12f, 0.50f, 0.72f, 0.50f, left, top, size, canvas)
        stroke(0.12f, 0.76f, 0.88f, 0.76f, left, top, size, canvas)
      }
      ICON_REPLY -> {
        path.reset()
        path.moveTo(left + size * 0.16f, top + size * 0.46f)
        path.quadTo(cx + size * 0.06f, top + size * 0.18f, right - size * 0.12f, top + size * 0.30f)
        canvas.drawPath(path, iconPaint)
        path.reset()
        path.moveTo(left + size * 0.16f, top + size * 0.46f)
        path.lineTo(left + size * 0.36f, top + size * 0.24f)
        path.moveTo(left + size * 0.16f, top + size * 0.46f)
        path.lineTo(left + size * 0.38f, top + size * 0.62f)
        canvas.drawPath(path, iconPaint)
        stroke(0.16f, 0.78f, 0.84f, 0.78f, left, top, size, canvas)
      }
      ICON_TRANSLATE -> {
        // Letter A plus a small line, the usual translate mark.
        path.reset()
        path.moveTo(left + size * 0.16f, top + size * 0.56f)
        path.lineTo(left + size * 0.36f, top + size * 0.14f)
        path.lineTo(left + size * 0.56f, top + size * 0.56f)
        canvas.drawPath(path, iconPaint)
        stroke(0.24f, 0.40f, 0.48f, 0.40f, left, top, size, canvas)
        stroke(0.10f, 0.76f, 0.60f, 0.76f, left, top, size, canvas)
        stroke(0.64f, 0.60f, 0.92f, 0.60f, left, top, size, canvas)
        stroke(0.78f, 0.60f, 0.78f, 0.86f, left, top, size, canvas)
      }
      ICON_EXPLAIN -> {
        frame.set(cx - thin * 0.7f, top + size * 0.10f, cx + thin * 0.7f, top + size * 0.58f)
        canvas.drawOval(frame, iconPaint)
        stroke(0.42f, 0.64f, 0.42f, 0.80f, left, top, size, canvas)
        stroke(0.58f, 0.64f, 0.58f, 0.80f, left, top, size, canvas)
        stroke(0.42f, 0.88f, 0.58f, 0.88f, left, top, size, canvas)
        stroke(0.36f, 0.14f, 0.20f, 0.04f, left, top, size, canvas)
        stroke(0.64f, 0.14f, 0.80f, 0.04f, left, top, size, canvas)
      }
      ICON_READ -> {
        path.reset()
        path.moveTo(left + size * 0.08f, cy)
        path.quadTo(cx, top + size * 0.14f, right - size * 0.08f, cy)
        path.quadTo(cx, bottom - size * 0.14f, left + size * 0.08f, cy)
        canvas.drawPath(path, iconPaint)
        iconPaint.style = Paint.Style.FILL
        canvas.drawCircle(cx, cy, size * 0.10f, iconPaint)
        iconPaint.style = Paint.Style.STROKE
      }
      ICON_WEB -> {
        canvas.drawCircle(cx, cy, size * 0.38f, iconPaint)
        stroke(0.12f, 0.50f, 0.88f, 0.50f, left, top, size, canvas)
        frame.set(cx - size * 0.18f, cy - size * 0.37f, cx + size * 0.18f, cy + size * 0.37f)
        canvas.drawOval(frame, iconPaint)
      }
      ICON_NEW -> {
        stroke(0.50f, 0.16f, 0.50f, 0.84f, left, top, size, canvas)
        stroke(0.16f, 0.50f, 0.84f, 0.50f, left, top, size, canvas)
      }
      ICON_MIC -> {
        frame.set(cx - size * 0.14f, top + size * 0.08f, cx + size * 0.14f, top + size * 0.62f)
        canvas.drawRoundRect(frame, size * 0.14f, size * 0.14f, iconPaint)
        path.reset()
        path.moveTo(cx - size * 0.28f, top + size * 0.46f)
        path.quadTo(cx, bottom - size * 0.02f, cx + size * 0.28f, top + size * 0.46f)
        canvas.drawPath(path, iconPaint)
        stroke(0.50f, 0.74f, 0.50f, 0.90f, left, top, size, canvas)
      }
      ICON_OFF -> {
        canvas.drawCircle(cx, cy, size * 0.38f, iconPaint)
        stroke(0.16f, 0.84f, 0.84f, 0.16f, left, top, size, canvas)
      }
      ICON_PIN -> {
        path.reset()
        path.moveTo(cx - size * 0.22f, top + size * 0.12f)
        path.lineTo(cx + size * 0.22f, top + size * 0.12f)
        path.lineTo(cx + size * 0.10f, top + size * 0.48f)
        path.lineTo(cx + size * 0.10f, top + size * 0.66f)
        path.lineTo(cx - size * 0.10f, top + size * 0.66f)
        path.lineTo(cx - size * 0.10f, top + size * 0.48f)
        path.close()
        canvas.drawPath(path, iconPaint)
        stroke(0.50f, 0.66f, 0.50f, 0.92f, left, top, size, canvas)
      }
      ICON_COPY -> {
        frame.set(left + size * 0.10f, top + size * 0.22f, right - size * 0.28f, bottom - size * 0.10f)
        canvas.drawRoundRect(frame, size * 0.08f, size * 0.08f, iconPaint)
        frame.set(left + size * 0.30f, top + size * 0.10f, right - size * 0.08f, bottom - size * 0.34f)
        canvas.drawRoundRect(frame, size * 0.08f, size * 0.08f, iconPaint)
      }
      ICON_SHARE -> {
        iconPaint.style = Paint.Style.FILL
        canvas.drawCircle(right - size * 0.18f, top + size * 0.22f, size * 0.11f, iconPaint)
        canvas.drawCircle(right - size * 0.18f, bottom - size * 0.22f, size * 0.11f, iconPaint)
        canvas.drawCircle(left + size * 0.18f, cy, size * 0.11f, iconPaint)
        iconPaint.style = Paint.Style.STROKE
        stroke(0.30f, 0.44f, 0.70f, 0.30f, left, top, size, canvas)
        stroke(0.30f, 0.56f, 0.70f, 0.70f, left, top, size, canvas)
      }
      ICON_PASTE -> {
        frame.set(left + size * 0.16f, top + size * 0.18f, right - size * 0.16f, bottom - size * 0.10f)
        canvas.drawRoundRect(frame, size * 0.08f, size * 0.08f, iconPaint)
        frame.set(cx - size * 0.16f, top + size * 0.08f, cx + size * 0.16f, top + size * 0.26f)
        canvas.drawRoundRect(frame, size * 0.05f, size * 0.05f, iconPaint)
      }
      else -> {
        canvas.drawCircle(cx, cy, size * 0.10f, iconPaint)
      }
    }
  }

  private fun stroke(
    fromX: Float,
    fromY: Float,
    toX: Float,
    toY: Float,
    left: Float,
    top: Float,
    size: Float,
    canvas: Canvas,
  ) {
    path.reset()
    path.moveTo(left + size * fromX, top + size * fromY)
    path.lineTo(left + size * toX, top + size * toY)
    canvas.drawPath(path, iconPaint)
  }

  companion object {
    const val ICON_SEND = "send"
    const val ICON_STOP = "stop"
    const val ICON_PLAY = "play"
    const val ICON_PAUSE = "pause"
    const val ICON_OPEN = "open"
    const val ICON_SUMMARIZE = "summarize"
    const val ICON_REPLY = "reply"
    const val ICON_TRANSLATE = "translate"
    const val ICON_EXPLAIN = "explain"
    const val ICON_READ = "read"
    const val ICON_WEB = "web"
    const val ICON_NEW = "new"
    const val ICON_MIC = "mic"
    const val ICON_OFF = "off"
    const val ICON_PIN = "pin"
    const val ICON_COPY = "copy"
    const val ICON_SHARE = "share"
    const val ICON_PASTE = "paste"
  }
}
