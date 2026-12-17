package com.bdfloating.floating

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.Typeface
import android.util.TypedValue
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewOutlineProvider
import kotlin.math.hypot

/**
 * Draggable circular bubble. The service owns the window; this view only reports
 * touches so WindowManager position updates stay in one place.
 */
class OverlayBubbleView(context: Context) : View(context) {

  interface Listener {
    fun onBubbleTap()
    fun onBubbleDragStart(rawX: Float, rawY: Float)
    fun onBubbleDragMove(rawX: Float, rawY: Float)
    fun onBubbleDragEnd(rawX: Float, rawY: Float)
  }

  var listener: Listener? = null

  var palette: FloatingAssistantPalette = FloatingAssistantPalette.DARK
    set(value) {
      field = value
      invalidate()
    }

  val bubbleSizePx: Int = dp(60)

  private val density = resources.displayMetrics.density
  private val circlePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.FILL
  }
  private val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeWidth = dp(2).toFloat()
  }
  private val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    textAlign = Paint.Align.CENTER
    typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
    textSize = sp(15)
  }
  private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
  private val textBounds = Rect()

  private var downRawX = 0f
  private var downRawY = 0f
  private var lastRawX = 0f
  private var lastRawY = 0f
  private var isDown = false
  private var dragging = false
  private var pressed = false

  init {
    isClickable = true
    isFocusable = false
    contentDescription = "BD floating assistant. Tap to open, drag to move."
    elevation = dp(8).toFloat()
    outlineProvider = object : ViewOutlineProvider() {
      override fun getOutline(view: View, outline: android.graphics.Outline) {
        val inset = dp(4)
        outline.setOval(inset, inset, view.width - inset, view.height - inset)
      }
    }
    setLayerType(View.LAYER_TYPE_HARDWARE, null)
  }

  private fun dp(value: Int): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt()

  private fun sp(value: Float): Float =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, value, resources.displayMetrics)

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(bubbleSizePx, bubbleSizePx)
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val cx = width / 2f
    val cy = height / 2f
    val center = minOf(cx, cy)
    val radius = (center - dp(4)).coerceAtLeast(1f)

    circlePaint.color = if (pressed) palette.primaryDark else palette.primary
    canvas.drawCircle(cx, cy, radius, circlePaint)

    ringPaint.color = palette.onPrimary
    ringPaint.alpha = if (pressed) 70 else 36
    canvas.drawCircle(cx, cy, radius - dp(1), ringPaint)

    labelPaint.color = palette.onPrimary
    val label = "BD"
    labelPaint.getTextBounds(label, 0, label.length, textBounds)
    val baseline = cy - (labelPaint.ascent() + labelPaint.descent()) / 2f
    canvas.drawText(label, cx, baseline, labelPaint)
  }

  override fun onTouchEvent(event: MotionEvent): Boolean {
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        isDown = true
        dragging = false
        pressed = true
        downRawX = event.rawX
        downRawY = event.rawY
        lastRawX = event.rawX
        lastRawY = event.rawY
        invalidate()
        return true
      }

      MotionEvent.ACTION_MOVE -> {
        if (!isDown) {
          return false
        }
        val dx = event.rawX - downRawX
        val dy = event.rawY - downRawY
        if (!dragging && hypot(dx.toDouble(), dy.toDouble()) > touchSlop) {
          dragging = true
          pressed = false
          listener?.onBubbleDragStart(event.rawX, event.rawY)
        }
        if (dragging) {
          lastRawX = event.rawX
          lastRawY = event.rawY
          listener?.onBubbleDragMove(event.rawX, event.rawY)
        }
        return true
      }

      MotionEvent.ACTION_UP -> {
        if (!isDown) {
          return false
        }
        isDown = false
        pressed = false
        invalidate()
        val wasDragging = dragging
        dragging = false
        if (wasDragging) {
          listener?.onBubbleDragEnd(event.rawX, event.rawY)
        } else {
          performClick()
        }
        return true
      }

      MotionEvent.ACTION_CANCEL -> {
        if (isDown) {
          val wasDragging = dragging
          isDown = false
          dragging = false
          pressed = false
          invalidate()
          if (wasDragging) {
            listener?.onBubbleDragEnd(lastRawX, lastRawY)
          }
        }
        return true
      }
    }
    return super.onTouchEvent(event)
  }

  override fun performClick(): Boolean {
    super.performClick()
    listener?.onBubbleTap()
    return true
  }
}
