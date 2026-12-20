package com.bdfloating.floating

import android.Manifest
import android.animation.ValueAnimator
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentCallbacks
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.content.res.Configuration
import android.graphics.PixelFormat
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.util.DisplayMetrics
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.WindowInsets
import android.view.WindowManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.bdfloating.R
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import java.util.UUID
import org.json.JSONObject
import kotlin.math.roundToInt

/**
 * Foreground service that owns every overlay window:
 *   - OverlayBubbleView (always while running)
 *   - OverlayDismissTargetView (only while dragging)
 *   - OverlayAssistantCardView (only while expanded)
 *   - OverlayQuickMenuView (only while the long-press menu is open)
 *
 * Started only from the visible Activity through FloatingAssistantModule.
 * Uses FOREGROUND_SERVICE_TYPE_SPECIAL_USE on Android 14+.
 */
class FloatingAssistantService :
  Service(),
  OverlayBubbleView.Listener,
  OverlayAssistantCardView.Callbacks,
  OverlayQuickMenuView.Callbacks {

  companion object {
    const val ACTION_START = "com.bdfloating.floating.action.START"
    const val ACTION_STOP = "com.bdfloating.floating.action.STOP"
    const val ACTION_SET_THEME = "com.bdfloating.floating.action.SET_THEME"
    const val ACTION_STOP_REPLY = "com.bdfloating.floating.action.STOP_REPLY"
    const val ACTION_NEW_CHAT = "com.bdfloating.floating.action.NEW_CHAT"
    const val ACTION_SHOW_BUBBLE = "com.bdfloating.floating.action.SHOW_BUBBLE"
    const val ACTION_START_FROM_TILE = "com.bdfloating.floating.action.START_FROM_TILE"
    const val EXTRA_THEME = "theme"
    const val EXTRA_MODEL = "model"

    private const val NOTIFY_THROTTLE_MS = 400L
    private const val STOP_SAFETY_MS = 2500L

    const val PREFS_NAME = "bd_floating_assistant_prefs"
    const val KEY_SCREEN_ACTIONS = "screen_actions_enabled"
    const val KEY_WEB_SEARCH = "web_search_enabled"
    const val KEY_WEB_SEARCH_MODE = "web_search_mode"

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

  private data class Exchange(val prompt: String, val reply: String)

  private val mainHandler = Handler(Looper.getMainLooper())
  private lateinit var windowManager: WindowManager
  private var palette: FloatingAssistantPalette = FloatingAssistantPalette.DARK

  private var bubbleView: OverlayBubbleView? = null
  private var bubbleParams: WindowManager.LayoutParams? = null
  private var cardView: OverlayAssistantCardView? = null
  private var cardParams: WindowManager.LayoutParams? = null
  private var dismissView: OverlayDismissTargetView? = null
  private var dismissParams: WindowManager.LayoutParams? = null
  private var quickMenuView: OverlayQuickMenuView? = null
  private var quickMenuShown = false
  private var captionView: OverlayCaptionView? = null
  private var captionParams: WindowManager.LayoutParams? = null
  private var bubbleHidden = false

  private var cardShown = false
  private var foregroundStarted = false
  private var dismissHovered = false
  private var dragOffsetX = 0f
  private var dragOffsetY = 0f
  private var snapAnimator: ValueAnimator? = null

  // Conversation state rendered in the card.
  private val exchanges = ArrayList<Exchange>()
  private var pendingPrompt: String? = null
  private var liveReply = ""
  private var lastPromptText = ""
  private var lastReplyText = ""
  private var activeRequestId = ""
  private var isGenerating = false
  private var modelLabel = "Model"
  private var characterState = FloatingAssistantAvatar.STATE_IDLE
  private var screenContext = ""
  private var pendingActionKind = ""
  private var pendingActionArgs = ""
  private val notifyThrottle = UpdateThrottle(0L, 0L, NOTIFY_THROTTLE_MS)
  private val notifyRunnable = Runnable { postNotificationNow() }

  // System TTS and voice input (created lazily on first use).
  private var tts: FloatingAssistantTts? = null
  private var voiceInput: FloatingAssistantVoiceInput? = null
  private var voiceListening = false

  // Press-and-hold capture: live voice words + screen text.
  private var holdActive = false
  private var holdTranscript = ""
  private var holdScreenContext = ""

  private val stopSafetyRunnable = Runnable {
    if (isGenerating) {
      isGenerating = false
      pendingPrompt = null
      liveReply = ""
      cardView?.setGenerating(false)
      cardView?.setReplyText(buildTranscriptText())
      cardView?.setStatus("Stopped.", false)
      setBubbleStateInternal("idle")
      updateNotification()
    }
  }

  private val ttsEvents = object : FloatingAssistantTts.Events {
    override fun onProgress(
      requestId: String,
      elapsedSec: Double,
      durationSec: Double,
      playing: Boolean,
    ) {
      emitEvent(
        FloatingAssistantEvents.SPEECH_PROGRESS,
        Arguments.createMap().apply {
          putString("requestId", requestId)
          putDouble("elapsedSec", elapsedSec)
          putDouble("durationSec", durationSec)
          putBoolean("playing", playing)
        },
      )
    }

    override fun onDone(requestId: String) {
      emitEvent(
        FloatingAssistantEvents.SPEECH_DONE,
        Arguments.createMap().apply { putString("requestId", requestId) },
      )
    }

    override fun onError(requestId: String, message: String) {
      emitEvent(
        FloatingAssistantEvents.SPEECH_ERROR,
        Arguments.createMap().apply {
          putString("requestId", requestId)
          putString("message", message)
        },
      )
    }
  }

  private val configCallbacks = object : ComponentCallbacks {
    override fun onConfigurationChanged(newConfig: Configuration) {
      mainHandler.post { handleDisplayChanged() }
    }

    @Deprecated("Deprecated in Java")
    override fun onLowMemory() {}
  }

  override fun onBind(intent: Intent?): IBinder? = null

  /**
   * Android 15+ calls this when the foreground service runs too long.
   * Tear the overlays down instead of leaving a ghost bubble.
   */
  override fun onTimeout(startId: Int, fgsType: Int) {
    if (instance === this) {
      stopOverlayAndSelf(emitClose = true)
    } else {
      stopSelf(startId)
    }
  }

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
    voiceListening = false
    holdActive = false
    hideCaption()
    voiceInput?.destroy()
    voiceInput = null
    tts?.shutdown()
    tts = null
    removeAllOverlayViews()
    bubbleView?.releaseAvatar()
    mainHandler.removeCallbacksAndMessages(null)
    super.onDestroy()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_START -> {
        palette = FloatingAssistantPalette.forMode(intent.getStringExtra(EXTRA_THEME))
        val requestedModel = intent.getStringExtra(EXTRA_MODEL)?.trim().orEmpty()
        if (requestedModel.isNotEmpty()) {
          modelLabel = requestedModel
        }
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
        cardView?.setModelLabel(modelLabel)
      }

      ACTION_SET_THEME -> {
        palette = FloatingAssistantPalette.forMode(intent.getStringExtra(EXTRA_THEME))
        updatePalette()
      }

      ACTION_STOP_REPLY -> {
        requestStopFromCard()
      }

      ACTION_SHOW_BUBBLE -> {
        showBubbleFromNotification()
      }

      ACTION_NEW_CHAT -> {
        performNewChat()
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
    FloatingAssistantNotifications.createChannel(this)
  }

  private fun startForegroundSafely(): Boolean {
    return try {
      val notification = buildNotification()
      val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
      } else {
        0
      }
      ServiceCompat.startForeground(
        this,
        FloatingAssistantNotifications.ID_OVERLAY,
        notification,
        type,
      )
      foregroundStarted = true
      true
    } catch (_: Throwable) {
      // Background start denied or notification blocked: stop instead of crashing.
      stopSelf()
      false
    }
  }

  /** Clean plain-text body for the notification (Markdown is stripped). */
  private fun notificationStatusText(): String = when {
    isGenerating -> "Thinking…"
    bubbleView?.statusState == "speaking" -> {
      val preview = FloatingNotifyText.replyPreview(lastReplyText)
      if (preview.isEmpty()) "Speaking…" else preview
    }
    bubbleView?.statusState == "thinking" -> "Thinking…"
    bubbleView?.statusState == "reading" -> "Reading screen…"
    lastReplyText.isNotEmpty() -> FloatingNotifyText.replyPreview(lastReplyText)
    else -> "Ready. Tap to open."
  }

  private fun buildNotification(): Notification {
    val statusText = notificationStatusText()
    val builder = NotificationCompat.Builder(
      this,
      FloatingAssistantNotifications.CHANNEL_ID,
    )
      .setSmallIcon(R.drawable.ic_floating_notification)
      .setContentTitle(FloatingNotifyText.title(null, "BD Assistant"))
      .setContentText(statusText)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setShowWhen(false)

    if (bubbleHidden) {
      // The notification body restores the hidden bubble at once.
      builder.setContentIntent(servicePendingIntent(ACTION_SHOW_BUBBLE, requestCode = 4))
      builder.addAction(
        0,
        "Show bubble",
        servicePendingIntent(ACTION_SHOW_BUBBLE, requestCode = 4),
      )
    }
    val launchIntent = if (bubbleHidden) null else packageManager.getLaunchIntentForPackage(packageName)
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

    builder.addAction(
      0,
      "Stop reply",
      servicePendingIntent(ACTION_STOP_REPLY, requestCode = 2),
    )
    builder.addAction(
      0,
      "New chat",
      servicePendingIntent(ACTION_NEW_CHAT, requestCode = 3),
    )
    builder.addAction(
      0,
      "Close",
      servicePendingIntent(ACTION_STOP, requestCode = 1),
    )
    return builder.build()
  }

  private fun servicePendingIntent(action: String, requestCode: Int): PendingIntent {
    val intent = Intent(this, FloatingAssistantService::class.java).apply {
      this.action = action
    }
    return PendingIntent.getService(
      this,
      requestCode,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
  }

  /** Post at most one notification per ~400 ms and skip unchanged content. */
  private fun updateNotification() {
    if (!foregroundStarted) {
      return
    }
    val now = SystemClock.elapsedRealtime()
    val wait = notifyThrottle.waitFor(notificationStatusText(), now) ?: return
    mainHandler.removeCallbacks(notifyRunnable)
    if (wait <= 0L) {
      postNotificationNow()
    } else {
      mainHandler.postDelayed(notifyRunnable, wait)
    }
  }

  private fun postNotificationNow() {
    if (!foregroundStarted) {
      return
    }
    notifyThrottle.posted(notificationStatusText(), SystemClock.elapsedRealtime())
    runCatching {
      val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      manager.notify(FloatingAssistantNotifications.ID_OVERLAY, buildNotification())
    }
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
    quickMenuView?.applyPalette(palette)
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
    if (quickMenuShown) {
      hideQuickMenu()
      return
    }
    toggleCard()
  }

  /** Double tap opens the quick actions menu (it holds the Hide button). */
  override fun onBubbleDoubleTap() {
    if (quickMenuShown) {
      hideQuickMenu()
      return
    }
    showQuickMenu()
  }

  /** Press and hold: read the screen and start live voice captions. */
  override fun onBubbleHoldStart() {
    hideQuickMenu()
    startHoldCapture()
  }

  override fun onBubbleHoldEnd() {
    finishHoldCapture(send = true)
  }

  override fun onBubbleHoldCancel() {
    finishHoldCapture(send = false)
  }

  private fun requestStopFromCard() {
    cardView?.setStatus("Stopping…", false)
    emitEvent(FloatingAssistantEvents.STOP, Arguments.createMap())
    // If JS cannot answer, the card still returns to Ready by itself.
    mainHandler.removeCallbacks(stopSafetyRunnable)
    mainHandler.postDelayed(stopSafetyRunnable, STOP_SAFETY_MS)
  }

  override fun onBubbleDragStart(rawX: Float, rawY: Float) {
    hideQuickMenu()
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
  // Quick actions menu (long press on bubble)
  // ---------------------------------------------------------------------------

  private fun showQuickMenu() {
    if (quickMenuShown) {
      return
    }
    val bounds = screenBounds()
    val menuWidth = dp(206)
    val view = OverlayQuickMenuView(this, palette, this)
    val bubbleParamsNow = bubbleParams
    val bubbleSize = bubbleView?.bubbleSizePx ?: dp(60)
    val params = WindowManager.LayoutParams(
      menuWidth,
      WindowManager.LayoutParams.WRAP_CONTENT,
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
        WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH or
        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.START
      val onLeftSide = bubbleParamsNow == null || bubbleParamsNow.x < bounds.width / 2
      val rawX = if (onLeftSide) {
        (bubbleParamsNow?.x ?: dp(12)) + bubbleSize + dp(8)
      } else {
        (bubbleParamsNow?.x ?: (bounds.width - bubbleSize)) - menuWidth - dp(8)
      }
      x = rawX.coerceIn(0, (bounds.width - menuWidth).coerceAtLeast(0))
      val rawY = bubbleParamsNow?.y ?: (bounds.topInset + dp(24))
      y = rawY.coerceIn(
        bounds.topInset,
        (bounds.height - bounds.bottomInset - dp(260)).coerceAtLeast(bounds.topInset),
      )
    }
    try {
      windowManager.addView(view, params)
    } catch (_: Throwable) {
      return
    }
    quickMenuView = view
    quickMenuShown = true
  }

  private fun hideQuickMenu() {
    val view = quickMenuView
    quickMenuView = null
    quickMenuShown = false
    if (view != null) {
      runCatching { windowManager.removeView(view) }
    }
  }

  override fun onQuickNewChat() {
    hideQuickMenu()
    performNewChat()
  }

  override fun onSpeakLast() {
    hideQuickMenu()
    onPlayPause()
  }

  override fun onStop() {
    hideQuickMenu()
    requestStopFromCard()
  }

  override fun onHideBubble() {
    hideQuickMenu()
    hideBubble()
  }

  override fun onSettings() {
    hideQuickMenu()
    emitEvent(FloatingAssistantEvents.OPEN_APP, Arguments.createMap())
  }

  override fun onDismiss() {
    hideQuickMenu()
  }

  // ---------------------------------------------------------------------------
  // Hide / show the bubble (notification keeps the session alive)
  // ---------------------------------------------------------------------------

  /** Remove the bubble window only. The foreground service and notification stay. */
  private fun hideBubble() {
    if (bubbleHidden) {
      return
    }
    hideQuickMenu()
    hideCardWindow()
    removeDismissTarget()
    hideCaption()
    val bubble = bubbleView
    if (bubble != null) {
      bubble.animate().cancel()
      bubble.listener = null
      runCatching { windowManager.removeView(bubble) }
    }
    bubbleView = null
    bubbleParams = null
    bubbleHidden = true
    updateNotification()
  }

  /** Restore the bubble from the notification body or its Show bubble action. */
  private fun showBubbleFromNotification() {
    if (!bubbleHidden && bubbleView != null) {
      return
    }
    bubbleHidden = false
    if (!ensureOverlayViews()) {
      emitEvent(
        FloatingAssistantEvents.OPEN_APP,
        Arguments.createMap(),
      )
      return
    }
    updatePalette()
    snapBubble(animate = false)
    updateNotification()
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
        WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH or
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

  private fun buildTranscriptText(): String {
    val parts = ArrayList<String>()
    exchanges.forEach { exchange ->
      parts.add("You: ${exchange.prompt}\n\nBD Assistant: ${exchange.reply}")
    }
    val pending = pendingPrompt
    if (pending != null) {
      val reply = if (liveReply.isEmpty()) "Thinking…" else liveReply
      parts.add("You: $pending\n\nBD Assistant: $reply")
    }
    return if (parts.isEmpty()) OverlayAssistantCardView.EMPTY_TEXT else parts.joinToString("\n\n")
  }

  private fun showCard() {
    if (cardShown) {
      return
    }
    val view = cardView ?: OverlayAssistantCardView(this, palette, this).also {
      cardView = it
    }
    webSearchMode = readWebSearchMode()
    view.applyPalette(palette)
    view.setModelLabel(modelLabel)
    view.setWebSearchMode(webSearchMode)
    view.setGenerating(isGenerating)
    view.setListening(voiceListening)
    view.setCharacterState(characterState)
    view.setStatus("", false)
    view.setReplyText(buildTranscriptText())
    view.updatePlayback(0.0, 0.0, false)
    // Tap anywhere outside the card to collapse it back into the bubble.
    // The card window is removed at once, so touches reach the app below.
    view.setOnTouchListener { _, event ->
      if (event.action == MotionEvent.ACTION_OUTSIDE) {
        hideCardWindow()
        true
      } else {
        false
      }
    }
    // Keep the horizontal action bar above the keyboard.
    view.setOnApplyWindowInsetsListener { _, insets ->
      val imeBottom = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        insets.getInsets(WindowInsets.Type.ime()).bottom
      } else {
        0
      }
      mainHandler.post { applyImeShift(imeBottom) }
      insets
    }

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
    hideQuickMenu()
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

    captionParams?.let { params ->
      params.y = screenBounds().topInset + dp(10)
      captionView?.let { updateViewLayoutSafely(it, params) }
    }
  }

  /** Move the card above the IME and shrink the reply viewport to fit. */
  private fun applyImeShift(imeBottom: Int) {
    if (!cardShown) {
      return
    }
    val view = cardView ?: return
    val params = cardParams ?: return
    val bounds = screenBounds()
    val baseY = bounds.topInset + dp(10)
    view.setReplyHeightPx(
      if (imeBottom > 0) {
        (bounds.height * 0.18f).toInt()
      } else {
        (bounds.height * 0.34f).toInt()
      },
    )
    val height = view.height
    val targetY = if (imeBottom > 0 && height > 0) {
      (bounds.height - imeBottom - height - dp(8)).coerceAtLeast(bounds.topInset + dp(4))
    } else {
      baseY
    }
    if (params.y != targetY) {
      params.y = targetY
      updateViewLayoutSafely(view, params)
    }
  }

  // ---------------------------------------------------------------------------
  // Card callbacks (OverlayAssistantCardView.Callbacks)
  // ---------------------------------------------------------------------------

  override fun onSend(prompt: String) {
    startAsk(prompt)
  }

  private fun startAsk(prompt: String) {
    val clean = prompt.trim()
    if (clean.isEmpty()) {
      return
    }
    mainHandler.removeCallbacks(stopSafetyRunnable)
    if (isGenerating) {
      emitEvent(FloatingAssistantEvents.STOP, Arguments.createMap())
    }
    stopTtsQuietly()
    activeRequestId = UUID.randomUUID().toString()
    pendingPrompt = clean
    liveReply = ""
    lastPromptText = clean
    lastReplyText = ""
    isGenerating = true
    cardView?.setGenerating(true)
    cardView?.setStatus("", false)
    cardView?.setReplyText(buildTranscriptText())
    cardView?.updatePlayback(0.0, 0.0, false)
    setBubbleStateInternal("thinking")
    val context = screenContext
    screenContext = ""
    emitEvent(
      FloatingAssistantEvents.ASK,
      Arguments.createMap().apply {
        putString("requestId", activeRequestId)
        putString("prompt", clean)
        putString("screenContext", context)
      },
    )
  }

  override fun onStopGenerating() {
    requestStopFromCard()
  }

  override fun onPlayPause() {
    val text = lastReplyText.trim()
    if (text.isEmpty()) {
      cardView?.setStatus("Ask a question first, then tap Play.", false)
      return
    }
    cardView?.setStatus("", false)
    emitEvent(
      FloatingAssistantEvents.TOGGLE_SPEAK,
      Arguments.createMap().apply {
        putString("requestId", UUID.randomUUID().toString())
        putString("text", text)
      },
    )
  }

  override fun onNewChat() {
    performNewChat()
  }

  private fun performNewChat() {
    emitEvent(FloatingAssistantEvents.NEW_CHAT, Arguments.createMap())
    clearTranscriptState()
    hideQuickMenu()
    cardView?.setGenerating(false)
    cardView?.setStatus("New chat started.", false)
    cardView?.setReplyText(buildTranscriptText())
    cardView?.updatePlayback(0.0, 0.0, false)
    setBubbleStateInternal("idle")
  }

  private fun clearTranscriptState() {
    mainHandler.removeCallbacks(stopSafetyRunnable)
    activeRequestId = ""
    pendingPrompt = null
    liveReply = ""
    lastPromptText = ""
    lastReplyText = ""
    isGenerating = false
    exchanges.clear()
    stopTtsQuietly()
  }

  /** Called by the JS "New Chat" button in the control screen. */
  fun clearConversationFromHost() {
    mainHandler.post {
      clearTranscriptState()
      cardView?.setGenerating(false)
      cardView?.setStatus("New chat started.", false)
      cardView?.setReplyText(buildTranscriptText())
      cardView?.updatePlayback(0.0, 0.0, false)
      setBubbleStateInternal("idle")
      updateNotification()
    }
  }

  override fun onCopyReply() {
    val text = lastReplyText.trim()
    if (text.isEmpty()) {
      cardView?.setStatus("Nothing to copy yet.", true)
      return
    }
    if (copyToClipboard(text)) {
      cardView?.setStatus("Copied to clipboard.", false)
    } else {
      cardView?.setStatus("Could not copy the reply.", true)
    }
  }

  override fun onShareReply() {
    val text = lastReplyText.trim()
    if (text.isEmpty()) {
      cardView?.setStatus("Nothing to share yet.", true)
      return
    }
    try {
      val send = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_TEXT, text)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      val chooser = Intent.createChooser(send, "Share reply").apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      startActivity(chooser)
      cardView?.setStatus("Choose an app to share…", false)
    } catch (_: Throwable) {
      if (copyToClipboard(text)) {
        cardView?.setStatus("No share app found. Reply copied instead.", false)
      } else {
        cardView?.setStatus("Could not share the reply.", true)
      }
    }
  }

  override fun onPasteClipboard() {
    cardView?.setStatus("Reading clipboard…", false)
    emitEvent(FloatingAssistantEvents.PASTE, Arguments.createMap())
  }

  override fun onVoiceToggle() {
    if (voiceListening) {
      stopVoice()
    } else {
      startVoice()
    }
  }

  override fun onRememberLast() {
    val reply = lastReplyText.trim()
    if (reply.isEmpty()) {
      cardView?.setStatus("Ask a question first, then tap Remember.", true)
      return
    }
    emitEvent(
      FloatingAssistantEvents.REMEMBER,
      Arguments.createMap().apply {
        putString("prompt", lastPromptText)
        putString("reply", reply)
      },
    )
  }

  override fun onCycleModel() {
    hideQuickMenu()
    emitEvent(FloatingAssistantEvents.CYCLE_MODEL, Arguments.createMap())
  }

  override fun onOpenApp() {
    emitEvent(FloatingAssistantEvents.OPEN_APP, Arguments.createMap())
  }

  override fun onOpenLink(url: String) {
    val clean = url.trim()
    if (
      !clean.startsWith("http://", ignoreCase = true) &&
      !clean.startsWith("https://", ignoreCase = true)
    ) {
      cardView?.setStatus("Unsupported link.", true)
      return
    }
    try {
      val intent = Intent(Intent.ACTION_VIEW, Uri.parse(clean)).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      startActivity(intent)
    } catch (_: Throwable) {
      cardView?.setStatus("No browser can open this link.", true)
    }
  }

  override fun onReadScreen() {
    readScreenForContext()
  }

  override fun onScreenActionConfirmed() {
    val kind = pendingActionKind
    val argsJson = pendingActionArgs
    pendingActionKind = ""
    pendingActionArgs = ""
    cardView?.clearConfirmation()
    if (kind.isEmpty()) {
      return
    }
    val service = FloatingAssistantAccessibilityService.instance
    if (service == null) {
      cardView?.setStatus("Screen reader is off. Turn it on in the app.", true)
      return
    }
    val args = runCatching {
      JSONObject(argsJson.ifBlank { "{}" })
    }.getOrElse { JSONObject() }
    executeScreenAction(service, kind, args)
  }

  override fun onScreenActionCancelled() {
    pendingActionKind = ""
    pendingActionArgs = ""
    cardView?.clearConfirmation()
    cardView?.setStatus("Action cancelled.", false)
  }

  override fun onCollapse() {
    hideQuickMenu()
    hideCardWindow()
  }

  override fun onClose() {
    stopOverlayAndSelf(emitClose = true)
  }

  private fun copyToClipboard(text: String): Boolean {
    return try {
      val manager = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
      manager.setPrimaryClip(ClipData.newPlainText("BD reply", text))
      true
    } catch (_: Throwable) {
      false
    }
  }

  // ---------------------------------------------------------------------------
  // System TTS (speak replies)
  // ---------------------------------------------------------------------------

  fun speakText(requestId: String, text: String) {
    val clean = text.trim()
    if (clean.isEmpty()) {
      emitEvent(
        FloatingAssistantEvents.SPEECH_ERROR,
        Arguments.createMap().apply {
          putString("requestId", requestId)
          putString("message", "Nothing to speak.")
        },
      )
      return
    }
    val engine = tts ?: FloatingAssistantTts(applicationContext, ttsEvents).also {
      tts = it
    }
    setBubbleStateInternal("speaking")
    engine.speak(requestId, clean)
  }

  fun stopSpeaking() {
    tts?.stop()
    setBubbleStateInternal("idle")
  }

  private fun stopTtsQuietly() {
    tts?.stop()
  }

  // ---------------------------------------------------------------------------
  // Voice input (system speech-to-text)
  // ---------------------------------------------------------------------------

  private fun startVoice() {
    if (
      ContextCompat.checkSelfPermission(
        this,
        Manifest.permission.RECORD_AUDIO,
      ) != PackageManager.PERMISSION_GRANTED
    ) {
      val message =
        "Microphone permission is not granted. Allow Microphone in the app, then try again."
      cardView?.setStatus(message, true)
      emitVoiceError(message)
      return
    }
    val controller = voiceInput ?: FloatingAssistantVoiceInput(this).also {
      voiceInput = it
    }
    if (!controller.isAvailable()) {
      val message = "Speech recognition is not available on this device."
      cardView?.setStatus(message, true)
      emitVoiceError(message)
      return
    }
    stopTtsQuietly()
    voiceListening = true
    cardView?.setListening(true)
    cardView?.setStatus("Listening… Speak now.", false)
    emitEvent(
      FloatingAssistantEvents.VOICE_STATE,
      Arguments.createMap().apply {
        putString("requestId", activeRequestId)
        putBoolean("listening", true)
      },
    )
    controller.start(object : FloatingAssistantVoiceInput.Callback {
      override fun onPartial(text: String) {
        if (voiceListening) {
          cardView?.setStatus("Listening: $text", false)
        }
      }

      override fun onResult(text: String) {
        if (!voiceListening) {
          return
        }
        voiceListening = false
        cardView?.setListening(false)
        cardView?.setStatus("", false)
        emitEvent(
          FloatingAssistantEvents.VOICE_STATE,
          Arguments.createMap().apply {
            putString("requestId", activeRequestId)
            putBoolean("listening", false)
          },
        )
        emitEvent(
          FloatingAssistantEvents.VOICE_RESULT,
          Arguments.createMap().apply {
            putString("requestId", activeRequestId)
            putString("text", text)
          },
        )
        val clean = text.trim()
        if (clean.isEmpty()) {
          cardView?.setStatus("I did not catch that. Try again.", true)
        } else {
          cardView?.setInputText("")
          startAsk(clean)
        }
      }

      override fun onError(message: String) {
        voiceListening = false
        cardView?.setListening(false)
        cardView?.setStatus(message, true)
        emitEvent(
          FloatingAssistantEvents.VOICE_STATE,
          Arguments.createMap().apply {
            putString("requestId", activeRequestId)
            putBoolean("listening", false)
          },
        )
        emitVoiceError(message)
      }
    })
  }

  private fun stopVoice() {
    if (!voiceListening) {
      return
    }
    voiceListening = false
    voiceInput?.stop()
    cardView?.setListening(false)
    cardView?.setStatus("Voice input stopped.", false)
    emitEvent(
      FloatingAssistantEvents.VOICE_STATE,
      Arguments.createMap().apply {
        putString("requestId", activeRequestId)
        putBoolean("listening", false)
      },
    )
  }

  private fun emitVoiceError(message: String) {
    emitEvent(
      FloatingAssistantEvents.VOICE_ERROR,
      Arguments.createMap().apply {
        putString("requestId", activeRequestId)
        putString("message", message)
      },
    )
  }

  // ---------------------------------------------------------------------------
  // Press-and-hold: live voice + screen caption pill
  // ---------------------------------------------------------------------------

  private fun startHoldCapture() {
    if (holdActive) {
      return
    }
    holdActive = true
    holdTranscript = ""
    holdScreenContext = ""
    stopTtsQuietly()
    showCaptionPill()
    captionView?.showWords("")
    readScreenForHold()

    if (
      ContextCompat.checkSelfPermission(
        this,
        Manifest.permission.RECORD_AUDIO,
      ) != PackageManager.PERMISSION_GRANTED
    ) {
      captionView?.showHint(
        "Reading screen. Allow Microphone in the app, then hold again to talk.",
      )
      return
    }
    val controller = voiceInput ?: FloatingAssistantVoiceInput(this).also {
      voiceInput = it
    }
    if (!controller.isAvailable()) {
      captionView?.showHint("Speech recognition is not available on this device.")
      return
    }
    voiceListening = true
    controller.start(object : FloatingAssistantVoiceInput.Callback {
      override fun onPartial(text: String) {
        if (!holdActive) {
          return
        }
        holdTranscript = text
        captionView?.showWords(text)
      }

      override fun onResult(text: String) {
        if (!holdActive) {
          return
        }
        holdTranscript = text
        captionView?.showWords(text)
      }

      override fun onError(message: String) {
        if (!holdActive) {
          return
        }
        voiceListening = false
        captionView?.showHint(message)
      }
    })
  }

  /** Read the underlying app window once, without touching the card. */
  private fun readScreenForHold() {
    val service = FloatingAssistantAccessibilityService.instance ?: return
    val compressed = runCatching { service.readScreen() }.getOrNull() ?: return
    if (compressed.blocked) {
      return
    }
    holdScreenContext = FloatingScreenCompressor.formatScreenContext(compressed.text)
  }

  private fun finishHoldCapture(send: Boolean) {
    if (!holdActive) {
      return
    }
    holdActive = false
    voiceListening = false
    voiceInput?.stop()
    hideCaption()
    val spoken = holdTranscript.trim()
    val capturedContext = holdScreenContext
    holdTranscript = ""
    holdScreenContext = ""
    if (!send) {
      return
    }
    if (bubbleHidden) {
      showBubbleFromNotification()
    }
    showCard()
    screenContext = capturedContext
    if (spoken.isEmpty()) {
      cardView?.setStatus(
        if (capturedContext.isNotEmpty()) {
          "Read the screen. Hold the bubble and speak to ask about it."
        } else {
          "I did not catch that. Hold the bubble and speak."
        },
        true,
      )
      return
    }
    cardView?.setInputText("")
    startAsk(spoken)
  }

  private fun showCaptionPill() {
    if (captionView != null) {
      return
    }
    val bounds = screenBounds()
    val width = minOf(bounds.width - dp(24), dp(420)).coerceAtLeast(dp(180))
    val view = OverlayCaptionView(this)
    val params = WindowManager.LayoutParams(
      width,
      WindowManager.LayoutParams.WRAP_CONTENT,
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
        WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.START
      x = ((bounds.width - width) / 2).coerceAtLeast(0)
      y = bounds.topInset + dp(10)
    }
    try {
      windowManager.addView(view, params)
    } catch (_: Throwable) {
      return
    }
    captionView = view
    captionParams = params
  }

  private fun hideCaption() {
    val view = captionView
    captionView = null
    captionParams = null
    if (view != null) {
      runCatching { windowManager.removeView(view) }
    }
  }

  // ---------------------------------------------------------------------------
  // Calls from JavaScript (through FloatingAssistantModule)
  // ---------------------------------------------------------------------------

  fun showStreamChunk(requestId: String, fullText: String) {
    if (requestId != activeRequestId || pendingPrompt == null) {
      return
    }
    liveReply = fullText
    lastReplyText = ""
    cardView?.setReplyText(buildTranscriptText())
  }

  fun showReply(requestId: String, reply: String) {
    if (requestId != activeRequestId) {
      return
    }
    mainHandler.removeCallbacks(stopSafetyRunnable)
    val clean = reply.trim()
    val prompt = pendingPrompt
    if (prompt != null) {
      exchanges.add(Exchange(prompt, clean))
      pendingPrompt = null
    }
    liveReply = ""
    lastReplyText = clean
    isGenerating = false
    cardView?.setGenerating(false)
    cardView?.setStatus("", false)
    cardView?.setReplyText(buildTranscriptText())
    cardView?.updatePlayback(0.0, 0.0, false)
    setBubbleStateInternal("idle")
  }

  fun showAskError(requestId: String, message: String) {
    if (requestId != activeRequestId) {
      return
    }
    mainHandler.removeCallbacks(stopSafetyRunnable)
    val text = message.trim().ifEmpty { "Something went wrong." }
    val prompt = pendingPrompt
    if (prompt != null) {
      exchanges.add(Exchange(prompt, text))
      pendingPrompt = null
    }
    liveReply = ""
    lastReplyText = ""
    isGenerating = false
    cardView?.setGenerating(false)
    cardView?.setStatus("", false)
    cardView?.setReplyText(buildTranscriptText())
    cardView?.updatePlayback(0.0, 0.0, false)
    setBubbleStateInternal("idle")
  }

  fun showPlayback(elapsedSec: Double, durationSec: Double, playing: Boolean) {
    cardView?.updatePlayback(elapsedSec, durationSec, playing)
  }

  fun markPlaybackStopped() {
    cardView?.updatePlayback(0.0, 0.0, false)
  }

  fun setBubbleState(state: String) {
    val clean = when (state) {
      "thinking", "speaking", "searching" -> state
      else -> "idle"
    }
    setBubbleStateInternal(clean)
  }

  private fun setBubbleStateInternal(state: String) {
    val clean = when (state) {
      "thinking", "speaking", "searching" -> state
      else -> "idle"
    }
    val changed = bubbleView?.statusState != clean
    bubbleView?.statusState = clean
    setCharacterStateInternal(clean)
    if (changed || state == "idle") {
      updateNotification()
    }
  }

  /** Update the card status label without touching the bubble ring. */
  private fun setCharacterStateInternal(state: String) {
    val clean = FloatingAssistantAvatar.normalizeState(state)
    characterState = clean
    cardView?.setCharacterState(clean)
  }

  fun setModelLabel(label: String) {
    val clean = label.trim()
    if (clean.isEmpty()) {
      return
    }
    modelLabel = clean
    cardView?.setModelLabel(clean)
  }

  fun showStatusFromHost(message: String, isError: Boolean) {
    cardView?.setStatus(message, isError)
  }

  /** Web search mode: "off", "auto" or "on". Auto is the default. */
  private var webSearchMode = "auto"

  private fun normalizeWebMode(mode: String?): String = when (mode?.lowercase()?.trim()) {
    "on" -> "on"
    "off" -> "off"
    else -> "auto"
  }

  private fun readWebSearchMode(): String {
    val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val stored = prefs.getString(KEY_WEB_SEARCH_MODE, null)
    if (stored == null) {
      // Older builds stored a boolean only.
      return if (prefs.getBoolean(KEY_WEB_SEARCH, false)) "on" else "auto"
    }
    return normalizeWebMode(stored)
  }

  /** Chip cycle: Off -> Auto -> On -> Off. */
  override fun onToggleWebSearch() {
    val next = when (webSearchMode) {
      "off" -> "auto"
      "auto" -> "on"
      else -> "off"
    }
    applyWebSearchMode(next, announce = true)
    emitEvent(
      FloatingAssistantEvents.TOGGLE_WEB_SEARCH,
      Arguments.createMap().apply {
        putString("mode", webSearchMode)
        putBoolean("enabled", webSearchMode != "off")
      },
    )
  }

  fun setWebSearchModeFromHost(mode: String?) {
    applyWebSearchMode(normalizeWebMode(mode), announce = false)
  }

  private fun applyWebSearchMode(mode: String, announce: Boolean) {
    webSearchMode = normalizeWebMode(mode)
    getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .edit()
      .putString(KEY_WEB_SEARCH_MODE, webSearchMode)
      .putBoolean(KEY_WEB_SEARCH, webSearchMode == "on")
      .apply()
    cardView?.setWebSearchMode(webSearchMode)
    if (announce) {
      val label = when (webSearchMode) {
        "on" -> "On"
        "off" -> "Off"
        else -> "Auto"
      }
      cardView?.setStatus("Web: $label. The next answer can cite [1], [2].", false)
    }
  }

  // ---------------------------------------------------------------------------
  // Optional screen reader and safe opt-in phone actions
  // ---------------------------------------------------------------------------

  /** Read the current screen with the optional accessibility service. */
  fun readScreenForContext() {
    val service = FloatingAssistantAccessibilityService.instance
    if (service == null) {
      cardView?.setStatus(
        "Screen reader is off. Turn on the optional screen reader in the app.",
        true,
      )
      return
    }
    cardView?.setStatus("Reading screen…", false)
    setCharacterStateInternal(FloatingAssistantAvatar.STATE_READING)
    val compressed = runCatching { service.readScreen() }.getOrNull()
    if (compressed == null || compressed.blocked) {
      screenContext = ""
      cardView?.setStatus(
        compressed?.text ?: "Could not read the screen.",
        true,
      )
      setCharacterStateInternal(FloatingAssistantAvatar.STATE_IDLE)
      return
    }
    screenContext = FloatingScreenCompressor.formatScreenContext(compressed.text)
    cardView?.setStatus(
      "Read ${compressed.elements.size} elements. Ask a question about this screen.",
      false,
    )
    setCharacterStateInternal(FloatingAssistantAvatar.STATE_IDLE)
  }

  fun setScreenActionsEnabledFromHost(enabled: Boolean) {
    getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .edit()
      .putBoolean(KEY_SCREEN_ACTIONS, enabled)
      .apply()
  }

  private fun screenActionsEnabled(): Boolean =
    getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .getBoolean(KEY_SCREEN_ACTIONS, false)

  /** Reload the bubble image after the user picked or reset it in the app. */
  fun refreshBubbleAvatar() {
    mainHandler.post { bubbleView?.refreshAvatar() }
  }

  /** Run one opt-in phone action requested by the assistant. */
  fun performScreenActionFromHost(kind: String, argsJson: String) {
    mainHandler.post {
      val cleanKind = kind.trim().lowercase()
      if (cleanKind !in FloatingActionExecutor.SUPPORTED_KINDS) {
        cardView?.setStatus("Unsupported action.", true)
        return@post
      }
      if (!screenActionsEnabled()) {
        cardView?.setStatus("Turn on safe phone actions in the app first.", true)
        return@post
      }
      val service = FloatingAssistantAccessibilityService.instance
      if (service == null) {
        cardView?.setStatus("Screen reader is off. Turn it on in the app.", true)
        return@post
      }
      val args = runCatching {
        JSONObject(argsJson.ifBlank { "{}" })
      }.getOrElse { JSONObject() }
      val label = screenActionLabel(service, cleanKind, args)
      if (
        FloatingActionExecutor.requiresConfirmation(
          cleanKind,
          args,
          service.lastPackageName(),
          label,
        )
      ) {
        pendingActionKind = cleanKind
        pendingActionArgs = args.toString()
        if (!cardShown) {
          showCard()
        }
        cardView?.requestConfirmation(
          FloatingActionExecutor.confirmationMessage(cleanKind, args, label),
        )
        return@post
      }
      executeScreenAction(service, cleanKind, args)
    }
  }

  private fun screenActionLabel(
    service: FloatingAssistantAccessibilityService,
    kind: String,
    args: JSONObject,
  ): String? {
    if (kind != FloatingActionExecutor.KIND_TAP) {
      return null
    }
    val index = if (args.has("index")) args.optInt("index", -1) else -1
    if (index <= 0) {
      return null
    }
    return service.lastElements()[index]?.label
  }

  private fun executeScreenAction(
    service: FloatingAssistantAccessibilityService,
    kind: String,
    args: JSONObject,
  ) {
    val result = runCatching {
      FloatingActionExecutor.execute(service, kind, args)
    }.getOrElse { "Could not run the action." }
    val failed = result.startsWith("Could not") ||
      result.startsWith("Refused") ||
      result.startsWith("Unsupported") ||
      result.startsWith("Element") ||
      result.startsWith("Tap needs") ||
      result.startsWith("Type text needs")
    cardView?.setStatus(result, failed)
  }

  fun submitExternalPrompt(prompt: String) {
    val clean = prompt.trim()
    if (clean.isEmpty()) {
      return
    }
    if (bubbleHidden) {
      showBubbleFromNotification()
    }
    if (!cardShown) {
      showCard()
    }
    startAsk(clean)
  }

  /** Open the card with the text typed in. Nothing is sent until the user taps Send. */
  fun prefillPromptFromHost(prompt: String) {
    val clean = prompt.trim()
    if (clean.isEmpty()) {
      return
    }
    mainHandler.post {
      if (bubbleHidden) {
        showBubbleFromNotification()
      }
      if (!cardShown) {
        showCard()
      }
      cardView?.setInputText(clean)
      cardView?.setStatus("Shared text ready. Edit it, then tap Send.", false)
    }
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
    hideQuickMenu()
    removeDismissTarget()
    hideCaption()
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
    mainHandler.removeCallbacks(stopSafetyRunnable)
    voiceListening = false
    holdActive = false
    voiceInput?.stop()
    tts?.stop()
    removeAllOverlayViews()
    if (instance === this) {
      instance = null
    }
    foregroundStarted = false
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    stopSelf()
  }
}
