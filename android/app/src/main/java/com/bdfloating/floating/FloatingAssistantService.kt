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
import com.facebook.react.bridge.WritableMap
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
    /** Streaming text is painted at most this often (60–80 ms batch). */
    private const val STREAM_COALESCE_MS = 76L
    /** IME changes smaller than this many px are ignored (no window moves). */
    private const val IME_JITTER_PX = 8

    /** The Pet pill hides this long after the answer or speech ends. */
    private const val PET_PILL_HIDE_MS = 5000L
    /** A one-tap stop clears the speech pill for this long. */
    private const val PILL_SUPPRESS_MS = 3000L
    /** Action step text ("Opening Chrome…") stays visible this long. */
    private const val STEP_PILL_MS = 2500L
    /** Optional "Wander around": one small walk every few seconds. */
    private const val WANDER_INTERVAL_MS = 6000L
    private const val WANDER_MS = 900L
    /** A mood from a reply tag falls back to idle after this long. */
    private const val MOOD_HOLD_MS = 4200L
    /** Local app-launch phrases, checked before the model is called. */
    private val APP_LAUNCH_PATTERN =
      Regex("^(?:please\\s+)?(?:open|launch|start)\\s+(.+)$", RegexOption.IGNORE_CASE)

    const val PREFS_NAME = "bd_floating_assistant_prefs"
    const val KEY_SCREEN_ACTIONS = "screen_actions_enabled"
    const val KEY_WEB_SEARCH = "web_search_enabled"
    const val KEY_WEB_SEARCH_MODE = "web_search_mode"
    const val KEY_BUBBLE_SIZE = "bubble_size_dp"
    const val KEY_BUBBLE_OPACITY = "bubble_opacity"
    /** "rem" or "riya": which character the overlay draws. */
    const val KEY_CHARACTER = "character_id"
    /** Optional "Wander around" toggle. Off by default. */
    const val KEY_WANDER = "wander_around"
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
  private var captionView: OverlayCaptionView? = null
  private var captionParams: WindowManager.LayoutParams? = null
  private var bubbleHidden = false

  private var cardShown = false
  private var foregroundStarted = false
  private var bubbleSizeDp = OverlayBubbleView.DEFAULT_SIZE_DP
  private var bubbleOpacity = 1f
  private var characterId = OverlayBubbleView.CHARACTER_REM
  private var characterName = "Rem"
  private var wanderEnabled = false
  private var bubbleDragging = false
  private var wanderAnimator: ValueAnimator? = null
  private var moodResetRunnable: Runnable? = null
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
    windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
    readBubbleAppearance()
    readCharacterAppearance()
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
    wanderAnimator?.cancel()
    wanderAnimator = null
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
      characterId = this@FloatingAssistantService.characterId
      characterName = this@FloatingAssistantService.characterName
      mood = CharacterMood.IDLE
    }
    bubble.bubbleSizeDp = bubbleSizeDp
    bubble.alpha = bubbleOpacity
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
      scheduleWander()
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
    cardView?.setCharacterName(characterName)
    bubbleView?.palette = palette
    cardView?.applyPalette(palette)
    quickMenuView?.applyPalette(palette)
  }

  private fun readBubbleAppearance() {
    val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    bubbleSizeDp = prefs
      .getInt(KEY_BUBBLE_SIZE, OverlayBubbleView.DEFAULT_SIZE_DP)
      .coerceIn(OverlayBubbleView.MIN_SIZE_DP, OverlayBubbleView.MAX_SIZE_DP)
    bubbleOpacity = prefs.getFloat(KEY_BUBBLE_OPACITY, 1f).coerceIn(0.4f, 1f)
  }

  /** Which character is drawn, and whether she wanders around. */
  private fun readCharacterAppearance() {
    val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    characterId = if (
      prefs.getString(KEY_CHARACTER, OverlayBubbleView.CHARACTER_REM)
        ?.equals(OverlayBubbleView.CHARACTER_RIYA, ignoreCase = true) == true
    ) {
      OverlayBubbleView.CHARACTER_RIYA
    } else {
      OverlayBubbleView.CHARACTER_REM
    }
    characterName = if (characterId == OverlayBubbleView.CHARACTER_RIYA) "Riya" else "Rem"
    wanderEnabled = prefs.getBoolean(KEY_WANDER, false)
  }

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
      val view = bubbleView ?: return@post
      val params = bubbleParams ?: return@post
      view.bubbleSizeDp = bubbleSizeDp
      view.alpha = bubbleOpacity
      val bounds = screenBounds()
      val size = view.bubbleSizePx
      params.width = size
      params.height = size
      // Stay where she was dropped: only keep her inside the screen.
      params.x = FloatingAssistantGeometry.clamp(
        params.x,
        0,
        (bounds.width - size).coerceAtLeast(0),
      )
      params.y = FloatingAssistantGeometry.clampY(
        params.y,
        bounds.topInset,
        bounds.bottomInset,
        bounds.height,
        size,
      )
      updateViewLayoutSafely(view, params)
      if (petPillView != null) {
        positionPetPill()
      }
    }
  }

  /**
   * Switch the drawn character from the app ("rem" or "riya"). It is saved
   * now, so a restart of the overlay keeps the same character.
   */
  fun applyCharacterFromHost(id: String?, name: String?) {
    mainHandler.post {
      val next = if (id?.equals(OverlayBubbleView.CHARACTER_RIYA, ignoreCase = true) == true) {
        OverlayBubbleView.CHARACTER_RIYA
      } else {
        OverlayBubbleView.CHARACTER_REM
      }
      val trimmed = name?.trim().orEmpty()
      val label = if (trimmed.isNotEmpty()) {
        trimmed
      } else {
        if (next == OverlayBubbleView.CHARACTER_RIYA) "Riya" else "Rem"
      }
      characterId = next
      characterName = label
      getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .edit()
        .putString(KEY_CHARACTER, next)
        .apply()
      bubbleView?.characterId = next
      bubbleView?.characterName = label
      cardView?.setCharacterName(label)
      bubbleView?.invalidate()
      updateNotification()
    }
  }

  /** Quick menu "Mode": one tap switches Rem <-> Riya. */
  private fun cycleCharacter() {
    val next = if (characterId == OverlayBubbleView.CHARACTER_RIYA) {
      OverlayBubbleView.CHARACTER_REM
    } else {
      OverlayBubbleView.CHARACTER_RIYA
    }
    applyCharacterFromHost(
      next,
      if (next == OverlayBubbleView.CHARACTER_RIYA) "Riya" else "Rem",
    )
    showStepPill(if (next == OverlayBubbleView.CHARACTER_RIYA) "Riya is here." else "Rem is here.")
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

  /**
   * One tap stops speech when Rem is talking. The card stays closed. A tap
   * while she is quiet toggles the card, as before.
   *
   * Rule mirrored in `src/floating/bubbleTap.ts`.
   */
  override fun onBubbleTap() {
    if (quickMenuShown) {
      hideQuickMenu()
      return
    }
    if (bubbleView?.statusState == "speaking" || tts?.isSpeaking() == true) {
      stopSpeechFromTap()
      return
    }
    // A tap while she is quiet is a poke: a playful hop, then the card.
    pokeCharacter()
    toggleCard()
  }

  /** A small playful reaction when she is poked while quiet. */
  private fun pokeCharacter() {
    val view = bubbleView ?: return
    val sleepy = view.mood == CharacterMood.SLEEPY
    if (view.poke()) {
      setMoodInternal(if (sleepy) CharacterMood.IDLE else CharacterMood.TEASING)
      scheduleMoodReset()
    }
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

  /**
   * Stop is instant: the card leaves Thinking… in a few milliseconds, before
   * the JS layer even answers. A partial answer that arrives later with the
   * same request id replaces this "Stopped." line.
   */
  private fun requestStopFromCard() {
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
    bubbleDragging = true
    wanderAnimator?.cancel()
    wanderAnimator = null
    snapAnimator?.cancel()
    snapAnimator = null
    val params = bubbleParams ?: return
    dragOffsetX = rawX - params.x
    dragOffsetY = rawY - params.y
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
    if (petPillView != null) {
      positionPetPill()
    }
  }

  /**
   * She stays exactly where she was dropped: no edge snap. Only the screen
   * limits apply, so a free drop in the middle of the screen is kept.
   */
  override fun onBubbleDragEnd(rawX: Float, rawY: Float) {
    bubbleDragging = false
    snapBubble(animate = false)
    if (petPillView != null) {
      mainHandler.post { positionPetPill() }
    }
    scheduleWander()
  }

  private fun snapBubble(animate: Boolean) {
    val view = bubbleView ?: return
    val params = bubbleParams ?: return
    val bounds = screenBounds()
    val size = view.bubbleSizePx
    val targetX = FloatingAssistantGeometry.clamp(
      params.x,
      0,
      (bounds.width - size).coerceAtLeast(0),
    )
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
    return when {
      isGenerating ->
        if (bubbleView?.statusState == "searching") "Searching web…" else "Thinking…"
      bubbleView?.statusState == "speaking" -> "Speaking…"
      else -> FloatingNotifyText.replyPreview(lastReplyText)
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
    val bubbleSize = bubbleView?.bubbleSizePx ?: return
    val bounds = screenBounds()
    val pillWidth = view.width.coerceAtLeast(dp(60))
    val pillHeight = view.height.coerceAtLeast(dp(32))
    val gap = dp(6)
    val centeredX = bubble.x + bubbleSize / 2 - pillWidth / 2
    params.x = FloatingAssistantGeometry.clamp(
      centeredX,
      0,
      (bounds.width - pillWidth).coerceAtLeast(0),
    )
    val above = bubble.y - pillHeight - gap
    val rawY = if (above >= bounds.topInset) above else bubble.y + bubbleSize + gap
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

  override fun onQuickChat() {
    hideQuickMenu()
    performNewChat()
  }

  override fun onQuickMode() {
    hideQuickMenu()
    cycleCharacter()
  }

  override fun onQuickWander() {
    hideQuickMenu()
    setWanderEnabled(!wanderEnabled)
  }

  override fun onQuickDance() {
    hideQuickMenu()
    setMoodInternal(CharacterMood.HAPPY)
    bubbleView?.poke()
    scheduleMoodReset()
    showStepPill("Dance time!")
  }

  override fun onQuickNap() {
    hideQuickMenu()
    setMoodInternal(CharacterMood.SLEEPY)
    showStepPill("Napping. Tap to wake me.")
  }

  override fun onQuickHide() {
    hideQuickMenu()
    hideBubble()
  }

  override fun onQuickSettings() {
    hideQuickMenu()
    emitEvent(FloatingAssistantEvents.OPEN_APP, Arguments.createMap())
  }

  override fun onDismiss() {
    hideQuickMenu()
  }

  // ---------------------------------------------------------------------------
  // Optional "Wander around"
  // ---------------------------------------------------------------------------

  private val wanderRunnable = Runnable { wanderStep() }

  private fun setWanderEnabled(enabled: Boolean) {
    wanderEnabled = enabled
    getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .edit()
      .putBoolean(KEY_WANDER, enabled)
      .apply()
    showStepPill(if (enabled) "Wander on." else "Wander off.")
    scheduleWander()
  }

  private fun scheduleWander() {
    mainHandler.removeCallbacks(wanderRunnable)
    if (
      wanderEnabled &&
      !bubbleHidden &&
      bubbleView != null &&
      !shuttingDown
    ) {
      mainHandler.postDelayed(wanderRunnable, WANDER_INTERVAL_MS)
    }
  }

  /** One short walk to a new free spot. Never while she is busy or touched. */
  private fun wanderStep() {
    if (!wanderEnabled || bubbleHidden || shuttingDown) {
      return
    }
    val view = bubbleView
    val params = bubbleParams
    if (view == null || params == null) {
      return
    }
    val busy = bubbleDragging ||
      cardShown ||
      quickMenuShown ||
      isGenerating ||
      view.statusState == "speaking" ||
      view.mood == CharacterMood.THINKING
    if (busy) {
      scheduleWander()
      return
    }
    val bounds = screenBounds()
    val size = view.bubbleSizePx
    val maxX = (bounds.width - size).coerceAtLeast(0)
    val minY = bounds.topInset
    val maxY = (bounds.height - bounds.bottomInset - size).coerceAtLeast(minY)
    val targetX = (Math.random() * maxX).toInt()
    val targetY = if (maxY > minY) {
      minY + (Math.random() * (maxY - minY)).toInt()
    } else {
      minY
    }
    val startX = params.x
    val startY = params.y
    wanderAnimator?.cancel()
    val animator = ValueAnimator.ofFloat(0f, 1f).apply {
      duration = WANDER_MS
      addUpdateListener { animation ->
        val current = bubbleParams ?: return@addUpdateListener
        val fraction = animation.animatedValue as Float
        current.x = FloatingAssistantGeometry.lerp(startX, targetX, fraction)
        current.y = FloatingAssistantGeometry.lerp(startY, targetY, fraction)
        updateViewLayoutSafely(view, current)
        if (petPillView != null) {
          positionPetPill()
        }
      }
    }
    wanderAnimator = animator
    animator.start()
    scheduleWander()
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
    hidePetPill(fade = false)
    hideCaption()
    val bubble = bubbleView
    if (bubble != null) {
      bubble.animate().cancel()
      bubble.listener = null
      // Stop the GIF before the window goes away, to save RAM.
      bubble.stopAvatarAnimation()
      runCatching { windowManager.removeView(bubble) }
    }
    bubbleView = null
    bubbleParams = null
    bubbleHidden = true
    mainHandler.removeCallbacks(wanderRunnable)
    wanderAnimator?.cancel()
    wanderAnimator = null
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
    if (!ensureOverlayViews()) {
      emitEvent(
        FloatingAssistantEvents.OPEN_APP,
        Arguments.createMap(),
      )
      return
    }
    updatePalette()
    snapBubble(animate = false)
    scheduleWander()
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
      // Anchored at the top centre and never moved for the keyboard. Only
      // the reply viewport shrinks, so the card cannot drop behind Gboard.
      gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
      x = 0
      y = bounds.topInset + dp(12)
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
    view.setCharacterName(characterName)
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
    // The card never moves for the keyboard: only the reply viewport shrinks.
    // Reading insets here (and nowhere else) removes the old
    // updateViewLayout feedback loop that made the window flash.
    ViewCompat.setOnApplyWindowInsetsListener(view) { _, insets ->
      val imeBottom = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
      syncReplyViewport(imeBottom)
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
    hidePetPill(fade = false)
    view.requestApplyInsets()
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
    startAsk(prompt)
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
   * and similar. Runs only when the user turned on safe phone actions, so a
   * plain chat can never launch an app by accident. Sensitive apps
   * (Settings, banking, messages) still ask for one tap in the card.
   */
  private fun tryLocalAppLaunch(prompt: String): Boolean {
    if (!screenActionsEnabled()) {
      return false
    }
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
    val service = FloatingAssistantAccessibilityService.instance ?: return false
    val packageName = FloatingAppIndex.resolve(name) ?: return false
    val args = JSONObject().apply { put("packageName", packageName) }
    if (FloatingActionExecutor.isSensitivePackage(packageName)) {
      pendingActionKind = FloatingActionExecutor.KIND_OPEN_APP
      pendingActionArgs = args.toString()
      if (!cardShown) {
        showCard()
      }
      cardView?.requestConfirmation(
        FloatingActionExecutor.confirmationMessage(
          FloatingActionExecutor.KIND_OPEN_APP,
          args,
          FloatingAppIndex.labelFor(packageName) ?: name,
        ),
      )
      return true
    }
    executeScreenAction(service, FloatingActionExecutor.KIND_OPEN_APP, args)
    return true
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
    liveReply = CharacterMood.stripTags(text)
    lastReplyText = ""
    cardView?.setReplyText(buildTranscriptText())
  }

  /** Paint the newest streamed text now, before the final reply. */
  private fun flushStreamText() {
    mainHandler.removeCallbacks(streamFlushRunnable)
    streamFlushScheduled = false
    if (pendingStreamText.isNotEmpty()) {
      liveReply = CharacterMood.stripTags(pendingStreamText)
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
    // A mood tag ([happy], [teasing], …) changes the pose only.
    val mood = CharacterMood.tagOf(reply)
    val clean = CharacterMood.stripTags(reply)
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
    if (mood != null) {
      setMoodInternal(mood)
      scheduleMoodReset()
    }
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
  }

  fun showPlayback(elapsedSec: Double, durationSec: Double, playing: Boolean) {
    cardView?.updatePlayback(elapsedSec, durationSec, playing)
  }

  fun markPlaybackStopped() {
    cardView?.updatePlayback(0.0, 0.0, false)
    // Speech is over: show the reply preview, then auto-hide the pill.
    refreshPetPill()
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
    setMoodInternal(
      when (clean) {
        "thinking", "searching" -> CharacterMood.THINKING
        "speaking" -> CharacterMood.SPEAKING
        else -> CharacterMood.IDLE
      },
    )
    setCharacterStateInternal(clean)
    refreshPetPill()
    if (changed || state == "idle") {
      updateNotification()
    }
  }

  /** Pose only: idle, thinking, speaking, happy, teasing, surprised, sleepy. */
  private fun setMoodInternal(value: String) {
    bubbleView?.mood = CharacterMood.normalize(value)
  }

  /** A reply mood returns to idle a few seconds later. */
  private fun scheduleMoodReset() {
    moodResetRunnable?.let { mainHandler.removeCallbacks(it) }
    val reset = Runnable {
      val view = bubbleView ?: return@Runnable
      if (view.statusState == "idle") {
        view.mood = CharacterMood.IDLE
      }
    }
    moodResetRunnable = reset
    mainHandler.postDelayed(reset, MOOD_HOLD_MS)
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
    snapAnimator?.cancel()
    snapAnimator = null
    hideQuickMenu()
    hidePetPill(fade = false)
    hideCaption()
    hideCardWindow()
    val bubble = bubbleView
    if (bubble != null) {
      bubble.animate().cancel()
      bubble.listener = null
      bubble.stopAvatarAnimation()
      bubble.releaseAvatar()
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
