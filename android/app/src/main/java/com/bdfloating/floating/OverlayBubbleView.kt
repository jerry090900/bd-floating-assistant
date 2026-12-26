package com.bdfloating.floating

import android.animation.ValueAnimator
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.drawable.AnimatedImageDrawable
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import android.util.TypedValue
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import java.io.File
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.min
import kotlin.math.sin

/**
 * Clean, crisp floating bubble. The service owns the window; this view only
 * reports touches so WindowManager position updates stay in one place.
 *
 * Default look: a soft circle in the theme surface colour with a slim primary
 * ring and one primary indicator. The indicator is a dot when idle, a
 * rotating arc while thinking or searching, and a small equalizer while
 * speaking.
 *
 * A user-picked `.gif` or `.png` replaces the drawn circle, drawn uncropped
 * with its transparent background kept. The GIF plays only while the bubble is
 * visible and is stopped when hidden or on `onDestroy`.
 *
 * Gestures:
 * - single tap: stop speech, else open/close the chat card
 * - double tap: quick actions menu (includes Hide and Stop)
 * - press and hold: live voice + screen caption
 * - drag: move (the service snaps it to the nearest left or right edge)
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

  /** "idle", "thinking", "speaking", "searching" or "reading". */
  var statusState: String = "idle"
    set(value) {
      val next = when (value) {
        "thinking", "speaking", "searching", "reading" -> value
        else -> "idle"
      }
      if (field != next) {
        field = next
        contentDescription = describeBubble()
        updateAnimator()
        invalidate()
      }
    }

  private fun describeBubble(): String {
    if (overlayMode == MODE_EDGE_HANDLE) {
      return "BD Assistant edge handle. Tap or swipe inward to open, hold to talk, double tap for actions."
    }
    if (overlayMode == MODE_CHARACTER) {
      return "BD Assistant character. Tap to open, double tap for actions, hold to talk."
    }
    val state = when (statusState) {
      "thinking" -> "Thinking"
      "speaking" -> "Speaking"
      "searching" -> "Searching the web"
      "reading" -> "Reading the screen"
      else -> "Ready"
    }
    return "BD Assistant bubble, $state. Tap to open, double tap for actions, hold to talk."
  }

  /** Bubble diameter in dp: 44 – 76, default 60. Set by the service. */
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

  /**
   * One of `bubble`, `edge_handle` or `character`
   * (see `src/floating/overlayStyle.ts`). The window size follows it.
   */
  var overlayMode: String = MODE_BUBBLE
    set(value) {
      val next = when (value) {
        MODE_EDGE_HANDLE, MODE_CHARACTER -> value
        else -> MODE_BUBBLE
      }
      if (field != next) {
        field = next
        contentDescription = describeBubble()
        requestLayout()
        // Rebuild the sprite renderer or the custom image for the new style.
        refreshAvatar()
      }
    }

  /** Height of the edge handle pill, 72 – 220 dp. */
  var edgeHandleHeightDp: Int = EDGE_HANDLE_HEIGHT_DP
    set(value) {
      val next = value.coerceIn(EDGE_HANDLE_HEIGHT_MIN_DP, EDGE_HANDLE_HEIGHT_MAX_DP)
      if (next != field) {
        field = next
        requestLayout()
        invalidate()
      }
    }

  /** Window width: the handle is a slim bar, the other styles are square. */
  val windowWidthPx: Int
    get() = if (overlayMode == MODE_EDGE_HANDLE) dp(EDGE_HANDLE_WIDTH_DP) else bubbleSizePx

  /** Window height: the handle uses its own height setting. */
  val windowHeightPx: Int
    get() = if (overlayMode == MODE_EDGE_HANDLE) dp(edgeHandleHeightDp) else bubbleSizePx

  /**
   * Folder that holds the active pack (`filesDir/assistants/<id>/`). Set by
   * the service; the character style draws this pack's 12 sheets.
   */
  var assistantPackDir: File? = null
    set(value) {
      if (field?.absolutePath != value?.absolutePath) {
        field = value
        refreshAvatar()
      }
    }

  /** One of the 12 assistant states (`AssistantPackFormat.STATES`). */
  var assistantState: String = "idle"
    set(value) {
      val clean = if (value in AssistantPackFormat.STATES) value else "idle"
      if (field != clean) {
        field = clean
        spriteRenderer?.setState(clean)
        updateAnimator()
        invalidate()
      }
    }

  /** True when the assistant sits on the right edge, so Rem faces inward. */
  var mirrored: Boolean = false
    set(value) {
      if (field != value) {
        field = value
        invalidate()
      }
    }

  private var spriteRenderer: AssistantSpriteRenderer? = null

  private val frame = RectF()
  private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
  private val indicatorPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private var avatarDrawable: Drawable? = null
  private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
  private val longPressTimeout = ViewConfiguration.getLongPressTimeout().toLong()
  private val doubleTapTimeout = ViewConfiguration.getDoubleTapTimeout().toLong()
  private val doubleTapSlop = dp(28).toFloat()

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

  // One animator drives the indicator, so the frame rate stays smooth.
  private var animator: ValueAnimator? = null
  private var screenOn = true
  private var phase = 0f

  private val screenReceiver = object : BroadcastReceiver() {
    override fun onReceive(receiverContext: Context?, intent: Intent?) {
      when (intent?.action) {
        Intent.ACTION_SCREEN_OFF, Intent.ACTION_USER_PRESENT -> {
          screenOn = intent.action != Intent.ACTION_SCREEN_OFF
          updateAnimator()
        }
        Intent.ACTION_SCREEN_ON -> {
          screenOn = true
          updateAnimator()
        }
      }
    }
  }
  private var receiverRegistered = false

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
    background = null
    elevation = 0f
    refreshAvatar()
    contentDescription = describeBubble()
    // Hardware layer: the bubble is redrawn from cached display lists.
    setLayerType(View.LAYER_TYPE_HARDWARE, null)
  }

  /**
   * Load the private custom bubble image (animated GIF or still bitmap), or
   * keep the drawn circle when there is none. Old drawables are stopped before
   * a reload so no animation runs in the background.
   */
  fun refreshAvatar() {
    stopAvatarAnimation()
    val old = avatarDrawable
    avatarDrawable = null
    recycleAvatarDrawable(old)
    spriteRenderer?.release()
    spriteRenderer = null
    val packDir = assistantPackDir
    if (overlayMode == MODE_CHARACTER && packDir != null) {
      // Only the active state's sheet is decoded (max 256 px per frame).
      spriteRenderer = AssistantSpriteRenderer(packDir).also {
        it.setState(assistantState)
      }
      if (spriteRenderer?.hasFrames() == true) {
        FloatingDebugLog.log("[OVERLAY]", "sprite sheet loaded: $assistantState")
      } else {
        // The pack folder exists but the sheet did not decode: this is the
        // usual reason "Rem looks wrong".
        FloatingDebugLog.log(
          "[OVERLAY]",
          "sprite fallback for state=$assistantState dir=${packDir.name}",
        )
      }
    } else {
      avatarDrawable = FloatingAssistantAvatar.loadCustomBubbleDrawable(
        context,
        FloatingAssistantAvatar.CUSTOM_BUBBLE_PX,
      )
      if (overlayMode == MODE_CHARACTER) {
        FloatingDebugLog.log("[OVERLAY]", "character mode has no pack dir; drawn bubble")
      }
    }
    if (isAttachedToWindow && visibility == View.VISIBLE) {
      startAvatarAnimation()
    }
    updateAnimator()
    invalidate()
  }

  /** True when the user picked their own image or Rem is drawing. */
  fun hasCustomAvatar(): Boolean =
    avatarDrawable != null || spriteRenderer?.hasFrames() == true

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

  /** Release the avatar drawable and sprite frames when the overlay stops. */
  fun releaseAvatar() {
    stopAnimator()
    stopAvatarAnimation()
    spriteRenderer?.release()
    spriteRenderer = null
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

  // ---------------------------------------------------------------------------
  // Cheap indicator animation (hardware layer only, no window updates)
  // ---------------------------------------------------------------------------

  /** Android Reduce Motion (`ANIMATOR_DURATION_SCALE == 0`) pauses frames. */
  private fun animationsAllowed(): Boolean = try {
    Settings.Global.getFloat(
      context.contentResolver,
      Settings.Global.ANIMATOR_DURATION_SCALE,
      1f,
    ) != 0f
  } catch (_: Throwable) {
    true
  }

  private fun updateAnimator() {
    val visibleNow = isAttachedToWindow &&
      visibility == View.VISIBLE &&
      windowVisibility == View.VISIBLE &&
      screenOn
    val spriteActive = overlayMode == MODE_CHARACTER && spriteRenderer?.hasFrames() == true
    val shouldRun = if (spriteActive) {
      // Sprite frames pause when hidden, screen off or Reduce Motion is on.
      visibleNow && animationsAllowed()
    } else {
      visibleNow &&
        avatarDrawable == null &&
        statusState != "idle" &&
        animationsAllowed()
    }
    if (shouldRun) {
      startAnimator()
    } else {
      stopAnimator()
    }
  }

  private fun startAnimator() {
    if (animator != null) {
      return
    }
    val loop = ValueAnimator.ofFloat(0f, 1f).apply {
      duration = LOOP_MS
      repeatCount = ValueAnimator.INFINITE
      repeatMode = ValueAnimator.RESTART
      addUpdateListener { animation ->
        phase = animation.animatedValue as Float
        val sprite = spriteRenderer
        if (sprite != null && sprite.hasFrames()) {
          if (sprite.advance(SystemClock.uptimeMillis())) {
            invalidate()
          }
        } else {
          invalidate()
        }
      }
      start()
    }
    animator = loop
  }

  private fun stopAnimator() {
    animator?.cancel()
    animator = null
    phase = 0f
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    if (!receiverRegistered) {
      runCatching {
        val filter = IntentFilter().apply {
          addAction(Intent.ACTION_SCREEN_OFF)
          addAction(Intent.ACTION_SCREEN_ON)
          addAction(Intent.ACTION_USER_PRESENT)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          context.registerReceiver(screenReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
          @Suppress("UnspecifiedRegisterReceiverFlag")
          context.registerReceiver(screenReceiver, filter)
        }
        receiverRegistered = true
      }
    }
    startAvatarAnimation()
    updateAnimator()
  }

  override fun onDetachedFromWindow() {
    stopAnimator()
    stopAvatarAnimation()
    if (receiverRegistered) {
      receiverRegistered = false
      runCatching { context.unregisterReceiver(screenReceiver) }
    }
    super.onDetachedFromWindow()
  }

  override fun onWindowVisibilityChanged(visibility: Int) {
    super.onWindowVisibilityChanged(visibility)
    if (visibility == View.VISIBLE) {
      startAvatarAnimation()
    } else {
      stopAvatarAnimation()
    }
    updateAnimator()
  }

  override fun onVisibilityChanged(changedView: View, visibility: Int) {
    super.onVisibilityChanged(changedView, visibility)
    if (visibility == View.VISIBLE) {
      startAvatarAnimation()
    } else {
      stopAvatarAnimation()
    }
    updateAnimator()
  }

  private fun dp(value: Int): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt()

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(windowWidthPx, windowHeightPx)
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val cx = width / 2f
    val cy = height / 2f

    if (overlayMode == MODE_EDGE_HANDLE) {
      drawEdgeHandle(canvas, cx, cy)
      return
    }

    // Rem: full body, fitCenter, mirrored on the right edge.
    val sprite = spriteRenderer
    if (overlayMode == MODE_CHARACTER && sprite != null && sprite.hasFrames()) {
      val inset = dp(2).toFloat()
      frame.set(inset, inset, width - inset, height - inset)
      if (sprite.draw(canvas, frame, mirrored)) {
        if (pressed) {
          fillPaint.color = Color.argb(48, 0, 0, 0)
          canvas.drawRoundRect(frame, dp(12).toFloat(), dp(12).toFloat(), fillPaint)
        }
        return
      }
    }

    val avatar = avatarDrawable
    if (avatar != null) {
      // Uncropped, aspect ratio kept, transparent background preserved.
      val intrinsicW = avatar.intrinsicWidth.coerceAtLeast(1)
      val intrinsicH = avatar.intrinsicHeight.coerceAtLeast(1)
      val scale = min(width.toFloat() / intrinsicW, height.toFloat() / intrinsicH)
      val drawW = intrinsicW * scale
      val drawH = intrinsicH * scale
      frame.set(cx - drawW / 2f, cy - drawH / 2f, cx + drawW / 2f, cy + drawH / 2f)
      avatar.setBounds(
        frame.left.toInt(),
        frame.top.toInt(),
        frame.right.toInt(),
        frame.bottom.toInt(),
      )
      avatar.draw(canvas)
      if (pressed) {
        fillPaint.color = Color.argb(48, 0, 0, 0)
        canvas.drawRoundRect(frame, dp(12).toFloat(), dp(12).toFloat(), fillPaint)
      }
      return
    }

    val radius = min(cx, cy) - dp(2)
    // Soft surface disc plus a slim primary ring.
    fillPaint.color = palette.surface
    canvas.drawCircle(cx, cy, radius, fillPaint)
    ringPaint.color = palette.border
    ringPaint.strokeWidth = dp(1).toFloat()
    canvas.drawCircle(cx, cy, radius, ringPaint)

    val inner = radius * 0.56f
    when (statusState) {
      "thinking", "searching", "reading" -> {
        // A rotating primary arc: work in progress.
        ringPaint.color = palette.primary
        ringPaint.strokeWidth = dp(3).toFloat()
        ringPaint.strokeCap = Paint.Cap.ROUND
        frame.set(cx - inner, cy - inner, cx + inner, cy + inner)
        canvas.drawArc(frame, phase * 360f - 90f, 110f, false, ringPaint)
        ringPaint.strokeCap = Paint.Cap.BUTT
      }
      "speaking" -> {
        // Three small bars that move like a voice.
        indicatorPaint.color = palette.primary
        val barWidth = radius * 0.16f
        val gap = barWidth * 0.9f
        val base = cy + radius * 0.22f
        val heights = listOf(
          radius * (0.28f + 0.34f * abs(sin(phase * Math.PI * 2))).toFloat(),
          radius * (0.34f + 0.42f * abs(sin(phase * Math.PI * 2 + 1.1))).toFloat(),
          radius * (0.26f + 0.30f * abs(sin(phase * Math.PI * 2 + 2.2))).toFloat(),
        )
        heights.forEachIndexed { index, barHeight ->
          val left = cx - (barWidth * 1.5f + gap) + index * (barWidth + gap)
          frame.set(left, base - barHeight, left + barWidth, base)
          canvas.drawRoundRect(frame, barWidth / 2f, barWidth / 2f, indicatorPaint)
        }
      }
      else -> {
        indicatorPaint.color = palette.primary
        canvas.drawCircle(cx, cy, radius * 0.26f, indicatorPaint)
      }
    }

    if (pressed) {
      fillPaint.color = Color.argb(36, 0, 0, 0)
      canvas.drawCircle(cx, cy, radius, fillPaint)
    }
  }

  /**
   * A slim, translucent pill flush with the screen edge. The grip dots and the
   * status dot are the only ink, so it stays quiet over a video.
   */
  private fun drawEdgeHandle(canvas: Canvas, cx: Float, cy: Float) {
    val corner = min(width, dp(EDGE_HANDLE_CORNER_DP)).toFloat()
    frame.set(0f, 0f, width.toFloat(), height.toFloat())
    fillPaint.color = palette.surface
    canvas.drawRoundRect(frame, corner, corner, fillPaint)
    ringPaint.color = palette.border
    ringPaint.strokeWidth = dp(1).toFloat()
    canvas.drawRoundRect(frame, corner, corner, ringPaint)

    // Three grip dots, then one status dot in the theme colour.
    val dotRadius = dp(2).toFloat()
    indicatorPaint.color = palette.textMuted
    for (index in -1..1) {
      canvas.drawCircle(cx, cy + index * dp(9), dotRadius, indicatorPaint)
    }
    indicatorPaint.color = when (statusState) {
      "idle" -> palette.primary
      "speaking" -> palette.success
      else -> palette.info
    }
    val statusY = cy + dp(30)
    val statusRadius = if (statusState == "idle") dp(3).toFloat() else dp(4).toFloat()
    canvas.drawCircle(cx, statusY, statusRadius, indicatorPaint)
    if (pressed) {
      fillPaint.color = Color.argb(40, 0, 0, 0)
      canvas.drawRoundRect(frame, corner, corner, fillPaint)
    }
  }

  override fun onTouchEvent(event: MotionEvent): Boolean {
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        isDown = true
        dragging = false
        pressed = true
        holding = false
        val now = System.currentTimeMillis()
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
          lastTapUpAt = System.currentTimeMillis()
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
    const val DEFAULT_SIZE_DP = 60

    const val MODE_BUBBLE = "bubble"
    const val MODE_EDGE_HANDLE = "edge_handle"
    const val MODE_CHARACTER = "character"

    /** Slim bar width on the screen edge. */
    const val EDGE_HANDLE_WIDTH_DP = 22
    const val EDGE_HANDLE_HEIGHT_DP = 132
    const val EDGE_HANDLE_HEIGHT_MIN_DP = 72
    const val EDGE_HANDLE_HEIGHT_MAX_DP = 220
    private const val EDGE_HANDLE_CORNER_DP = 11
    private const val LOOP_MS = 1600L
  }
}
