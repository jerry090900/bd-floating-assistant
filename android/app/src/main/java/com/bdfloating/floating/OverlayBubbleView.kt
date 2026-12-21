package com.bdfloating.floating

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.AnimatedImageDrawable
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.os.Build
import android.os.SystemClock
import android.util.TypedValue
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewOutlineProvider
import kotlin.math.hypot

/**
 * Draggable circular bubble. The service owns the window; this view only reports
 * touches so WindowManager position updates stay in one place.
 *
 * Gestures, coordinated here so they never fight:
 * - single tap: open/close the expanded card
 * - double tap: quick actions menu (includes Hide)
 * - press and hold: live voice + screen caption, release asks and speaks
 * - drag: move (the service snaps it to the nearest screen edge)
 *
 * Size and opacity are owned by the service (`applyBubbleAppearance`).
 */
class OverlayBubbleView(context: Context) : View(context) {

  interface Listener {
    fun onBubbleTap()
    fun onBubbleDoubleTap()
    fun onBubbleHoldStart()
    fun onBubbleHoldEnd()
    fun onBubbleHoldCancel()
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

  /** "idle", "thinking" or "speaking": shown as a ring + small status dot. */
  var statusState: String = "idle"
    set(value) {
      val next = if (value == "thinking" || value == "speaking") value else "idle"
      if (field != next) {
        field = next
        invalidate()
      }
    }

  /** Bubble diameter in dp: 44 – 76, default 56. Set by the service. */
  var bubbleSizeDp: Int = DEFAULT_SIZE_DP
    set(value) {
      val next = value.coerceIn(MIN_SIZE_DP, MAX_SIZE_DP)
      if (next != field) {
        field = next
        requestLayout()
        invalidate()
      }
    }

  val bubbleSizePx: Int
    get() = dp(bubbleSizeDp)

