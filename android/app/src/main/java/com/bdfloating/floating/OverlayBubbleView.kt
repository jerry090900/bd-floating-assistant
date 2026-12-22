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
import android.util.TypedValue
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import kotlin.math.hypot
import kotlin.math.min

/**
 * Draggable free-standing Rem character. The service owns the window; this
 * view only reports touches so WindowManager position updates stay in one
 * place.
 *
 * No circle mask, no ring and no letter badge: Rem is drawn at full height,
 * or a picked `.gif` / `.png` is drawn uncropped with its own transparent
 * background. Her idle bob, blink, mouth and pose come from one cheap
 * `ValueAnimator` on a hardware layer, and the animator pauses whenever the
 * bubble is hidden or the screen is off.
 *
 * Gestures, coordinated here so they never fight:
 * - single tap: stop speech, else open/close the expanded card
 * - double tap: quick actions menu (includes Hide)
 * - press and hold: live voice + screen caption, release asks and speaks
 * - drag: move (the service snaps it to the nearest screen edge)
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

  /** "rem" or "riya". The service sets it from the app choice. */
  var characterId: String = CHARACTER_REM
    set(value) {
      val next = if (value.equals(CHARACTER_RIYA, ignoreCase = true)) {
        CHARACTER_RIYA
      } else {
        CHARACTER_REM
      }
      if (field != next) {
        field = next
        contentDescription = describeCharacter()
        invalidate()
      }
    }

  /** Display name of the character, for accessibility labels. */
  var characterName: String = "Rem"
    set(value) {
      val next = value.trim().ifEmpty { "Rem" }
      if (field != next) {
        field = next
        contentDescription = describeCharacter()
      }
    }

  /** "idle", "thinking", "speaking", "searching". Drives her pose. */
  var statusState: String = "idle"
    set(value) {
      val next = when (value) {
        "thinking", "speaking", "searching" -> value
        else -> "idle"
      }
      if (field != next) {
        field = next
        invalidate()
      }
    }

  /** Mood: idle, thinking, speaking, happy, teasing, surprised, sleepy, error. */
  var mood: String = CharacterMood.IDLE
    set(value) {
      val next = CharacterMood.normalize(value)
      if (field != next) {
        field = next
        invalidate()
      }
    }

  /** True while a playful poke reaction plays. */
  fun poke(): Boolean {
    if (avatarDrawable != null) {
      return false
    }
    pokeUntil = SystemClock.uptimeMillis() + POKE_MS
    if (animator == null) {
      updateAnimator()
    }
    invalidate()
    return true
  }

  private fun describeCharacter(): String =
    "$characterName, your floating assistant. Tap to open, double tap for actions, hold to talk."

  /** Character height in dp: 64 – 120, default 84. Set by the service. */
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

  private val frame = RectF()
  private val scrimPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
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

  // One animator drives every pose, so the frame rate stays smooth and cheap.
  private var animator: ValueAnimator? = null
  private var screenOn = true
  private var phase = 0f
  private var eyeOpen = 1f
  private var mouth = 0f
  private var nextBlinkAt = 0L
  private var blinkUntil = 0L
  private var blinkCount = 0
  private var pokeUntil = 0L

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
    contentDescription = describeCharacter()
    // Hardware layer: the character is redrawn from cached display lists.
    setLayerType(View.LAYER_TYPE_HARDWARE, null)
  }

  /**
   * Load the private custom bubble image (animated GIF or still bitmap) or
   * fall back to the built-in Rem character. Old drawables are stopped before
   * a reload so no animation runs in the background.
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
    updateAnimator()
    invalidate()
  }

  /** True when the user picked their own image. */
  fun hasCustomAvatar(): Boolean = avatarDrawable != null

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
    stopAnimator()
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

  // ---------------------------------------------------------------------------
  // Cheap procedural animation (hardware layer, property-free redraw)
  // ---------------------------------------------------------------------------

  private fun updateAnimator() {
    val shouldRun = isAttachedToWindow &&
      visibility == View.VISIBLE &&
      windowVisibility == View.VISIBLE &&
      screenOn
    if (shouldRun) {
      startAnimator()
    } else {
      stopAnimator()
    }
  }

  private fun startAnimator() {
    if (avatarDrawable != null) {
      // A custom GIF or PNG animates itself; Rem's animator stops.
      stopAnimator()
      return
    }
    if (animator != null) {
      return
    }
    if (nextBlinkAt == 0L) {
      nextBlinkAt = SystemClock.uptimeMillis() + 2200L
    }
    val loop = ValueAnimator.ofFloat(0f, 1f).apply {
      duration = LOOP_MS
      repeatCount = ValueAnimator.INFINITE
      repeatMode = ValueAnimator.RESTART
      addUpdateListener { animation ->
        phase = animation.animatedValue as Float
        val now = SystemClock.uptimeMillis()
        if (now >= nextBlinkAt) {
          blinkUntil = now + 110L
          blinkCount += 1
          // Blink twice sometimes, then wait a little longer.
          nextBlinkAt = now + if (blinkCount % 4 == 0) 5200L else 2600L
        }
        // A sleepy character keeps her eyes closed, not blinking.
        eyeOpen = if (mood == CharacterMood.SLEEPY) 0f else if (now < blinkUntil) 0f else 1f
        mouth = if (statusState == "speaking" || mood == CharacterMood.SPEAKING) {
          (0.35f + 0.65f * Math.abs(Math.sin((phase * Math.PI * 6).toDouble())).toFloat())
        } else {
          0f
        }
        invalidate()
      }
      start()
    }
    animator = loop
  }

  private fun stopAnimator() {
    animator?.cancel()
    animator = null
    eyeOpen = 1f
    mouth = 0f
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
    // Square touch window; she is drawn centred at full height.
    setMeasuredDimension(bubbleSizePx, bubbleSizePx)
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val cx = width / 2f
    val cy = height / 2f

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
        scrimPaint.color = Color.argb(48, 0, 0, 0)
        canvas.drawRoundRect(frame, dp(12).toFloat(), dp(12).toFloat(), scrimPaint)
      }
      return
    }

    val characterHeight = height.toFloat() * 0.98f
    val characterWidth = characterHeight * 0.72f
    val pose = when (mood) {
      CharacterMood.SLEEPY -> "sleeping"
      CharacterMood.HAPPY -> "happy"
      CharacterMood.TEASING -> "teasing"
      CharacterMood.SURPRISED -> "surprised"
      CharacterMood.ERROR -> "error"
      CharacterMood.SPEAKING -> "speaking"
      CharacterMood.THINKING, "searching" -> "thinking"
      else -> when (statusState) {
        "speaking" -> "speaking"
        "thinking", "searching" -> "thinking"
        else -> "idle"
      }
    }
    // A poke hops once, then she settles again.
    val pokeHop = if (SystemClock.uptimeMillis() < pokeUntil) {
      Math.abs(Math.sin((phase * Math.PI * 2).toDouble())).toFloat() * 0.02f
    } else {
      0f
    }
    val frameData = RemCharacterRenderer.Frame(
      phase = phase,
      eyeOpen = eyeOpen,
      mouth = mouth,
      state = pose,
      hop = pokeHop,
    )
    if (characterId == CHARACTER_RIYA) {
      RiyaCharacterRenderer.draw(
        canvas,
        cx - characterWidth / 2f,
        cy - characterHeight / 2f,
        characterWidth,
        characterHeight,
        frameData,
      )
    } else {
      RemCharacterRenderer.draw(
        canvas,
        cx - characterWidth / 2f,
        cy - characterHeight / 2f,
        characterWidth,
        characterHeight,
        frameData,
      )
    }
    if (pressed) {
      scrimPaint.color = Color.argb(40, 0, 0, 0)
      frame.set(cx - characterWidth / 2f, cy - characterHeight / 2f, cx + characterWidth / 2f, cy + characterHeight / 2f)
      canvas.drawRoundRect(frame, dp(12).toFloat(), dp(12).toFloat(), scrimPaint)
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
    const val MIN_SIZE_DP = 64
    const val MAX_SIZE_DP = 120
    const val DEFAULT_SIZE_DP = 84
    const val CHARACTER_REM = "rem"
    const val CHARACTER_RIYA = "riya"
    private const val LOOP_MS = 2600L
    private const val POKE_MS = 900L
  }
}
