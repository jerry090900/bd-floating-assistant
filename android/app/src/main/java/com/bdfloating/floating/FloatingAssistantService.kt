package com.bdfloating.floating

import android.Manifest
import android.animation.ValueAnimator
import android.app.ActivityOptions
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
import android.graphics.Rect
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
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.bdfloating.R
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableArray
import com.facebook.react.bridge.WritableMap
import java.io.File
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.roundToInt

/**
 * Foreground service that owns every overlay window:
 *   - OverlayBubbleView (always while running)
 *   - OverlayPetPillView (beside the minimized bubble while busy or speaking)
 *   - OverlayAssistantCardView (only while expanded)
 *   - OverlayQuickMenuView (only while the double-tap menu is open)
 *
 * There is no drag-to-X close target: dragging only snaps to an edge.
 * Hide and Stop live in the quick menu and the notification.
 *
 * Started only from the visible Activity through FloatingAssistantModule.
 * Uses FOREGROUND_SERVICE_TYPE_SPECIAL_USE on Android 14+.
 */
class FloatingAssistantService :
  Service(),
  OverlayBubbleView.Listener,
  OverlayAssistantCardView.Callbacks,
  OverlayQuickMenuView.Callbacks,
  OverlayModelMenuView.Callbacks {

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
    /** Streaming text is painted at most this often (60–80 ms batch). */
    private const val STREAM_COALESCE_MS = 76L
    /** IME changes smaller than this many px are ignored (no window moves). */
    private const val IME_JITTER_PX = 8
    /** Gboard animates; resize the reply once the insets settle. */
    private const val IME_SETTLE_MS = 120L

    /** The Pet pill hides this long after the answer or speech ends. */
    private const val PET_PILL_HIDE_MS = 5000L
    /** A one-tap stop clears the speech pill for this long. */
    private const val PILL_SUPPRESS_MS = 3000L
    /** Action step text ("Opening Chrome…") stays visible this long. */
    private const val STEP_PILL_MS = 2500L
    /** How often the bubble checks for a fullscreen video or game. */
    private const val FULLSCREEN_CHECK_MS = 2000L
    /** Tucked bubble: quiet, small and half transparent over a video. */
    private const val TUCK_ALPHA = 0.35f
    private const val TUCK_SIZE_DP = OverlayBubbleView.MIN_SIZE_DP
    /** Tucked edge handle keeps a slim grip in a fullscreen video. */
    private const val TUCK_EDGE_HEIGHT_DP = OverlayBubbleView.EDGE_HANDLE_HEIGHT_MIN_DP
    /** Wait between two agent steps: Look -> Act -> Wait -> Verify. */
    private const val AGENT_STEP_WAIT_MS = 600L
    /** How long the card waits for the host model list before a fallback. */
    private const val MODEL_LIST_TIMEOUT_MS = 1500L
    private const val REQUEST_OPEN_APP = 71
  /** Rem falls asleep after this long without bubble activity. */
  private const val ASSISTANT_IDLE_SLEEP_MS = 30_000L
  private const val DEFAULT_ASSISTANT_NAME = "Rem"
    /** Leftover mood tags from older saved replies are never shown. */
    private val TAG_PATTERN = Regex(
      "\\[(?:happy|sad|angry|teasing|playful|excited|sleepy|sleeping|bored|surprised|shy|love|neutral|thinking|speaking|idle|error)]",
      RegexOption.IGNORE_CASE,
    )
    private val APP_LAUNCH_PATTERN =
      Regex("^(?:please\\s+)?(?:open|launch|start)\\s+(.+)$", RegexOption.IGNORE_CASE)
    private val PACKAGE_NAME_PATTERN =
      Regex("^[A-Za-z][A-Za-z0-9_]*\\.[A-Za-z][A-Za-z0-9_]*(?:\\.[A-Za-z][A-Za-z0-9_]*)+$")

    const val PREFS_NAME = "bd_floating_assistant_prefs"
    const val KEY_SCREEN_ACTIONS = "screen_actions_enabled"
    const val KEY_WEB_SEARCH = "web_search_enabled"
    const val KEY_WEB_SEARCH_MODE = "web_search_mode"
    private const val REQUEST_ACCESSIBILITY_SETTINGS = "__accessibility__"
    const val KEY_BUBBLE_SIZE = "bubble_size_dp"
    const val KEY_BUBBLE_OPACITY = "bubble_opacity"
    const val KEY_OVERLAY_MODE = "overlay_mode"
    const val KEY_EDGE_HEIGHT = "edge_height_dp"
    const val KEY_EDGE_OPACITY = "edge_opacity"
    /** Last finished chat pairs, so collapsing or a restart keeps the chat. */
    const val KEY_TRANSCRIPT = "chat_transcript"
    private const val MAX_TRANSCRIPT_EXCHANGES = 20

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
    /** Landscape camera cutout on the left edge, in px. */
    val leftInset: Int = 0,
    /** Landscape camera cutout on the right edge, in px. */
    val rightInset: Int = 0,
  )

  private data class Exchange(val prompt: String, val reply: String)

  private val mainHandler = Handler(Looper.getMainLooper())
  private lateinit var windowManager: WindowManager
  private var palette: FloatingAssistantPalette = FloatingAssistantPalette.DARK

  private var bubbleView: OverlayBubbleView? = null
  private var bubbleParams: WindowManager.LayoutParams? = null
  private var cardView: OverlayAssistantCardView? = null
  private var cardParams: WindowManager.LayoutParams? = null
  private var petPillView: OverlayPetPillView? = null
  private var petPillParams: WindowManager.LayoutParams? = null
  private var quickMenuView: OverlayQuickMenuView? = null
  private var quickMenuShown = false
  /** Desktop-style model dropdown: its own window under the card header. */
  private var modelMenuView: OverlayModelMenuView? = null
  /** Last overlay style applied, so a repeated config sync does nothing. */
  private var lastAppliedOverlayStyle = ""
  private var captionView: OverlayCaptionView? = null
  private var captionParams: WindowManager.LayoutParams? = null
  private var bubbleHidden = false

  private var cardShown = false
  private var foregroundStarted = false
  private var bubbleSizeDp = OverlayBubbleView.DEFAULT_SIZE_DP
  private var bubbleOpacity = 1f
  /** `bubble`, `edge_handle` or `character` (src/floating/overlayStyle.ts). */
  private var overlayMode = OverlayBubbleView.MODE_BUBBLE
  private var edgeHeightDp = OverlayBubbleView.EDGE_HANDLE_HEIGHT_DP
  private var edgeOpacity = 0.6f
  private var bubbleDragging = false
  /** True while the bubble is tucked small and quiet over a fullscreen app. */
  private var fullscreenTucked = false

  // Assistant pack layer: 12 states with short reactions over a base state.
  // Mirrors src/assistants/stateMachine.ts.
  private var assistantPackDir: File? = null
  private var assistantName = DEFAULT_ASSISTANT_NAME
  private var typingInCard = false
  private var assistantTransient = ""
  private var assistantTransientUntil = 0L
  private var assistantLastActiveAt = 0L
  private val assistantTickRunnable = Runnable {
    refreshAssistantVisualState()
    scheduleAssistantTick()
  }
  private var lastImeBottom = 0
  /** Hold-to-talk and card-minimized asks speak the reply instead of opening. */
  private var speakReplyWhenDone = false
  private var shuttingDown = false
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
  private var pendingStreamText = ""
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

  /** Pet pill auto-hides a few seconds after the answer or speech ends. */
  private val petPillHideRunnable = Runnable { hidePetPill(fade = true) }

  /** One tap on the bubble stops speech and clears the pill at once. */
  private var pillSuppressedUntil = 0L

  /** Compact step text while Rem acts on another app. */
  private var stepPillText = ""
  private var stepPillUntil = 0L
  private val stepPillClearRunnable = Runnable {
    if (SystemClock.elapsedRealtime() >= stepPillUntil) {
      stepPillText = ""
      refreshPetPill()
    }
  }

  /** Re-check the reply viewport after the card lays out. Never moves it. */
  private val imeRunnable = Runnable { applyImeShift() }

  /** One reply resize after the keyboard animation ends. */
  private var pendingImeBottom = 0
  private val imeSettleRunnable = Runnable { syncReplyViewport(pendingImeBottom) }

  /**
   * Watchdog: if the host never answers a Stop, the card still leaves
   * Thinking… and keeps any streamed text as a normal reply.
   */
  private val stopSafetyRunnable = Runnable {
    if (!isGenerating && pendingPrompt == null) {
      return@Runnable
    }
    isGenerating = false
    val prompt = pendingPrompt
    pendingPrompt = null
    if (prompt != null && liveReply.isNotBlank()) {
      exchanges.add(Exchange(prompt, liveReply.trim()))
      persistTranscript()
    }
    liveReply = ""
    cardView?.setGenerating(false)
    cardView?.setReplyText(buildTranscriptText())
    cardView?.setStatus("Stopped.", false)
    setBubbleStateInternal("idle")
    updateNotification()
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
    FloatingDebugLog.init(this)
    FloatingDebugLog.log("[BOOT]", "Overlay service created")
    windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
    readBubbleAppearance()
    initAssistantPack()
    restoreTranscript()
    createNotificationChannel()
    // Build the launchable app index once, in the background, so "open
    // YouTube" resolves without a slow PackageManager query per ask.
    FloatingAppIndex.start(this)
    // Warm the TTS engine now: the first spoken reply starts at once.
    if (tts == null) {
      tts = FloatingAssistantTts(applicationContext, ttsEvents)
    }
    application.registerComponentCallbacks(configCallbacks)
  }

  override fun onDestroy() {
    if (instance === this) {
      instance = null
    }
    runCatching { application.unregisterComponentCallbacks(configCallbacks) }
    FloatingAppIndex.stop(this)
    voiceListening = false
    holdActive = false
    hideCaption()
    voiceInput?.destroy()
    voiceInput = null
    tts?.shutdown()
    tts = null
    removeAllOverlayViews()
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

  /**
   * Update throttle key. The hidden state is part of the key, so hiding the
   * bubble always posts a fresh notification with its `Show bubble` action.
   */
  private fun notificationKey(): String =
    if (bubbleHidden) "hidden" else notificationStatusText()

  private fun buildNotification(): Notification {
    val builder = NotificationCompat.Builder(
      this,
      FloatingAssistantNotifications.CHANNEL_ID,
    )
      .setSmallIcon(R.drawable.ic_floating_notification)
      .setContentTitle(FloatingNotifyText.title(null, "BD Assistant"))
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setShowWhen(false)

    if (bubbleHidden) {
      // The body restores the bubble at once; only Show bubble and Stop stay.
      builder.setContentText("Bubble hidden. Tap Show bubble to restore.")
      builder.setContentIntent(
        servicePendingIntent(ACTION_SHOW_BUBBLE, requestCode = 4),
      )
      builder.addAction(
        0,
        "Show bubble",
        servicePendingIntent(ACTION_SHOW_BUBBLE, requestCode = 4),
      )
      builder.addAction(
        0,
        "Stop",
        servicePendingIntent(ACTION_STOP, requestCode = 1),
      )
      return builder.build()
    }

    builder.setContentText(notificationStatusText())
    // Tapping the body restores the character: show the bubble, or open the
    // card when she is already on screen.
    builder.setContentIntent(
      servicePendingIntent(ACTION_SHOW_BUBBLE, requestCode = 4),
    )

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
      "Stop",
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
    val wait = notifyThrottle.waitFor(notificationKey(), now) ?: return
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
    notifyThrottle.posted(notificationKey(), SystemClock.elapsedRealtime())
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
      // System bars and the camera cutout: in landscape the cutout sits on
      // the left or right edge, so both sides need their own inset.
      val insets = metrics.windowInsets.getInsets(
        WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout(),
      )
      return ScreenBounds(
        bounds.width(),
        bounds.height(),
        insets.top,
        insets.bottom,
        insets.left,
        insets.right,
      )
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

  /**
   * Last window geometry per view. A repeated layout pass with the same
   * position, size and flags is skipped, so animation ticks, status updates
   * and config syncs cannot re-layout the window under the keyboard.
   */
  private data class WindowGeometry(
    val x: Int,
    val y: Int,
    val width: Int,
    val height: Int,
    val flags: Int,
    val softInputMode: Int,
    val alpha: Float,
  )

  private val appliedGeometry = java.util.WeakHashMap<View, WindowGeometry>()

  /** Last logged window size per view, so `[OVERLAY]` stays short. */
  private val loggedWindowSize = java.util.WeakHashMap<View, String>()

  private fun geometryOf(params: WindowManager.LayoutParams): WindowGeometry =
    WindowGeometry(
      params.x,
      params.y,
      params.width,
      params.height,
      params.flags,
      params.softInputMode,
      params.alpha,
    )

  /** Drop the cache after a view is added or removed. */
  private fun forgetGeometry(view: View?) {
    if (view != null) {
      appliedGeometry.remove(view)
      loggedWindowSize.remove(view)
    }
  }

  private fun updateViewLayoutSafely(view: View, params: WindowManager.LayoutParams) {
    val geometry = geometryOf(params)
    if (appliedGeometry[view] == geometry) {
      // Nothing changed: an extra updateViewLayout makes Gboard blink.
      return
    }
    try {
      windowManager.updateViewLayout(view, params)
      appliedGeometry[view] = geometry
      val size = "${params.width}x${params.height}"
      if (loggedWindowSize[view] != size) {
        loggedWindowSize[view] = size
        FloatingDebugLog.log(
          "[OVERLAY]",
          "window ${params.width} x ${params.height} px at ${params.x},${params.y}",
        )
      }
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
    bubble.assistantPackDir = assistantPackDir
    bubble.assistantState = "idle"
    bubble.overlayMode = overlayMode
    bubble.bubbleSizeDp = if (fullscreenTucked) TUCK_SIZE_DP else bubbleSizeDp
    bubble.edgeHandleHeightDp = if (fullscreenTucked && overlayMode == OverlayBubbleView.MODE_EDGE_HANDLE) {
      TUCK_EDGE_HEIGHT_DP
    } else {
      edgeHeightDp
    }
    bubble.alpha = if (fullscreenTucked) tuckAlpha() else windowAlpha()
    val width = bubble.windowWidthPx
    val height = bubble.windowHeightPx
    val params = WindowManager.LayoutParams(
      width,
      height,
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.START
      x = (bounds.width - width - bounds.rightInset).coerceAtLeast(0)
      y = FloatingAssistantGeometry.clampY(
        (bounds.height * 0.36f).roundToInt(),
        bounds.topInset,
        bounds.bottomInset,
        bounds.height,
        height,
      )
    }
    return try {
      windowManager.addView(bubble, params)
      forgetGeometry(bubble)
      bubbleView = bubble
      bubbleParams = params
      updateBubbleMirror(bubble, params, bounds)
      scheduleFullscreenCheck()
      scheduleAssistantTick()
      markAssistantActivity()
      playAssistantReaction("wave", 1200L)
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
    cardView?.setAssistantName(assistantName)
    quickMenuView?.applyPalette(palette)
  }

  private fun readBubbleAppearance() {
    val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    bubbleSizeDp = prefs
      .getInt(KEY_BUBBLE_SIZE, OverlayBubbleView.DEFAULT_SIZE_DP)
      .coerceIn(OverlayBubbleView.MIN_SIZE_DP, OverlayBubbleView.MAX_SIZE_DP)
    bubbleOpacity = prefs.getFloat(KEY_BUBBLE_OPACITY, 1f).coerceIn(0.4f, 1f)
    // Fresh installs show Rem in the character style. A saved choice wins.
    overlayMode = normalizeOverlayMode(
      prefs.getString(KEY_OVERLAY_MODE, OverlayBubbleView.MODE_CHARACTER),
    )
    edgeHeightDp = prefs
      .getInt(KEY_EDGE_HEIGHT, OverlayBubbleView.EDGE_HANDLE_HEIGHT_DP)
      .coerceIn(
        OverlayBubbleView.EDGE_HANDLE_HEIGHT_MIN_DP,
        OverlayBubbleView.EDGE_HANDLE_HEIGHT_MAX_DP,
      )
    edgeOpacity = prefs.getFloat(KEY_EDGE_OPACITY, 0.6f).coerceIn(0.2f, 1f)
  }

  private fun normalizeOverlayMode(mode: String?): String = when (mode?.lowercase()?.trim()) {
    OverlayBubbleView.MODE_EDGE_HANDLE -> OverlayBubbleView.MODE_EDGE_HANDLE
    OverlayBubbleView.MODE_CHARACTER -> OverlayBubbleView.MODE_CHARACTER
    else -> OverlayBubbleView.MODE_BUBBLE
  }

  /** Idle opacity of the current style. */
  private fun windowAlpha(): Float =
    if (overlayMode == OverlayBubbleView.MODE_EDGE_HANDLE) edgeOpacity else bubbleOpacity

  /** Quiet opacity over a fullscreen video. */
  private fun tuckAlpha(): Float = minOf(windowAlpha(), TUCK_ALPHA)

  /**
   * Apply size (44-76 dp) and opacity (0.4-1) from the app screen at once.
   * Same limits as `src/floating/bubbleSettings.ts`.
   */
  fun applyBubbleAppearance(sizeDp: Int, opacity: Float) {
    mainHandler.post {
      bubbleSizeDp = sizeDp.coerceIn(
        OverlayBubbleView.MIN_SIZE_DP,
        OverlayBubbleView.MAX_SIZE_DP,
      )
      bubbleOpacity = opacity.coerceIn(0.4f, 1f)
      getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .edit()
        .putInt(KEY_BUBBLE_SIZE, bubbleSizeDp)
        .putFloat(KEY_BUBBLE_OPACITY, bubbleOpacity)
        .apply()
      applyOverlayWindow()
    }
  }

  /**
   * Switch between the bubble, the right edge handle and the user's sprite,
   * and apply the matching size and opacity at once. Same limits as
   * `src/floating/overlayStyle.ts`.
   */
  fun applyOverlayStyle(
    mode: String?,
    sizeDp: Int,
    opacity: Float,
    edgeHeight: Int,
    edgeAlpha: Float,
  ) {
    mainHandler.post {
      val styleKey = styleKeyOf(mode, sizeDp, opacity, edgeHeight, edgeAlpha)
      if (styleKey == lastAppliedOverlayStyle && bubbleView != null) {
        // Same style from a React Native config sync: keep the window as is.
        return@post
      }
      lastAppliedOverlayStyle = styleKey
      overlayMode = normalizeOverlayMode(mode)
      bubbleSizeDp = sizeDp.coerceIn(
        OverlayBubbleView.MIN_SIZE_DP,
        OverlayBubbleView.MAX_SIZE_DP,
      )
      bubbleOpacity = opacity.coerceIn(0.4f, 1f)
      edgeHeightDp = edgeHeight.coerceIn(
        OverlayBubbleView.EDGE_HANDLE_HEIGHT_MIN_DP,
        OverlayBubbleView.EDGE_HANDLE_HEIGHT_MAX_DP,
      )
      edgeOpacity = edgeAlpha.coerceIn(0.2f, 1f)
      getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .edit()
        .putString(KEY_OVERLAY_MODE, overlayMode)
        .putInt(KEY_BUBBLE_SIZE, bubbleSizeDp)
        .putFloat(KEY_BUBBLE_OPACITY, bubbleOpacity)
        .putInt(KEY_EDGE_HEIGHT, edgeHeightDp)
        .putFloat(KEY_EDGE_OPACITY, edgeOpacity)
        .apply()
      bubbleView?.overlayMode = overlayMode
      fullscreenTucked = false
      applyOverlayWindow()
    }
  }

  private fun styleKeyOf(
    mode: String?,
    sizeDp: Int,
    opacity: Float,
    edgeHeight: Int,
    edgeAlpha: Float,
  ): String = listOf(
    normalizeOverlayMode(mode),
    sizeDp,
    opacity,
    edgeHeight,
    edgeAlpha,
  ).joinToString("|")

  /** Resize the overlay window to the current style, then snap it. */
  private fun applyOverlayWindow() {
    val view = bubbleView ?: return
    val params = bubbleParams ?: return
    view.overlayMode = overlayMode
    view.bubbleSizeDp = if (fullscreenTucked) TUCK_SIZE_DP else bubbleSizeDp
    view.edgeHandleHeightDp = if (fullscreenTucked && overlayMode == OverlayBubbleView.MODE_EDGE_HANDLE) {
      TUCK_EDGE_HEIGHT_DP
    } else {
      edgeHeightDp
    }
    view.alpha = if (fullscreenTucked) tuckAlpha() else windowAlpha()
    val width = view.windowWidthPx
    val height = view.windowHeightPx
    params.width = width
    params.height = height
    params.x = FloatingAssistantGeometry.clamp(
      params.x,
      0,
      maxHorizontalOffset(screenBounds(), width),
    )
    params.y = FloatingAssistantGeometry.clampY(
      params.y,
      screenBounds().topInset,
      screenBounds().bottomInset,
      screenBounds().height,
      height,
    )
    snapBubble(animate = false)
    if (petPillView != null) {
      positionPetPill()
    }
  }

  /** Largest safe window x: never inside the right cutout or status bar. */
  private fun maxHorizontalOffset(bounds: ScreenBounds, width: Int): Int =
    (bounds.width - width - bounds.rightInset).coerceAtLeast(0)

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

  /**
   * One tap stops speech while the bubble talks: no text, no card. A tap while
   * it is quiet opens or closes the chat card.
   *
   * Rule mirrored in `src/floating/minimizedReply.ts` and
   * `src/floating/bubbleTap.ts`.
   */
  override fun onBubbleTap() {
    if (quickMenuShown) {
      hideQuickMenu()
      return
    }
    markAssistantActivity()
    if (bubbleView?.statusState == "speaking" || tts?.isSpeaking() == true) {
      stopSpeechFromTap()
      return
    }
    // The facing side picks the tap sheet: mirrored on the right edge.
    if (!isGenerating) {
      playAssistantReaction(if (bubbleView?.mirrored == true) "tapRight" else "tapLeft", 400L)
      runCatching { AssistantPackManager.recordBond(this, "tap") }
    }
    toggleCard()
  }

  /** Double tap opens the quick actions menu (it holds the Hide button). */
  override fun onBubbleDoubleTap() {
    if (quickMenuShown) {
      hideQuickMenu()
      return
    }
    markAssistantActivity()
    showQuickMenu()
  }

  /** Press and hold: read the screen and start live voice captions. */
  override fun onBubbleHoldStart() {
    hideQuickMenu()
    markAssistantActivity()
    playAssistantReaction("special", 1200L)
    startHoldCapture()
  }

  override fun onBubbleHoldEnd() {
    markAssistantActivity()
    finishHoldCapture(send = true)
  }

  override fun onBubbleHoldCancel() {
    markAssistantActivity()
    finishHoldCapture(send = false)
  }

  /**
   * Stop is instant: the card leaves Thinking… in a few milliseconds, before
   * the JS layer even answers. A partial answer that arrives later with the
   * same request id replaces this "Stopped." line.
   */
  private fun requestStopFromCard() {
    stopPhoneAgent()
    mainHandler.removeCallbacks(stopSafetyRunnable)
    mainHandler.removeCallbacks(streamFlushRunnable)
    streamFlushScheduled = false
    pendingStreamText = ""
    if (isGenerating) {
      isGenerating = false
      cardView?.setGenerating(false)
    }
    cardView?.setStatus("Stopped.", false)
    setBubbleStateInternal("idle")
    updateNotification()
    // The host aborts its fetch; this is a no-op when it already stopped.
    emitEvent(FloatingAssistantEvents.STOP, Arguments.createMap())
    // Keep the card honest if the host never answers.
    mainHandler.postDelayed(stopSafetyRunnable, STOP_SAFETY_MS)
  }

  override fun onBubbleDragStart(rawX: Float, rawY: Float) {
    hideQuickMenu()
    markAssistantActivity()
    bubbleDragging = true
    snapAnimator?.cancel()
    snapAnimator = null
    val params = bubbleParams ?: return
    dragOffsetX = rawX - params.x
    dragOffsetY = rawY - params.y
  }

  override fun onBubbleDragMove(rawX: Float, rawY: Float) {
    val params = bubbleParams ?: return
    val bounds = screenBounds()
    val view = bubbleView ?: return
    val width = view.windowWidthPx
    val height = view.windowHeightPx
    // The edge handle stays flush with the right edge: only up and down.
    params.x = if (overlayMode == OverlayBubbleView.MODE_EDGE_HANDLE) {
      maxHorizontalOffset(bounds, width)
    } else {
      FloatingAssistantGeometry.clamp(
        (rawX - dragOffsetX).roundToInt(),
        bounds.leftInset,
        maxHorizontalOffset(bounds, width),
      )
    }
    params.y = FloatingAssistantGeometry.clampY(
      (rawY - dragOffsetY).roundToInt(),
      bounds.topInset,
      bounds.bottomInset,
      bounds.height,
      height,
    )
    bubbleView?.let {
      updateViewLayoutSafely(it, params)
      updateBubbleMirror(it, params, bounds)
    }
    if (petPillView != null) {
      positionPetPill()
    }
  }

  /**
   * The bubble slides to the nearer left or right edge, so it is always easy
   * to find and never sits in the middle of a video. The vertical position is
   * kept.
   */
  override fun onBubbleDragEnd(rawX: Float, rawY: Float) {
    bubbleDragging = false
    val params = bubbleParams
    // On the edge handle, a swipe inward opens the card.
    val swipedInward = overlayMode == OverlayBubbleView.MODE_EDGE_HANDLE &&
      params != null &&
      rawX < params.x - dp(14)
    snapBubble(animate = true)
    if (petPillView != null) {
      mainHandler.post { positionPetPill() }
    }
    if (swipedInward && !cardShown) {
      showCard()
    }
  }

  /** Mirror Rem on the right edge so the sprite faces inward. */
  private fun updateBubbleMirror(
    view: OverlayBubbleView,
    params: WindowManager.LayoutParams,
    bounds: ScreenBounds,
  ) {
    val size = view.bubbleSizePx
    view.mirrored = params.x + size / 2 > bounds.width / 2
  }

  private fun snapBubble(animate: Boolean) {
    val view = bubbleView ?: return
    val params = bubbleParams ?: return
    val bounds = screenBounds()
    val width = view.windowWidthPx
    val height = view.windowHeightPx
    // A landscape camera cutout must never cover the bubble: the snap margin
    // grows to the cutout on each side, so both edges stay usable.
    val leftMargin = maxOf(dp(6), bounds.leftInset)
    val rightMargin = maxOf(dp(6), bounds.rightInset)
    val maxX = (bounds.width - width - rightMargin).coerceAtLeast(leftMargin)
    val centeredX = params.x + width / 2
    val targetX = if (centeredX < bounds.width / 2) leftMargin.coerceAtMost(maxX) else maxX
    val targetY = FloatingAssistantGeometry.clampY(
      params.y,
      bounds.topInset,
      bounds.bottomInset,
      bounds.height,
      height,
    )

    snapAnimator?.cancel()
    snapAnimator = null

    if (!animate || (params.x == targetX && params.y == targetY)) {
      params.x = targetX
      params.y = targetY
      updateViewLayoutSafely(view, params)
      updateBubbleMirror(view, params, bounds)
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
        updateBubbleMirror(view, current, bounds)
      }
    }
    snapAnimator = animator
    animator.start()
  }

  // ---------------------------------------------------------------------------
  // Pet status pill (AntiGem style)
  // ---------------------------------------------------------------------------

  /** Pill text: busy states, else a short preview of the newest reply. */
  private fun petPillText(): String {
    if (shuttingDown || bubbleHidden || bubbleView == null) {
      return ""
    }
    // Action step text shows beside Rem even with the card open.
    if (
      stepPillText.isNotEmpty() &&
      SystemClock.elapsedRealtime() < stepPillUntil
    ) {
      return stepPillText
    }
    if (cardShown) {
      return ""
    }
    // A one-tap stop clears the speech pill for a moment.
    if (SystemClock.elapsedRealtime() < pillSuppressedUntil) {
      return ""
    }
    // Activity only: never a reply preview. A closed card must not show its
    // answer as text over another app (see src/floating/minimizedReply.ts).
    return when {
      bubbleView?.statusState == "speaking" -> "Speaking…"
      isGenerating ->
        if (bubbleView?.statusState == "searching") "Searching web…" else "Thinking…"
      else -> ""
    }
  }

  /** Show or hide the pill for the current state. */
  private fun refreshPetPill() {
    val text = petPillText()
    mainHandler.removeCallbacks(petPillHideRunnable)
    if (text.isEmpty()) {
      hidePetPill(fade = false)
      return
    }
    if (!showPetPill(text)) {
      return
    }
    val busy = isGenerating ||
      bubbleView?.statusState == "speaking" ||
      SystemClock.elapsedRealtime() < stepPillUntil
    if (!busy) {
      mainHandler.postDelayed(petPillHideRunnable, PET_PILL_HIDE_MS)
    }
  }

  /** Show one short action step, for example "Opening Chrome…". */
  private fun showStepPill(text: String) {
    val clean = text.trim()
    if (clean.isEmpty()) {
      return
    }
    stepPillText = clean
    stepPillUntil = SystemClock.elapsedRealtime() + STEP_PILL_MS
    mainHandler.removeCallbacks(stepPillClearRunnable)
    mainHandler.postDelayed(stepPillClearRunnable, STEP_PILL_MS)
    refreshPetPill()
  }

  private fun clearStepPill() {
    stepPillText = ""
    stepPillUntil = 0L
    mainHandler.removeCallbacks(stepPillClearRunnable)
    refreshPetPill()
  }

  private fun showPetPill(text: String): Boolean {
    val bounds = screenBounds()
    if (petPillView == null) {
      val view = OverlayPetPillView(this)
      val params = WindowManager.LayoutParams(
        WindowManager.LayoutParams.WRAP_CONTENT,
        WindowManager.LayoutParams.WRAP_CONTENT,
        WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
          WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
          WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
        PixelFormat.TRANSLUCENT,
      ).apply {
        gravity = Gravity.TOP or Gravity.START
        x = bounds.width
        y = bounds.topInset
      }
      try {
        windowManager.addView(view, params)
      } catch (_: Throwable) {
        return false
      }
      petPillView = view
      petPillParams = params
    }
    val view = petPillView ?: return false
    view.maxWidth = dp(OverlayPetPillView.MAX_WIDTH_DP)
    view.setPillText(text)
    positionPetPill()
    view.post { positionPetPill() }
    return true
  }

  /**
   * The speech pill sits cleanly above her head, centred on the bubble. When
   * there is no room above, it drops just below her instead.
   */
  private fun positionPetPill() {
    val view = petPillView ?: return
    val params = petPillParams ?: return
    val bubble = bubbleParams ?: return
    val bubbleWidth = bubbleView?.windowWidthPx ?: return
    val bubbleHeight = bubbleView?.windowHeightPx ?: bubbleWidth
    val bounds = screenBounds()
    val pillWidth = view.width.coerceAtLeast(dp(60))
    val pillHeight = view.height.coerceAtLeast(dp(32))
    val gap = dp(6)
    val centeredX = bubble.x + bubbleWidth / 2 - pillWidth / 2
    params.x = FloatingAssistantGeometry.clamp(
      centeredX,
      0,
      (bounds.width - pillWidth).coerceAtLeast(0),
    )
    val above = bubble.y - pillHeight - gap
    val rawY = if (above >= bounds.topInset) above else bubble.y + bubbleHeight + gap
    params.y = FloatingAssistantGeometry.clamp(
      rawY,
      bounds.topInset,
      (bounds.height - bounds.bottomInset - pillHeight).coerceAtLeast(bounds.topInset),
    )
    updateViewLayoutSafely(view, params)
  }

  private fun hidePetPill(fade: Boolean) {
    mainHandler.removeCallbacks(petPillHideRunnable)
    val view = petPillView
    petPillView = null
    petPillParams = null
    if (view == null) {
      return
    }
    if (!fade) {
      runCatching { windowManager.removeView(view) }
      return
    }
    view.fadeOut { runCatching { windowManager.removeView(view) } }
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
    val bubbleSize = bubbleView?.windowWidthPx ?: dp(60)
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

  override fun onQuickOpenChat() {
    hideQuickMenu()
    if (bubbleHidden) {
      showBubbleFromNotification()
    }
    if (!cardShown) {
      showCard()
    }
  }

  override fun onQuickNewChat() {
    hideQuickMenu()
    performNewChat()
  }

  override fun onQuickSpeakLast() {
    hideQuickMenu()
    val text = lastReplyText.trim()
    if (text.isEmpty()) {
      showPetPillHint("No reply to speak yet.")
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

  override fun onQuickSwitchProvider() {
    hideQuickMenu()
    emitEvent(FloatingAssistantEvents.CYCLE_MODEL, Arguments.createMap())
  }

  override fun onQuickStop() {
    hideQuickMenu()
    stopPhoneAgent()
    stopSpeechFromTap()
    if (isGenerating) {
      requestStopFromCard()
    }
    showStepPill("Stopped.")
  }

  override fun onQuickHide() {
    hideQuickMenu()
    hideBubble()
  }

  override fun onQuickSettings() {
    hideQuickMenu()
    // The same PendingIntent path as Open App, so Android 14+ allows it.
    onOpenApp()
  }

  override fun onDismiss() {
    hideQuickMenu()
  }

  // ---------------------------------------------------------------------------
  // Auto-tuck in fullscreen video and games
  // ---------------------------------------------------------------------------

  private val fullscreenRunnable = Runnable { checkFullscreenTuck() }

  private fun scheduleFullscreenCheck() {
    mainHandler.removeCallbacks(fullscreenRunnable)
    if (!bubbleHidden && bubbleView != null && !shuttingDown) {
      mainHandler.postDelayed(fullscreenRunnable, FULLSCREEN_CHECK_MS)
    }
  }

  /**
   * True when the app under the bubble hides the status bar, for example a
   * fullscreen video or a game. Reading the window insets costs nothing and
   * never moves the window by itself.
   */
  /**
   * Make the overlay pass touches through for one gesture tap, so a
   * `dispatchGesture` tap lands on the app below. Restored right after.
   */
  fun suspendTouchForGesture(durationMs: Long = 240L) {
    mainHandler.post {
      bubbleParams?.let { params ->
        params.flags = params.flags or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
        bubbleView?.let { updateViewLayoutSafely(it, params) }
      }
      cardParams?.let { params ->
        params.flags = params.flags or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
        cardView?.let { updateViewLayoutSafely(it, params) }
      }
      mainHandler.removeCallbacks(restoreTouchRunnable)
      mainHandler.postDelayed(restoreTouchRunnable, durationMs)
    }
  }

  private val restoreTouchRunnable = Runnable {
    bubbleParams?.let { params ->
      params.flags = params.flags and WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE.inv()
      bubbleView?.let { updateViewLayoutSafely(it, params) }
    }
    cardParams?.let { params ->
      params.flags = params.flags and WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE.inv()
      cardView?.let { updateViewLayoutSafely(it, params) }
    }
  }

  private fun isFullscreenApp(): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
      return false
    }
    val insets = bubbleView?.rootWindowInsets ?: return false
    val statusVisible = insets.isVisible(WindowInsets.Type.statusBars())
    val navVisible = insets.isVisible(WindowInsets.Type.navigationBars())
    return !statusVisible && !navVisible
  }

  /** Tuck small and quiet over a fullscreen app, then restore on exit. */
  private fun checkFullscreenTuck() {
    scheduleFullscreenCheck()
    val view = bubbleView ?: return
    if (bubbleHidden || shuttingDown || bubbleDragging) {
      return
    }
    val tuck = !cardShown && !quickMenuShown && isFullscreenApp()
    if (tuck == fullscreenTucked) {
      return
    }
    fullscreenTucked = tuck
    val params = bubbleParams ?: return
    val bounds = screenBounds()
    view.bubbleSizeDp = if (tuck) TUCK_SIZE_DP else bubbleSizeDp
    view.edgeHandleHeightDp = if (tuck && overlayMode == OverlayBubbleView.MODE_EDGE_HANDLE) {
      TUCK_EDGE_HEIGHT_DP
    } else {
      edgeHeightDp
    }
    view.alpha = if (tuck) tuckAlpha() else windowAlpha()
    val width = view.windowWidthPx
    val height = view.windowHeightPx
    params.width = width
    params.height = height
    params.x = FloatingAssistantGeometry.clamp(
      params.x,
      bounds.leftInset,
      maxHorizontalOffset(bounds, width),
    )
    params.y = FloatingAssistantGeometry.clampY(
      params.y,
      bounds.topInset,
      bounds.bottomInset,
      bounds.height,
      height,
    )
    snapBubble(animate = true)
    if (petPillView != null) {
      positionPetPill()
    }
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
    hideModelMenu()
    hideCardWindow()
    hidePetPill(fade = false)
    hideCaption()
    val bubble = bubbleView
    if (bubble != null) {
      bubble.animate().cancel()
      bubble.listener = null
      // Stop the GIF before the window goes away, to save RAM.
      bubble.stopAvatarAnimation()
      forgetGeometry(bubble)
      runCatching { windowManager.removeView(bubble) }
    }
    bubbleView = null
    bubbleParams = null
    bubbleHidden = true
    mainHandler.removeCallbacks(fullscreenRunnable)
    updateNotification()
  }

  /**
   * Restore the character from the notification body or its Show bubble
   * action: reopen the hidden bubble, or the card when she is on screen.
   */
  private fun showBubbleFromNotification() {
    if (!bubbleHidden && bubbleView != null) {
      if (!cardShown) {
        showCard()
      }
      return
    }
    bubbleHidden = false
    fullscreenTucked = false
    if (!ensureOverlayViews()) {
      emitEvent(
        FloatingAssistantEvents.OPEN_APP,
        Arguments.createMap(),
      )
      return
    }
    updatePalette()
    snapBubble(animate = false)
    scheduleFullscreenCheck()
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
      WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
        WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH or
        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.TRANSLUCENT,
    ).apply {
      // Focusable from the first frame and never toggled: the keyboard must
      // not change the window flags, or Gboard makes the card blink. The card
      // is anchored at the top centre and never moved for the keyboard.
      gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
      x = 0
      y = bounds.topInset + dp(12)
      softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE or
        WindowManager.LayoutParams.SOFT_INPUT_STATE_UNSPECIFIED
    }
  }

  /**
   * Keep the finished pairs in private preferences. The card is a temporary
   * window: collapsing it (or Android restarting the service) must never
   * lose the chat or reset it to the welcome placeholder.
   */
  private fun persistTranscript() {
    val array = JSONArray()
    exchanges.takeLast(MAX_TRANSCRIPT_EXCHANGES).forEach { exchange ->
      array.put(
        JSONObject()
          .put("p", exchange.prompt)
          .put("r", exchange.reply),
      )
    }
    runCatching {
      getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .edit()
        .putString(KEY_TRANSCRIPT, array.toString())
        .apply()
    }
  }

  private fun restoreTranscript() {
    val raw = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .getString(KEY_TRANSCRIPT, null) ?: return
    runCatching {
      val array = JSONArray(raw)
      exchanges.clear()
      for (i in 0 until array.length()) {
        val record = array.optJSONObject(i) ?: continue
        val prompt = record.optString("p", "").trim()
        val reply = record.optString("r", "").trim()
        if (prompt.isEmpty() && reply.isEmpty()) {
          continue
        }
        exchanges.add(Exchange(prompt, reply))
      }
      lastReplyText = exchanges.lastOrNull()?.reply.orEmpty()
      lastPromptText = exchanges.lastOrNull()?.prompt.orEmpty()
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
    hideModelMenu()
    view.clearConfirmation()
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
    // The card never moves for the keyboard: only the reply viewport shrinks.
    // Reading insets here (and nowhere else) removes the old
    // updateViewLayout feedback loop that made the window flash.
    ViewCompat.setOnApplyWindowInsetsListener(view) { _, insets ->
      val imeBottom = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
      scheduleViewportUpdate(imeBottom)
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
    hidePetPill(fade = false)
    view.requestApplyInsets()
  }

  private fun hideCardWindow() {
    hideModelMenu()
    val view = cardView
    if (view != null) {
      view.clearInputFocus()
      view.animate().cancel()
      forgetGeometry(view)
      runCatching { windowManager.removeView(view) }
    }
    cardShown = false
    cardParams = null
    lastImeBottom = 0
    refreshPetPill()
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
    hideModelMenu()
    snapAnimator?.cancel()
    snapAnimator = null
    snapBubble(animate = false)

    if (cardShown) {
      val view = cardView
      if (view != null) {
        val newParams = cardLayoutParams(screenBounds())
        cardParams = newParams
        updateViewLayoutSafely(view, newParams)
      }
    }

    if (petPillView != null) {
      positionPetPill()
    }

    captionParams?.let { params ->
      params.y = screenBounds().topInset + dp(10)
      captionView?.let { updateViewLayoutSafely(it, params) }
    }
  }

  /** IME height right now, from the window insets or the visible frame. */
  private fun currentImeBottom(view: View, bounds: ScreenBounds): Int {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      val fromInsets =
        view.rootWindowInsets?.getInsets(WindowInsets.Type.ime())?.bottom ?: 0
      if (fromInsets > 0) {
        return fromInsets
      }
    }
    val frame = Rect()
    view.getWindowVisibleDisplayFrame(frame)
    val hidden = bounds.height - frame.bottom
    return if (hidden > bounds.height * 0.12f) hidden else 0
  }

  /**
   * Shrink or restore the reply viewport only. The card window keeps its
   * fixed top anchor, so the input row, Send/Stop and the chip bar always
   * stay visible above Gboard. Ignores tiny inset jitter (8 px or less).
   */
  /**
   * Gboard sends many inset frames while it opens. Wait for the last one and
   * resize the reply viewport once, so nothing blinks.
   */
  private fun scheduleViewportUpdate(imeBottom: Int) {
    if (cardView == null) {
      return
    }
    if (kotlin.math.abs(imeBottom - lastImeBottom) <= IME_JITTER_PX) {
      return
    }
    pendingImeBottom = imeBottom
    mainHandler.removeCallbacks(imeSettleRunnable)
    mainHandler.postDelayed(imeSettleRunnable, IME_SETTLE_MS)
  }

  private fun syncReplyViewport(imeBottom: Int) {
    if (!cardShown) {
      return
    }
    val view = cardView ?: return
    if (kotlin.math.abs(imeBottom - lastImeBottom) <= IME_JITTER_PX) {
      return
    }
    lastImeBottom = imeBottom
    val bounds = screenBounds()
    val keyboardOpen = imeBottom > 0
    view.setReplyHeightPx(
      if (keyboardOpen) {
        minOf(dp(132), (bounds.height * 0.2f).toInt()).coerceAtLeast(dp(72))
      } else {
        (bounds.height * 0.34f).toInt()
      },
    )
  }

  /** Re-read the IME height after a layout pass, without moving the window. */
  private fun applyImeShift() {
    if (!cardShown) {
      return
    }
    val view = cardView ?: return
    if (lastImeBottom == 0) {
      syncReplyViewport(currentImeBottom(view, screenBounds()))
    }
  }

  // ---------------------------------------------------------------------------
  // Card callbacks (OverlayAssistantCardView.Callbacks)
  // ---------------------------------------------------------------------------

  override fun onSend(prompt: String) {
    typingInCard = false
    startAsk(prompt)
  }

  override fun onTypingChanged(typing: Boolean) {
    typingInCard = typing
    markAssistantActivity()
    refreshAssistantVisualState()
  }

  private fun startAsk(prompt: String, speakWhenDone: Boolean = false) {
    val clean = prompt.trim()
    if (clean.isEmpty()) {
      return
    }
    // A clear "open <app>" never goes to the model: Rem launches the app
    // from the in-memory index and the answer costs no tokens.
    if (tryLocalAppLaunch(clean)) {
      return
    }
    speakReplyWhenDone = speakWhenDone
    // A new ask clears the one-tap stop silence.
    pillSuppressedUntil = 0L
    clearStepPill()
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

  /**
   * Local app launch: "open YouTube", "launch Chrome", "open Settings app"
   * and similar. It runs on the phone before the model is called, so a clear
   * command costs no tokens. The trailing word "app" / "application" is
   * dropped first, so "Open youtube app" means YouTube.
   */
  private fun tryLocalAppLaunch(prompt: String): Boolean {
    val match = APP_LAUNCH_PATTERN.matchEntire(prompt) ?: return false
    val raw = match.groupValues[1].trim()
    if (raw.isEmpty()) {
      return false
    }
    val name = raw
      .replace(Regex("\\s+(?:app|application)$", RegexOption.IGNORE_CASE), "")
      .trim()
    if (name.isEmpty() || name.length > 60) {
      return false
    }
    // `open com.example.app` stays an explicit package request.
    val packageName = if (name.matches(PACKAGE_NAME_PATTERN)) {
      name
    } else {
      FloatingAppIndex.resolve(name) ?: return false
    }
    showStepPill("Opening ${FloatingAppIndex.labelFor(packageName) ?: name}…")
    return launchPackage(packageName)
  }

  /** Start any installed app from the overlay, on Android 11–17. */
  private fun launchPackage(packageName: String): Boolean {
    val launch = packageManager.getLaunchIntentForPackage(packageName) ?: return false
    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
    return launchIntent(launch, packageName)
  }

  private fun launchIntent(intent: Intent, packageName: String): Boolean {
    return try {
      val pending = PendingIntent.getActivity(
        this,
        packageName.hashCode() and 0xFF,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        val options = ActivityOptions.makeBasic().setPendingIntentBackgroundActivityStartMode(
          ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOW_IF_VISIBLE,
        )
        pending.send(this, 0, null, null, null, null, options.toBundle())
      } else {
        pending.send()
      }
      clearStepPill()
      true
    } catch (_: Throwable) {
      try {
        startActivity(intent)
        clearStepPill()
        true
      } catch (_: Throwable) {
        showStepPill("Could not open $packageName.")
        false
      }
    }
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
    speakReplyWhenDone = false
    activeRequestId = ""
    pendingPrompt = null
    liveReply = ""
    lastPromptText = ""
    lastReplyText = ""
    pendingStreamText = ""
    streamFlushScheduled = false
    mainHandler.removeCallbacks(streamFlushRunnable)
    isGenerating = false
    exchanges.clear()
    persistTranscript()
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

  // ---------------------------------------------------------------------------
  // Model header: every remote model plus local `.gguf` models
  // ---------------------------------------------------------------------------

  private var modelRequestId = ""
  private val modelFallbackRunnable = Runnable {
    cardView?.setStatus(
      "No models saved yet. Add a provider or a .gguf model in the app.",
      true,
    )
  }

  /** Tap on the header model name: ask the host for the merged list. */
  override fun onShowModels() {
    if (!cardShown) {
      showCard()
    }
    val id = "models-${UUID.randomUUID()}"
    modelRequestId = id
    cardView?.setStatus("Loading models…", false)
    emitEvent(
      FloatingAssistantEvents.LIST_MODELS,
      Arguments.createMap().apply { putString("requestId", id) },
    )
    mainHandler.removeCallbacks(modelFallbackRunnable)
    mainHandler.postDelayed(modelFallbackRunnable, MODEL_LIST_TIMEOUT_MS)
  }

  /** Fill the card list with the host's remote and local models. */
  fun showModelChooserFromHost(requestId: String, modelsJson: String) {
    mainHandler.post {
      if (requestId.isNotEmpty() && requestId != modelRequestId) {
        return@post
      }
      mainHandler.removeCallbacks(modelFallbackRunnable)
      val rows = ArrayList<Pair<String, String>>()
      runCatching {
        val array = JSONArray(modelsJson.ifBlank { "[]" })
        for (index in 0 until array.length()) {
          val item = array.optJSONObject(index) ?: continue
          val id = item.optString("id", "").trim()
          val label = item.optString("label", "").trim()
          if (id.isNotEmpty() && label.isNotEmpty()) {
            rows.add(id to label)
          }
        }
      }
      if (!cardShown) {
        showCard()
      }
      cardView?.setStatus("", false)
      showModelMenu(rows)
    }
  }

  override fun onModelSelected(id: String, label: String) {
    modelRequestId = ""
    mainHandler.removeCallbacks(modelFallbackRunnable)
    hideModelMenu()
    setModelLabel(label)
    emitEvent(
      FloatingAssistantEvents.PICK_MODEL,
      Arguments.createMap().apply { putString("id", id) },
    )
    cardView?.setStatus("Now using $label.", false)
  }

  /** A row in the dropdown was tapped: switch at once, then close it. */
  override fun onModelMenuPick(id: String, label: String) {
    onModelSelected(id, label)
  }

  override fun onModelMenuDismiss() {
    hideModelMenu()
  }

  /**
   * Show the model dropdown under the card header. It is a separate overlay
   * window, so the card never resizes and the input keeps focus.
   */
  private fun showModelMenu(rows: List<Pair<String, String>>) {
    hideModelMenu()
    val bounds = screenBounds()
    val cardWidth = cardParams?.width ?: dp(360)
    val menuWidth = (cardWidth - dp(32)).coerceIn(dp(180), dp(420))
    val view = OverlayModelMenuView(this, palette, this)
    view.setModels(rows, modelLabel)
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
      val cardLeft = ((bounds.width - cardWidth) / 2).coerceAtLeast(0)
      x = (cardLeft + dp(16)).coerceIn(0, (bounds.width - menuWidth).coerceAtLeast(0))
      val anchorY = cardView?.modelHeaderAnchorY() ?: (bounds.topInset + dp(150))
      y = (anchorY + dp(6)).coerceIn(
        bounds.topInset,
        (bounds.height - bounds.bottomInset - dp(240)).coerceAtLeast(bounds.topInset),
      )
    }
    try {
      windowManager.addView(view, params)
    } catch (_: Throwable) {
      return
    }
    modelMenuView = view
  }

  private fun hideModelMenu() {
    val view = modelMenuView
    modelMenuView = null
    if (view != null) {
      runCatching { windowManager.removeView(view) }
    }
  }

  /**
   * Open App: collapse the card, hand the finished chat to the main app and
   * start it through a PendingIntent. Android 14+ allows a background
   * activity start from a visible overlay through
   * MODE_BACKGROUND_ACTIVITY_START_ALLOW_IF_VISIBLE.
   */
  override fun onOpenApp() {
    hideQuickMenu()
    hideCardWindow()
    try {
      emitEvent(
        FloatingAssistantEvents.OPEN_APP,
        Arguments.createMap().apply { putArray("transcript", transcriptArray()) },
      )
    } catch (_: Throwable) {
      // The event is best effort; the launch below still runs.
    }
    launchMainApp()
  }

  private fun transcriptArray(): WritableArray {
    val array = Arguments.createArray()
    exchanges.takeLast(MAX_TRANSCRIPT_EXCHANGES).forEach { exchange ->
      array.pushMap(
        Arguments.createMap().apply {
          putString("prompt", exchange.prompt)
          putString("reply", exchange.reply)
        },
      )
    }
    return array
  }

  private fun launchMainApp() {
    val intent = Intent(Intent.ACTION_MAIN).apply {
      setClassName(packageName, "$packageName.MainActivity")
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }
    try {
      val pending = PendingIntent.getActivity(
        this,
        REQUEST_OPEN_APP,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        val options = ActivityOptions.makeBasic().setPendingIntentBackgroundActivityStartMode(
          ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOW_IF_VISIBLE,
        )
        pending.send(this, 0, null, null, null, null, options.toBundle())
      } else {
        pending.send()
      }
    } catch (_: Throwable) {
      try {
        startActivity(intent)
      } catch (_: Throwable) {
        cardView?.setStatus("Could not open the app. Tap the BD icon in your app list.", true)
      }
    }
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

  /**
   * One-tap screen chips: read the screen and ask the active model to
   * summarize, draft a reply, translate to English or explain.
   */
  override fun onScreenQuickAction(action: String) {
    val service = FloatingAssistantAccessibilityService.instance
    if (service == null) {
      cardView?.setStatus(
        "Screen reader is off. Turn on the optional screen reader in the app.",
        true,
      )
      return
    }
    val compressed = runCatching { service.readScreen() }.getOrNull()
    if (compressed == null || compressed.blocked) {
      cardView?.setStatus(compressed?.text ?: "Could not read the screen.", true)
      return
    }
    val text = FloatingScreenCompressor.formatScreenContext(compressed.text)
    if (text.isBlank()) {
      cardView?.setStatus("No readable text on this screen.", true)
      return
    }
    val prompt = when (action.trim().lowercase()) {
      "reply" -> "Draft a short reply to this screen. Give only the reply text."
      "translate" -> "Translate the text on this screen to English. Keep the meaning."
      "explain" -> "Explain what is on this screen in simple words."
      else -> "Summarize what is on this screen in a few short points."
    }
    screenContext = text
    startAsk(prompt, speakWhenDone = !cardShown)
  }

  override fun onScreenActionConfirmed() {
    // One tap releases a sensitive agent step, then the loop continues.
    if (agentPendingSensitive) {
      agentPendingSensitive = false
      cardView?.clearConfirmation()
      cardView?.setStatus("Confirmed. Continuing…", false)
      mainHandler.removeCallbacks(agentStepRunnable)
      mainHandler.postDelayed(agentStepRunnable, 120L)
      return
    }
    val kind = pendingActionKind
    val argsJson = pendingActionArgs
    pendingActionKind = ""
    pendingActionArgs = ""
    cardView?.clearConfirmation()
    if (kind.isEmpty()) {
      return
    }
    if (kind == REQUEST_ACCESSIBILITY_SETTINGS) {
      openAccessibilityFromOverlay()
      return
    }
    val service = FloatingAssistantAccessibilityService.instance
    if (service == null) {
      requestScreenAccess()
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
    if (agentRunning) {
      stopPhoneAgent()
    }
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
    pillSuppressedUntil = 0L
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

  /**
   * One tap while Rem speaks: stop the voice, clear the speech pill and
   * return to Idle. The card does not open. The short silence window keeps
   * `markPlaybackStopped` from showing a new preview right away.
   */
  private fun stopSpeechFromTap() {
    pillSuppressedUntil = SystemClock.elapsedRealtime() + PILL_SUPPRESS_MS
    stopSpeaking()
    mainHandler.removeCallbacks(petPillHideRunnable)
    refreshPetPill()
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
    // Windowless: the card never opens. The bubble stays minimized and the
    // answer is spoken aloud when it arrives.
    hideCardWindow()
    screenContext = capturedContext
    if (spoken.isEmpty()) {
      if (capturedContext.isNotEmpty()) {
        cardView?.setStatus(
          "Read the screen. Hold the bubble and speak to ask about it.",
          true,
        )
      }
      showPetPillHint("I did not catch that. Hold the bubble and speak.")
      return
    }
    cardView?.setInputText("")
    startAsk(spoken, speakWhenDone = true)
  }

  /** Short pill message with the usual auto-hide. */
  private fun showPetPillHint(message: String) {
    if (!showPetPill(message)) {
      return
    }
    mainHandler.removeCallbacks(petPillHideRunnable)
    mainHandler.postDelayed(petPillHideRunnable, PET_PILL_HIDE_MS)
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

  /**
   * Streaming text arrives every few characters. Keep the newest text and
   * paint it at most once per [STREAM_COALESCE_MS], so neither the overlay
   * nor the transcript re-render runs on every token.
   */
  fun showStreamChunk(requestId: String, fullText: String) {
    if (requestId != activeRequestId || pendingPrompt == null) {
      return
    }
    pendingStreamText = fullText
    if (streamFlushScheduled) {
      return
    }
    streamFlushScheduled = true
    mainHandler.postDelayed(streamFlushRunnable, STREAM_COALESCE_MS)
  }

  private var streamFlushScheduled = false

  private val streamFlushRunnable = Runnable {
    streamFlushScheduled = false
    val text = pendingStreamText
    if (text.isEmpty() || pendingPrompt == null) {
      return@Runnable
    }
    liveReply = stripMoodTags(text)
    lastReplyText = ""
    cardView?.setReplyText(buildTranscriptText())
  }

  /** Paint the newest streamed text now, before the final reply. */
  private fun flushStreamText() {
    mainHandler.removeCallbacks(streamFlushRunnable)
    streamFlushScheduled = false
    if (pendingStreamText.isNotEmpty()) {
      liveReply = stripMoodTags(pendingStreamText)
      pendingStreamText = ""
    }
  }

  fun showReply(requestId: String, reply: String) {
    if (requestId != activeRequestId) {
      return
    }
    mainHandler.removeCallbacks(stopSafetyRunnable)
    mainHandler.removeCallbacks(streamFlushRunnable)
    pendingStreamText = ""
    // Older saved replies can still carry a [tag]; it is never shown.
    val clean = stripMoodTags(reply)
    val prompt = pendingPrompt
    if (prompt != null) {
      exchanges.add(Exchange(prompt, clean))
      pendingPrompt = null
      persistTranscript()
    }
    liveReply = ""
    lastReplyText = clean
    isGenerating = false
    cardView?.setGenerating(false)
    cardView?.setStatus("", false)
    cardView?.setReplyText(buildTranscriptText())
    cardView?.updatePlayback(0.0, 0.0, false)
    setBubbleStateInternal("idle")
    markAssistantActivity()
    runCatching { AssistantPackManager.recordBond(this, "answer") }
    playAssistantReaction("notification", 1500L)
    // A minimized ask (hold-to-talk, or the user collapsed the card while
    // thinking) speaks the answer and never re-opens the card.
    val speakAloud = speakReplyWhenDone || !cardShown
    speakReplyWhenDone = false
    if (speakAloud && clean.isNotEmpty()) {
      speakReplyAloud(clean)
    }
  }

  /** Ask the host to speak the reply with Android system TTS. */
  private fun speakReplyAloud(text: String) {
    emitEvent(
      FloatingAssistantEvents.SPEAK,
      Arguments.createMap().apply {
        putString("requestId", "reply-${UUID.randomUUID()}")
        putString("text", text)
      },
    )
  }

  fun showAskError(requestId: String, message: String) {
    if (requestId != activeRequestId) {
      return
    }
    mainHandler.removeCallbacks(stopSafetyRunnable)
    mainHandler.removeCallbacks(streamFlushRunnable)
    pendingStreamText = ""
    val text = message.trim().ifEmpty { "Something went wrong." }
    val prompt = pendingPrompt
    if (prompt != null) {
      exchanges.add(Exchange(prompt, text))
      pendingPrompt = null
    }
    liveReply = ""
    lastReplyText = ""
    isGenerating = false
    speakReplyWhenDone = false
    cardView?.setGenerating(false)
    cardView?.setStatus("", false)
    cardView?.setReplyText(buildTranscriptText())
    cardView?.updatePlayback(0.0, 0.0, false)
    setBubbleStateInternal("idle")
    playAssistantReaction("error", 1800L)
    // A closed card never shows error text over another app.
    if (!cardShown) {
      showPetPillHint(text)
    }
  }

  fun showPlayback(elapsedSec: Double, durationSec: Double, playing: Boolean) {
    cardView?.updatePlayback(elapsedSec, durationSec, playing)
  }

  fun markPlaybackStopped() {
    cardView?.updatePlayback(0.0, 0.0, false)
    markAssistantActivity()
    refreshAssistantVisualState()
    // Speech is over: clear the activity pill.
    refreshPetPill()
  }

  // ---------------------------------------------------------------------------
  // Assistant pack 12-state model (mirror of src/assistants/stateMachine.ts)
  // ---------------------------------------------------------------------------

  /** Cache the active pack folder and display name. Safe to call any time. */
  private fun initAssistantPack() {
    runCatching { AssistantPackManager.ensureBundledRem(this) }
    runCatching { AssistantPackManager.migrateLegacyPets(this) }
    if (runCatching { AssistantPackManager.activePackId(this) }.getOrDefault("").isEmpty()) {
      runCatching { AssistantPackManager.activatePack(this, AssistantPackFormat.DEFAULT_PACK_ID) }
    }
    refreshAssistantPack()
    FloatingDebugLog.log(
      "[PACK]",
      "active pack=${runCatching { AssistantPackManager.activePackId(this) }.getOrDefault("")}",
    )
  }

  private fun refreshAssistantPack() {
    assistantPackDir = runCatching {
      val id = AssistantPackManager.activePackId(this)
        .ifEmpty { AssistantPackFormat.DEFAULT_PACK_ID }
      val dir = AssistantPackManager.packFolder(this, id)
      if (File(dir, "pack.json").isFile) dir else null
    }.getOrNull()
      ?: runCatching {
        AssistantPackManager.packFolder(this, AssistantPackFormat.DEFAULT_PACK_ID)
      }.getOrNull()
    assistantName = runCatching { AssistantPackManager.activeName(this) }
      .getOrDefault("")
      .ifEmpty { DEFAULT_ASSISTANT_NAME }
    bubbleView?.let { view ->
      view.assistantPackDir = assistantPackDir
      view.refreshAvatar()
    }
    cardView?.setAssistantName(assistantName)
  }

  private fun markAssistantActivity() {
    assistantLastActiveAt = SystemClock.elapsedRealtime()
  }

  private fun scheduleAssistantTick() {
    mainHandler.removeCallbacks(assistantTickRunnable)
    if (!bubbleHidden && bubbleView != null && !shuttingDown) {
      mainHandler.postDelayed(assistantTickRunnable, 1000L)
    }
  }

  /** Base state from the overlay, the card and the idle timer. */
  private fun computeAssistantBaseState(): String {
    if (fullscreenTucked || bubbleHidden) {
      return "sleep"
    }
    val bubbleState = bubbleView?.statusState
    if (
      isGenerating ||
      bubbleState == "thinking" ||
      bubbleState == "searching" ||
      bubbleState == "reading"
    ) {
      return "thinking"
    }
    if (bubbleState == "speaking" || tts?.isSpeaking() == true) {
      return "working"
    }
    if (cardShown || typingInCard) {
      return "attention"
    }
    val now = SystemClock.elapsedRealtime()
    if (assistantLastActiveAt > 0L && now - assistantLastActiveAt > ASSISTANT_IDLE_SLEEP_MS) {
      return "sleep"
    }
    return "idle"
  }

  /** Push the state the sprite should show: a short reaction over the base. */
  private fun refreshAssistantVisualState() {
    val base = computeAssistantBaseState()
    val now = SystemClock.elapsedRealtime()
    if (assistantTransient.isNotEmpty() && now >= assistantTransientUntil) {
      assistantTransient = ""
    }
    val active = assistantTransient
    val state = if (
      active.isNotEmpty() &&
      now < assistantTransientUntil &&
      base != "thinking" &&
      base != "working"
    ) {
      active
    } else {
      base
    }
    bubbleView?.assistantState = state
  }

  private fun playAssistantReaction(state: String, durationMs: Long) {
    if (state !in AssistantPackFormat.STATES) {
      return
    }
    assistantTransient = state
    assistantTransientUntil = SystemClock.elapsedRealtime() + durationMs
    refreshAssistantVisualState()
    scheduleAssistantTick()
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
    markAssistantActivity()
    refreshAssistantVisualState()
    updateFullscreenTuckState()
    refreshPetPill()
    if (changed || state == "idle") {
      updateNotification()
    }
  }

  /** Remove a leftover `[happy]` style tag from stored or streamed text. */
  private fun stripMoodTags(text: String): String {
    return text.replace(TAG_PATTERN, " ").replace(Regex("\\s{2,}"), " ").trim()
  }

  /** Keep the tuck state in step when the card or menu opens or closes. */
  private fun updateFullscreenTuckState() {
    if (cardShown || quickMenuShown || bubbleHidden) {
      if (fullscreenTucked) {
        fullscreenTucked = false
        val view = bubbleView
        val params = bubbleParams
        if (view != null && params != null) {
          view.bubbleSizeDp = bubbleSizeDp
          view.edgeHandleHeightDp = edgeHeightDp
          view.alpha = windowAlpha()
          params.width = view.windowWidthPx
          params.height = view.windowHeightPx
          updateViewLayoutSafely(view, params)
        }
      }
      return
    }
    scheduleFullscreenCheck()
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
    if (isError) {
      markAssistantActivity()
      playAssistantReaction("error", 1800L)
    }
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
      requestScreenAccess()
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

  /**
   * Reload the bubble image or the active assistant pack after the user
   * changed it in the app.
   */
  fun refreshBubbleAvatar() {
    mainHandler.post {
      refreshAssistantPack()
      bubbleView?.refreshAvatar()
      markAssistantActivity()
      refreshAssistantVisualState()
    }
  }

  /** Short assistant reaction from the host, for example `special`. */
  fun playAssistantStateFromHost(state: String) {
    mainHandler.post {
      val clean = state.trim()
      val duration = when (clean) {
        "wave" -> 1200L
        "dance" -> 1600L
        "special" -> 1200L
        "notification" -> 1500L
        "tapLeft", "tapRight" -> 400L
        "working" -> 2500L
        "error" -> 1800L
        else -> 0L
      }
      if (duration > 0L) {
        markAssistantActivity()
        playAssistantReaction(clean, duration)
      }
    }
  }

  /** Run one local daily intent (timer, alarm, reminder, link, draft). */
  fun performDailyActionFromHost(kind: String, argsJson: String) {
    mainHandler.post {
      markAssistantActivity()
      playAssistantReaction("working", 1200L)
      val result = FloatingDailyIntentLauncher.launch(this, kind, argsJson)
      cardView?.setStatus(result, false)
      // Done: a short dance, or the notification pose for a reminder.
      mainHandler.postDelayed({
        if (!shuttingDown) {
          markAssistantActivity()
          val reaction = if (kind.trim().lowercase() == "reminder") "notification" else "dance"
          playAssistantReaction(reaction, 1600L)
        }
      }, 1200L)
    }
  }

  // ---------------------------------------------------------------------------
  // Multi-step phone agent (plan comes from src/floating/phoneAgent.ts)
  // ---------------------------------------------------------------------------

  private var agentSteps = JSONArray()
  private var agentStepIndex = 0
  private var agentRunning = false
  private var agentPendingSensitive = false
  private val agentStepRunnable = Runnable { runPhoneAgentStep() }

  /**
   * Run a bounded plan: Look -> Act -> Wait (~600 ms) -> Verify, at most six
   * steps. Every step reads the live node tree first, so targets never go
   * stale. Stop cancels at once.
   */
  fun performPhonePlanFromHost(stepsJson: String) {
    mainHandler.post {
      if (!screenActionsEnabled()) {
        cardView?.setStatus("Turn on safe phone actions in the app first.", true)
        return@post
      }
      val service = FloatingAssistantAccessibilityService.instance
      if (service == null) {
        requestScreenAccess()
        return@post
      }
      val steps = runCatching {
        JSONArray(stepsJson.ifBlank { "[]" })
      }.getOrElse { JSONArray() }
      if (steps.length() == 0) {
        return@post
      }
      stopPhoneAgent()
      agentSteps = steps
      agentStepIndex = 0
      agentRunning = true
      if (!cardShown) {
        showCard()
      }
      cardView?.setStatus("Working on your phone… Tap Stop to cancel.", false)
      runPhoneAgentStep()
    }
  }

  private fun stopPhoneAgent() {
    agentRunning = false
    agentPendingSensitive = false
    agentSteps = JSONArray()
    agentStepIndex = 0
    mainHandler.removeCallbacks(agentStepRunnable)
  }

  private fun runPhoneAgentStep() {
    if (!agentRunning) {
      return
    }
    val service = FloatingAssistantAccessibilityService.instance
    if (service == null) {
      stopPhoneAgent()
      requestScreenAccess()
      return
    }
    if (agentStepIndex >= agentSteps.length()) {
      finishPhoneAgent("Done.")
      return
    }
    val step = agentSteps.optJSONObject(agentStepIndex)
    if (step == null) {
      agentStepIndex += 1
      runPhoneAgentStep()
      return
    }
    val kind = step.optString("kind", "").trim().lowercase()
    val args = step.optJSONObject("args") ?: JSONObject()
    val label = step.optString("label", "")
    if (label.isNotEmpty()) {
      showStepPill(label)
    }

    // Look: a fresh snapshot of the live window before every step.
    val snapshot = runCatching { service.agentSnapshot() }.getOrNull()
    if (snapshot != null && label.isNotEmpty()) {
      cardView?.setStatus("$label ${snapshot.packageName ?: ""}".trim(), false)
    }

    val sensitive = FloatingActionExecutor.requiresConfirmation(
      if (kind == "tap_video" || kind == "read_screen") FloatingActionExecutor.KIND_TAP else kind,
      args,
      snapshot?.packageName,
      args.optString("text", "").ifEmpty { null },
    )
    if (sensitive && !agentPendingSensitive) {
      agentPendingSensitive = true
      cardView?.requestConfirmation(
        FloatingActionExecutor.confirmationMessage(kind, args, args.optString("text", "").ifEmpty { null }),
      )
      cardView?.setStatus("One tap to continue.", false)
      return
    }

    // Act, then wait and verify on the next loop pass.
    val result = runCatching {
      when (kind) {
        "read_screen" -> if (snapshot == null) {
          "Could not read the screen."
        } else {
          "Read ${snapshot.labels.size} items."
        }
        "tap_text" -> if (service.clickByText(args.optString("text", ""))) {
          "Done: tapped ${args.optString("text")}."
        } else {
          "No \"${args.optString("text")}\" on screen."
        }
        "type_text" -> if (service.typeTextIntoField(args.optString("text", ""))) {
          "Done: text typed."
        } else {
          "No text field is ready."
        }
        "tap_video" -> if (service.tapFirstVideo(snapshot)) {
          "Done: started the first video."
        } else {
          "No video is on screen."
        }
        else -> FloatingActionExecutor.execute(service, kind, args)
      }
    }.getOrElse { "Could not run the step." }

    cardView?.setStatus(result, false)
    if (label.isNotEmpty()) {
      showStepPill(result)
    }
    agentStepIndex += 1
    val failed = result.startsWith("Could not") ||
      result.startsWith("No ") ||
      result.startsWith("Unsupported")
    if (failed || agentStepIndex >= agentSteps.length()) {
      finishPhoneAgent(result)
      return
    }
    mainHandler.removeCallbacks(agentStepRunnable)
    mainHandler.postDelayed(agentStepRunnable, AGENT_STEP_WAIT_MS)
  }

  private fun finishPhoneAgent(message: String) {
    val clean = message.trim().ifEmpty { "Done." }
    stopPhoneAgent()
    setCharacterStateInternal(FloatingAssistantAvatar.STATE_IDLE)
    cardView?.clearConfirmation()
    cardView?.setStatus(clean, false)
    showStepPill(clean)
  }

  /** Clear one-tap prompt: App info -> Allow restricted settings -> Accessibility. */
  private fun requestScreenAccess() {
    if (!cardShown) {
      showCard()
    }
    pendingActionKind = REQUEST_ACCESSIBILITY_SETTINGS
    pendingActionArgs = "{}"
    cardView?.setStatus(
      "Screen access is off. Open App info → ⋮ → Allow restricted settings → Accessibility → BD Floating Assistant.",
      true,
    )
    cardView?.requestConfirmation("Open Accessibility settings now?")
  }

  private fun openAccessibilityFromOverlay() {
    try {
      startActivity(
        Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        },
      )
      cardView?.setStatus("Turn on BD Floating Assistant, then come back.", false)
    } catch (_: Throwable) {
      cardView?.setStatus("Could not open Accessibility settings.", true)
    }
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
        requestScreenAccess()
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
    if (kind == FloatingActionExecutor.KIND_TAP_TEXT) {
      return args.optString("text", "").trim().ifEmpty { null }
    }
    if (kind == FloatingActionExecutor.KIND_OPEN_APP_NAME) {
      return args.optString("name", "").trim().ifEmpty { null }
    }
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
    // A compact step pill shows beside Rem while she acts on another app.
    showStepPill(FloatingActionExecutor.stepLabel(service, kind, args))
    val result = runCatching {
      FloatingActionExecutor.execute(service, kind, args)
    }.getOrElse { "Could not run the action." }
    val failed = result.startsWith("Could not") ||
      result.startsWith("Refused") ||
      result.startsWith("Unsupported") ||
      result.startsWith("Element") ||
      result.startsWith("Tap needs") ||
      result.startsWith("Type text needs") ||
      result.startsWith("No app")
    cardView?.setStatus(result, failed)
    if (failed) {
      // No card open? The pill says what went wrong, then fades.
      showStepPill(result)
    }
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
    shuttingDown = true
    mainHandler.removeCallbacks(assistantTickRunnable)
    assistantTransient = ""
    snapAnimator?.cancel()
    snapAnimator = null
    hideQuickMenu()
    hideModelMenu()
    hidePetPill(fade = false)
    hideCaption()
    hideCardWindow()
    val bubble = bubbleView
    if (bubble != null) {
      bubble.animate().cancel()
      bubble.listener = null
      bubble.stopAvatarAnimation()
      bubble.releaseAvatar()
      forgetGeometry(bubble)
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