  private val density = resources.displayMetrics.density
  private val circlePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.FILL
  }
  private val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeWidth = dp(2).toFloat()
  }
  private val badgePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.FILL
  }
  private val badgeBorderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.FILL
  }
  private val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    textAlign = Paint.Align.CENTER
    typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
    textSize = sp(15f)
  }
  private val scrimPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.FILL
  }
  private val clipPath = Path()
  private val avatarRect = RectF()
  private var avatarDrawable: Drawable? = null
  private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
  private val longPressTimeout = ViewConfiguration.getLongPressTimeout().toLong()
  private val doubleTapTimeout = ViewConfiguration.getDoubleTapTimeout().toLong()
  private val doubleTapSlop = dp(28).toFloat()
  private val textBounds = Rect()

  private var downRawX = 0f
  private var downRawY = 0f
  private var lastRawX = 0f
  private var lastRawY = 0f
  private var isDown = false
  private var dragging = false
  private var pressed = false
  private var holding = false
  private var doubleTapCandidate = false
  private var lastTapUpAt = 0L

  private val holdRunnable = Runnable {
    if (isDown && !dragging && !holding) {
      holding = true
      pressed = false
      invalidate()
      performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
      listener?.onBubbleHoldStart()
    }
  }

  // A single tap waits one double-tap window, so a double tap never toggles
  // the card first.
  private val singleTapRunnable = Runnable {
    if (!holding) {
      lastTapUpAt = 0L
      listener?.onBubbleTap()
    }
  }

  init {
    isClickable = true
    isFocusable = false
    refreshAvatar()
    contentDescription =
      "BD Assistant floating bubble. Tap to open, double tap for actions, hold to talk."
    elevation = dp(8).toFloat()
    outlineProvider = object : ViewOutlineProvider() {
      override fun getOutline(view: View, outline: android.graphics.Outline) {
        val inset = dp(4)
        outline.setOval(inset, inset, view.width - inset, view.height - inset)
      }
    }
    setLayerType(View.LAYER_TYPE_HARDWARE, null)
  }

  /**
   * Load the private custom bubble image (animated GIF or still bitmap) or
   * fall back to the drawn "BD" badge. Old drawables are stopped before a
   * reload so no animation runs in the background.
   */
  fun refreshAvatar() {
    stopAvatarAnimation()
    val old = avatarDrawable
    avatarDrawable = null
    recycleAvatarDrawable(old)
    avatarDrawable = FloatingAssistantAvatar.loadCustomBubbleDrawable(
      context,
      FloatingAssistantAvatar.CUSTOM_BUBBLE_PX,
    )
    if (isAttachedToWindow && visibility == View.VISIBLE) {
      startAvatarAnimation()
    }
    invalidate()
  }

  /** Play the GIF only while the bubble is on screen. */
  fun startAvatarAnimation() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
      return
    }
    val animated = avatarDrawable as? AnimatedImageDrawable ?: return
    runCatching { animated.start() }
  }

  /** Stop the GIF when the bubble is hidden or removed (saves RAM). */
  fun stopAvatarAnimation() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
      return
    }
    val animated = avatarDrawable as? AnimatedImageDrawable ?: return
    runCatching { animated.stop() }
  }

  /** Release the avatar drawable when the overlay stops. */
  fun releaseAvatar() {
    stopAvatarAnimation()
    val old = avatarDrawable
    avatarDrawable = null
    recycleAvatarDrawable(old)
  }

  private fun recycleAvatarDrawable(drawable: Drawable?) {
    if (drawable == null) {
      return
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      val animated = drawable as? AnimatedImageDrawable
      if (animated != null) {
        // Stopping frees the animation work; the GC frees the frames.
        runCatching { animated.stop() }
        return
      }
    }
    val bitmapDrawable = drawable as? BitmapDrawable ?: return
    val bitmap = bitmapDrawable.bitmap
    if (bitmap != null && !bitmap.isRecycled) {
      bitmap.recycle()
    }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    startAvatarAnimation()
  }

  override fun onDetachedFromWindow() {
    stopAvatarAnimation()
    super.onDetachedFromWindow()
  }

  override fun onWindowVisibilityChanged(visibility: Int) {
    super.onWindowVisibilityChanged(visibility)
    if (visibility == View.VISIBLE) {
      startAvatarAnimation()
    } else {
      stopAvatarAnimation()
    }
  }

  override fun onVisibilityChanged(changedView: View, visibility: Int) {
    super.onVisibilityChanged(changedView, visibility)
    if (visibility == View.VISIBLE) {
      startAvatarAnimation()
    } else {
      stopAvatarAnimation()
    }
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

    // Keep the "BD" label in proportion with the bubble size.
    labelPaint.textSize = sp(bubbleSizeDp * 0.27f)

    val avatar = avatarDrawable
    if (avatar != null) {
      // Circular-cropped private custom bubble image (GIF or still).
      clipPath.reset()
      clipPath.addCircle(cx, cy, radius, Path.Direction.CW)
      val saveCount = canvas.save()
      canvas.clipPath(clipPath)
      avatarRect.set(cx - radius, cy - radius, cx + radius, cy + radius)
      avatar.setBounds(
        avatarRect.left.toInt(),
        avatarRect.top.toInt(),
        avatarRect.right.toInt(),
        avatarRect.bottom.toInt(),
      )
      avatar.draw(canvas)
      if (pressed) {
        scrimPaint.color = Color.argb(70, 0, 0, 0)
        canvas.drawCircle(cx, cy, radius, scrimPaint)
      }
      canvas.restoreToCount(saveCount)
    } else {
      // Default crisp theme-aware "BD" badge.
      circlePaint.color = if (pressed) palette.primaryDark else palette.primary
      canvas.drawCircle(cx, cy, radius, circlePaint)
      labelPaint.color = palette.onPrimary
      val label = "BD"
      labelPaint.getTextBounds(label, 0, label.length, textBounds)
      val baseline = cy - (labelPaint.ascent() + labelPaint.descent()) / 2f
      canvas.drawText(label, cx, baseline, labelPaint)
    }

    val statusColor = when (statusState) {
      "thinking" -> palette.info
      "speaking" -> palette.success
      else -> null
    }
    if (statusColor != null) {
      ringPaint.color = statusColor
      ringPaint.strokeWidth = dp(3).toFloat()
    } else {
      ringPaint.color = if (avatar != null) palette.surface else palette.onPrimary
      ringPaint.alpha = if (avatar != null) 230 else if (pressed) 70 else 36
      ringPaint.strokeWidth = dp(2).toFloat()
    }
    canvas.drawCircle(cx, cy, radius - dp(1), ringPaint)
    ringPaint.alpha = 255

    if (statusColor != null) {
      val badgeRadius = dp(6).toFloat()
      val badgeCx = cx + radius * 0.72f
      val badgeCy = cy + radius * 0.72f
      badgeBorderPaint.color = palette.surface
      canvas.drawCircle(badgeCx, badgeCy, badgeRadius + dp(2), badgeBorderPaint)
      badgePaint.color = statusColor
      canvas.drawCircle(badgeCx, badgeCy, badgeRadius, badgePaint)
    }
  }

  override fun onTouchEvent(event: MotionEvent): Boolean {
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        isDown = true
        dragging = false
        pressed = true
        holding = false
        val now = SystemClock.uptimeMillis()
        doubleTapCandidate =
          now - lastTapUpAt in 1..doubleTapTimeout &&
            hypot(
              (event.rawX - lastRawX).toDouble(),
              (event.rawY - lastRawY).toDouble(),
            ) <= doubleTapSlop
        if (doubleTapCandidate) {
          removeCallbacks(singleTapRunnable)
        }
        downRawX = event.rawX
        downRawY = event.rawY
        lastRawX = event.rawX
        lastRawY = event.rawY
        invalidate()
        removeCallbacks(holdRunnable)
        postDelayed(holdRunnable, longPressTimeout)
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
          doubleTapCandidate = false
          removeCallbacks(holdRunnable)
          removeCallbacks(singleTapRunnable)
          if (holding) {
            holding = false
            invalidate()
            listener?.onBubbleHoldCancel()
          }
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
        removeCallbacks(holdRunnable)
        val wasDragging = dragging
        val wasHolding = holding
        val wasDoubleTap = doubleTapCandidate
        dragging = false
        holding = false
        doubleTapCandidate = false
        if (wasDragging) {
          lastTapUpAt = 0L
          listener?.onBubbleDragEnd(event.rawX, event.rawY)
        } else if (wasHolding) {
          lastTapUpAt = 0L
          listener?.onBubbleHoldEnd()
        } else if (wasDoubleTap) {
          lastTapUpAt = 0L
          performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
          listener?.onBubbleDoubleTap()
        } else {
          lastRawX = event.rawX
          lastRawY = event.rawY
          lastTapUpAt = SystemClock.uptimeMillis()
          removeCallbacks(singleTapRunnable)
          postDelayed(singleTapRunnable, doubleTapTimeout)
        }
        return true
      }

      MotionEvent.ACTION_CANCEL -> {
        if (isDown) {
          val wasDragging = dragging
          val wasHolding = holding
          isDown = false
          dragging = false
          pressed = false
          holding = false
          doubleTapCandidate = false
          lastTapUpAt = 0L
          removeCallbacks(holdRunnable)
          removeCallbacks(singleTapRunnable)
          invalidate()
          if (wasDragging) {
            listener?.onBubbleDragEnd(lastRawX, lastRawY)
          } else if (wasHolding) {
            listener?.onBubbleHoldCancel()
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

  companion object {
    const val MIN_SIZE_DP = 44
    const val MAX_SIZE_DP = 76
    const val DEFAULT_SIZE_DP = 56
  }
}
