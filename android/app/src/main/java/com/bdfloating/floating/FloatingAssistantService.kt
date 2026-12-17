package com.bdfloating.floating

import android.animation.ValueAnimator
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ComponentCallbacks
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.content.res.Configuration
import android.graphics.PixelFormat
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.util.DisplayMetrics
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.WindowInsets
import android.view.WindowManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import com.bdfloating.R
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import java.util.UUID
import kotlin.math.roundToInt

/**
 * Foreground service that owns every overlay window:
 *   - OverlayBubbleView (always while running)
 *   - OverlayDismissTargetView (only while dragging)
 *   - OverlayAssistantCardView (only while expanded)
 *
 * Started only from the visible Activity through FloatingAssistantModule.
 * Uses FOREGROUND_SERVICE_TYPE_SPECIAL_USE on Android 14+.
 */
class FloatingAssistantService :
  Service(),
  OverlayBubbleView.Listener,
  OverlayAssistantCardView.Callbacks {

  companion object {
    const val ACTION_START = "com.bdfloating.floating.action.START"
    const val ACTION_STOP = "com.bdfloating.floating.action.STOP"
    const val ACTION_SET_THEME = "com.bdfloating.floating.action.SET_THEME"
    const val EXTRA_THEME = "theme"

    private const val CHANNEL_ID = "bd_floating_assistant"
    private const val NOTIFICATION_ID = 4201

    @Volatile
    var instance: FloatingAssistantService? = null

    /** Set by FloatingAssistantModule so the service can send events to JavaScript. */
    @Volatile
    var eventSink: ((String, WritableMap) -> Unit)? = null
  }

  private data class ScreenBounds(
    val width: Int,
    val height: Int,
    val topInset: Int,
    val bottomInset: Int,
  )

  private val mainHandler = Handler(Looper.getMainLooper())
  private lateinit var windowManager: WindowManager
  private var palette: FloatingAssistantPalette = FloatingAssistantPalette.DARK

  private var bubbleView: OverlayBubbleView? = null
  private var bubbleParams: WindowManager.LayoutParams? = null
  private var cardView: OverlayAssistantCardView? = null
  private var cardParams: WindowManager.LayoutParams? = null
  private var dismissView: OverlayDismissTargetView? = null
  private var dismissParams: WindowManager.LayoutParams? = null

  private var cardShown = false
  private var dismissHovered = false
  private var dragOffsetX = 0f
  private var dragOffsetY = 0f
  private var snapAnimator: ValueAnimator? = null

  private val transcript = StringBuilder()
  private var lastReplyText = ""
  private var activeRequestId = ""

  private val configCallbacks = object : ComponentCallbacks {
    override fun onConfigurationChanged(newConfig: Configuration) {
      mainHandler.post { handleDisplayChanged() }
    }

    @Deprecated("Deprecated in Java")
    override fun onLowMemory() {}
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    instance = this
    windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
    createNotificationChannel()
    application.registerComponentCallbacks(configCallbacks)
  }

  override fun onDestroy() {
    if (instance === this) {
      instance = null
    }
    runCatching { application.unregisterComponentCallbacks(configCallbacks) }
    removeAllOverlayViews()
    mainHandler.removeCallbacksAndMessages(null)
    super.onDestroy()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_START -> {
        palette = FloatingAssistantPalette.forMode(intent.getStringExtra(EXTRA_THEME))
        if (!Settings.canDrawOverlays(this)) {
          stopOverlayAndSelf(emitClose = false)
          return START_NOT_STICKY
        }
        if (!startForegroundSafely()) {
          return START_NOT_STICKY
        }
        if (!ensureOverlayViews()) {
          stopOverlayAndSelf(emitClose = false)
          return START_NOT_STICKY
        }
        updatePalette()
      }

      ACTION_SET_THEME -> {
        palette = FloatingAssistantPalette.forMode(intent.getStringExtra(EXTRA_THEME))
        updatePalette()
      }

      ACTION_STOP -> {
        stopOverlayAndSelf(emitClose = true)
      }

      else -> {
        // Restarted by the system with no intent: never keep a ghost bubble.
        stopOverlayAndSelf(emitClose = false)
      }
    }
    return START_NOT_STICKY
  }

  // ---------------------------------------------------------------------------
  // Foreground notification
  // ---------------------------------------------------------------------------

  private fun createNotificationChannel() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(
        CHANNEL_ID,
        "Floating assistant",
        NotificationManager.IMPORTANCE_LOW,
      ).apply {
        description = "Keeps the floating assistant bubble active."
        setShowBadge(false)
      }
      val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      manager.createNotificationChannel(channel)
    }
  }

  private fun startForegroundSafely(): Boolean {
    return try {
      val notification = buildNotification()
      val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
      } else {
        0
      }
      ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, type)
      true
    } catch (_: Throwable) {
      // Background start denied or notification blocked: stop instead of crashing.
      stopSelf()
      false
    }
  }

  private fun buildNotification(): Notification {
    val builder = NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(R.drawable.ic_floating_notification)
      .setContentTitle("BD Floating Assistant")
      .setContentText("Bubble is active. Tap to open.")
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setShowWhen(false)

    val launchIntent = packageManager.getLaunchIntentForPackage(packageName)
    if (launchIntent != null) {
      launchIntent.addFlags(
        Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT,
      )
      val contentIntent = PendingIntent.getActivity(
        this,
        0,
        launchIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
      builder.setContentIntent(contentIntent)
    }

    val stopIntent = Intent(this, FloatingAssistantService::class.java).apply {
      action = ACTION_STOP
    }
    val stopPendingIntent = PendingIntent.getService(
      this,
      1,
      stopIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    builder.addAction(0, "Stop", stopPendingIntent)
    return builder.build()
  }

  // ---------------------------------------------------------------------------
  // Geometry and window creation
  // ---------------------------------------------------------------------------

  private fun dp(value: Int): Int =
    (value * resources.displayMetrics.density).roundToInt()

  private fun screenBounds(): ScreenBounds {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      val metrics = windowManager.currentWindowMetrics
      val bounds = metrics.bounds
      val insets = metrics.windowInsets.getInsetsIgnoringVisibility(
        WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout(),
      )
      return ScreenBounds(bounds.width(), bounds.height(), insets.top, insets.bottom)
    }
    val metrics = DisplayMetrics()
    @Suppress("DEPRECATION")
    windowManager.defaultDisplay.getRealMetrics(metrics)
    return ScreenBounds(
      metrics.widthPixels,
      metrics.heightPixels,
      systemDimension("status_bar_height"),
      systemDimension("navigation_bar_height"),
    )
  }

  private fun systemDimension(name: String): Int {
    val id = resources.getIdentifier(name, "dimen", "android")
    return if (id > 0) resources.getDimensionPixelSize(id) else 0
  }

  private fun updateViewLayoutSafely(view: View, params: WindowManager.LayoutParams) {
    try {
      windowManager.updateViewLayout(view, params)
    } catch (_: Throwable) {
      // View was already removed (for example during shutdown).
    }
  }

  private fun ensureOverlayViews(): Boolean {
    if (bubbleView != null) {
      return true
    }
    val bounds = screenBounds()
    val bubble = OverlayBubbleView(this).apply {
      this.palette = this@FloatingAssistantService.palette
      listener = this@FloatingAssistantService
    }
    val size = bubble.bubbleSizePx
    val params = WindowManager.LayoutParams(
      size,
      size,
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.START
      x = (bounds.width - size).coerceAtLeast(0)
      y = FloatingAssistantGeometry.clampY(
        (bounds.height * 0.36f).roundToInt(),
        bounds.topInset,
        bounds.bottomInset,
        bounds.height,
        size,
      )
    }
    return try {
      windowManager.addView(bubble, params)
      bubbleView = bubble
      bubbleParams = params
      true
    } catch (_: Throwable) {
      bubbleView = null
      bubbleParams = null
      false
    }
  }

  private fun updatePalette() {
    if (cardView == null) {
      cardView = OverlayAssistantCardView(this, palette, this)
    }
    bubbleView?.palette = palette
    cardView?.applyPalette(palette)
    dismissView?.palette = palette
  }

  /** Called by the native module when the React Native theme toggle changes. */
  fun applyThemeFromHost(mode: String) {
    mainHandler.post {
      palette = FloatingAssistantPalette.forMode(mode)
      updatePalette()
    }
  }

  // ---------------------------------------------------------------------------
  // Bubble gestures (OverlayBubbleView.Listener)
  // ---------------------------------------------------------------------------

  override fun onBubbleTap() {
    toggleCard()
  }

  override fun onBubbleDragStart(rawX: Float, rawY: Float) {
    snapAnimator?.cancel()
    snapAnimator = null
    val params = bubbleParams ?: return
    dragOffsetX = rawX - params.x
    dragOffsetY = rawY - params.y
    showDismissTarget()
  }

  override fun onBubbleDragMove(rawX: Float, rawY: Float) {
    val params = bubbleParams ?: return
    val bounds = screenBounds()
    val size = bubbleView?.bubbleSizePx ?: return
    val maxX = (bounds.width - size).coerceAtLeast(0)
    params.x = FloatingAssistantGeometry.clamp((rawX - dragOffsetX).roundToInt(), 0, maxX)
    params.y = FloatingAssistantGeometry.clampY(
      (rawY - dragOffsetY).roundToInt(),
      bounds.topInset,
      bounds.bottomInset,
      bounds.height,
      size,
    )
    bubbleView?.let { updateViewLayoutSafely(it, params) }
    updateDismissHover()
  }

  override fun onBubbleDragEnd(rawX: Float, rawY: Float) {
    val dropped = isOverDismissTarget()
    removeDismissTarget()
    if (dropped) {
      stopOverlayAndSelf(emitClose = true)
      return
    }
    snapBubble(animate = true)
  }

  private fun snapBubble(animate: Boolean) {
    val view = bubbleView ?: return
    val params = bubbleParams ?: return
    val bounds = screenBounds()
    val size = view.bubbleSizePx
    val targetX = FloatingAssistantGeometry.snapX(params.x + size / 2, bounds.width, size)
    val targetY = FloatingAssistantGeometry.clampY(
      params.y,
      bounds.topInset,
      bounds.bottomInset,
      bounds.height,
      size,
    )

    snapAnimator?.cancel()
    snapAnimator = null

    if (!animate || (params.x == targetX && params.y == targetY)) {
      params.x = targetX
      params.y = targetY
      updateViewLayoutSafely(view, params)
      return
    }

    val startX = params.x
    val startY = params.y
    val animator = ValueAnimator.ofFloat(0f, 1f).apply {
      duration = 160
      addUpdateListener { animation ->
        val current = bubbleParams ?: return@addUpdateListener
        val fraction = animation.animatedValue as Float
        current.x = FloatingAssistantGeometry.lerp(startX, targetX, fraction)
        current.y = FloatingAssistantGeometry.lerp(startY, targetY, fraction)
        updateViewLayoutSafely(view, current)
      }
    }
    snapAnimator = animator
    animator.start()
  }

  // ---------------------------------------------------------------------------
  // Dismiss target
  // ---------------------------------------------------------------------------

  private fun showDismissTarget() {
    if (dismissView != null) {
      return
    }
    val bounds = screenBounds()
    val view = OverlayDismissTargetView(this).apply {
      palette = this@FloatingAssistantService.palette
      alpha = 0f
      scaleX = 0.7f
      scaleY = 0.7f
    }
    val size = view.targetSizePx
    val params = WindowManager.LayoutParams(
      size,
      size,
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
        WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.START
      x = ((bounds.width - size) / 2).coerceAtLeast(0)
      y = (bounds.height - bounds.bottomInset - size - dp(24)).coerceAtLeast(bounds.topInset)
    }
    try {
      windowManager.addView(view, params)
    } catch (_: Throwable) {
      return
    }
    dismissView = view
    dismissParams = params
    dismissHovered = false
    view.animate()
      .alpha(1f)
      .scaleX(1f)
      .scaleY(1f)
      .setDuration(140)
      .start()
  }

  private fun removeDismissTarget() {
    val view = dismissView ?: return
    view.animate().cancel()
    runCatching { windowManager.removeView(view) }
    dismissView = null
    dismissParams = null
    dismissHovered = false
  }

  private data class DismissGeometry(
    val bubbleCenterX: Int,
    val bubbleCenterY: Int,
    val targetCenterX: Int,
    val targetCenterY: Int,
    val targetSize: Int,
  )

  private fun dismissGeometry(): DismissGeometry? {
    val target = dismissParams ?: return null
    val view = dismissView ?: return null
    val bubble = bubbleParams ?: return null
    val bubbleSize = bubbleView?.bubbleSizePx ?: return null
    return DismissGeometry(
      bubbleCenterX = bubble.x + bubbleSize / 2,
      bubbleCenterY = bubble.y + bubbleSize / 2,
      targetCenterX = target.x + view.targetSizePx / 2,
      targetCenterY = target.y + view.targetSizePx / 2,
      targetSize = view.targetSizePx,
    )
  }

  private fun updateDismissHover() {
    val view = dismissView ?: return
    val geometry = dismissGeometry() ?: return
    val distance = FloatingAssistantGeometry.distancePx(
      geometry.bubbleCenterX,
      geometry.bubbleCenterY,
      geometry.targetCenterX,
      geometry.targetCenterY,
    )
    val nearRadius = geometry.targetSize * 1.3f
    val fullRadius = geometry.targetSize * 0.55f
    val amount = FloatingAssistantGeometry.hoverAmount(distance, nearRadius, fullRadius)
    view.hoverAmount = amount
    val nowHovered = amount >= 0.65f
    if (nowHovered && !dismissHovered) {
      bubbleView?.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
    }
    dismissHovered = nowHovered
  }

  private fun isOverDismissTarget(): Boolean {
    val geometry = dismissGeometry() ?: return false
    return FloatingAssistantGeometry.isInsideDismissTarget(
      geometry.bubbleCenterX,
      geometry.bubbleCenterY,
      geometry.targetCenterX,
      geometry.targetCenterY,
      geometry.targetSize * 0.85f,
    )
  }

  // ---------------------------------------------------------------------------
  // Expandable card
  // ---------------------------------------------------------------------------

  private fun cardLayoutParams(bounds: ScreenBounds): WindowManager.LayoutParams {
    val margin = dp(12)
    val maxWidth = dp(420)
    val width = minOf(bounds.width - margin * 2, maxWidth).coerceAtLeast(dp(220))
    return WindowManager.LayoutParams(
      width,
      WindowManager.LayoutParams.WRAP_CONTENT,
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
        WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.START
      x = ((bounds.width - width) / 2).coerceAtLeast(0)
      y = bounds.topInset + dp(10)
      softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE or
        WindowManager.LayoutParams.SOFT_INPUT_STATE_UNSPECIFIED
    }
  }

  private fun setCardFocusable(focusable: Boolean) {
    val view = cardView ?: return
    val params = cardParams ?: return
    if (focusable) {
      params.flags = params.flags and WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE.inv()
      params.softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE or
        WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE
    } else {
      params.flags = params.flags or WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
      params.softInputMode = WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN
    }
    updateViewLayoutSafely(view, params)
    if (focusable) {
      mainHandler.post {
        if (cardShown) {
          cardView?.focusInput()
        }
      }
    } else {
      view.clearInputFocus()
    }
  }

  private fun currentTranscriptText(): String =
    if (transcript.isEmpty()) {
      "Ask anything. Mock mode replies right away."
    } else {
      transcript.toString()
    }

  private fun showCard() {
    if (cardShown) {
      return
    }
    val view = cardView ?: OverlayAssistantCardView(this, palette, this).also {
      cardView = it
    }
    view.applyPalette(palette)
    view.setReplyText(currentTranscriptText())
    view.updatePlayback(0.0, 0.0, false)

    val params = cardLayoutParams(screenBounds())
    try {
      windowManager.addView(view, params)
    } catch (_: Throwable) {
      return
    }
    cardParams = params
    cardShown = true
    setCardFocusable(true)
  }

  private fun hideCardWindow() {
    val view = cardView
    if (view != null) {
      setCardFocusable(false)
      view.animate().cancel()
      runCatching { windowManager.removeView(view) }
    }
    cardShown = false
    cardParams = null
  }

  private fun toggleCard() {
    if (cardShown) {
      hideCardWindow()
    } else {
      showCard()
    }
  }

  private fun handleDisplayChanged() {
    if (bubbleView == null) {
      return
    }
    snapAnimator?.cancel()
    snapAnimator = null
    snapBubble(animate = false)

    if (cardShown) {
      val view = cardView
      if (view != null) {
        val newParams = cardLayoutParams(screenBounds())
        cardParams = newParams
        updateViewLayoutSafely(view, newParams)
        setCardFocusable(true)
      }
    }

    if (dismissView != null) {
      removeDismissTarget()
      showDismissTarget()
    }
  }

  // ---------------------------------------------------------------------------
  // Card callbacks (OverlayAssistantCardView.Callbacks)
  // ---------------------------------------------------------------------------

  override fun onSend(prompt: String) {
    val clean = prompt.trim()
    if (clean.isEmpty()) {
      return
    }
    activeRequestId = UUID.randomUUID().toString()
    if (transcript.isNotEmpty()) {
      transcript.append("\n\n")
    }
    transcript.append("You: ").append(clean)
    transcript.append("\n\nBD: Thinking…")
    lastReplyText = ""
    cardView?.setReplyText(transcript.toString())
    cardView?.updatePlayback(0.0, 0.0, false)
    emitEvent(
      FloatingAssistantEvents.ASK,
      Arguments.createMap().apply {
        putString("requestId", activeRequestId)
        putString("prompt", clean)
      },
    )
  }

  override fun onPlayPause() {
    val text = lastReplyText.trim()
    if (text.isEmpty()) {
      if (transcript.isEmpty()) {
        transcript.append("BD: Ask a question first, then tap Play.")
      } else {
        transcript.append("\n\nBD: Ask a question first, then tap Play.")
      }
      cardView?.setReplyText(transcript.toString())
      return
    }
    emitEvent(
      FloatingAssistantEvents.TOGGLE_SPEAK,
      Arguments.createMap().apply {
        putString("requestId", UUID.randomUUID().toString())
        putString("text", text)
      },
    )
  }

  override fun onOpenApp() {
    emitEvent(FloatingAssistantEvents.OPEN_APP, Arguments.createMap())
  }

  override fun onCollapse() {
    hideCardWindow()
  }

  override fun onClose() {
    stopOverlayAndSelf(emitClose = true)
  }

  // ---------------------------------------------------------------------------
  // Calls from JavaScript (through FloatingAssistantModule)
  // ---------------------------------------------------------------------------

  private fun replaceThinking(replacement: String) {
    val marker = "\n\nBD: Thinking…"
    if (transcript.endsWith(marker)) {
      transcript.setLength(transcript.length - marker.length)
    }
    if (transcript.isNotEmpty()) {
      transcript.append("\n\n")
    }
    transcript.append(replacement)
  }

  fun showReply(requestId: String, reply: String) {
    if (requestId != activeRequestId) {
      return
    }
    lastReplyText = reply
    replaceThinking("BD: $reply")
    cardView?.setReplyText(transcript.toString())
    cardView?.updatePlayback(0.0, 0.0, false)
  }

  fun showAskError(requestId: String, message: String) {
    if (requestId != activeRequestId) {
      return
    }
    lastReplyText = ""
    replaceThinking("BD: $message")
    cardView?.setReplyText(transcript.toString())
  }

  fun showPlayback(elapsedSec: Double, durationSec: Double, playing: Boolean) {
    cardView?.updatePlayback(elapsedSec, durationSec, playing)
  }

  fun markPlaybackStopped() {
    cardView?.updatePlayback(0.0, 0.0, false)
  }

  // ---------------------------------------------------------------------------
  // Shutdown and events
  // ---------------------------------------------------------------------------

  private fun emitEvent(name: String, params: WritableMap) {
    val sink = eventSink ?: return
    mainHandler.post {
      try {
        sink(name, params)
      } catch (_: Throwable) {
        // JS runtime is gone; the native overlay still shuts down cleanly.
      }
    }
  }

  private fun removeAllOverlayViews() {
    snapAnimator?.cancel()
    snapAnimator = null
    removeDismissTarget()
    hideCardWindow()
    val bubble = bubbleView
    if (bubble != null) {
      bubble.animate().cancel()
      bubble.listener = null
      runCatching { windowManager.removeView(bubble) }
    }
    bubbleView = null
    bubbleParams = null
  }

  private fun stopOverlayAndSelf(emitClose: Boolean) {
    if (emitClose) {
      emitEvent(FloatingAssistantEvents.CLOSE, Arguments.createMap())
    }
    removeAllOverlayViews()
    if (instance === this) {
      instance = null
    }
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    stopSelf()
  }
}
