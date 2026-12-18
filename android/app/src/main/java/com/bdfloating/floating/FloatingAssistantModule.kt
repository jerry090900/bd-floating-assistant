package com.bdfloating.floating

import android.Manifest
import android.app.NotificationManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.facebook.react.modules.core.PermissionAwareActivity
import com.facebook.react.modules.core.PermissionListener
import java.util.concurrent.Executors

/**
 * React Native bridge to the overlay service, streaming client and secure store.
 * Name must stay "FloatingAssistantModule" (see src/floating/bridge.ts).
 */
class FloatingAssistantModule(
  private val reactContext: ReactApplicationContext,
) : ReactContextBaseJavaModule(reactContext) {

  private val mainHandler = Handler(Looper.getMainLooper())
  private val networkClient = FloatingAssistantNetworkClient { name, params ->
    emitEvent(name, params)
  }
  private val secureStore = FloatingAssistantSecureStore(reactContext)
  private val storageExecutor = Executors.newSingleThreadExecutor()

  override fun getName(): String = NAME

  override fun initialize() {
    super.initialize()
    FloatingAssistantService.eventSink = { name, params -> emitEvent(name, params) }
  }

  override fun invalidate() {
    FloatingAssistantService.eventSink = null
    networkClient.shutdown()
    storageExecutor.shutdownNow()
    super.invalidate()
  }

  private fun emitEvent(name: String, params: WritableMap) {
    try {
      reactContext
        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
        .emit(name, params)
    } catch (_: Throwable) {
      // JS runtime is not ready or was destroyed. Drop the event safely.
    }
  }

  private fun sanitizeTheme(theme: String?): String = if (theme == "light") "light" else "dark"

  @ReactMethod
  fun startOverlay(theme: String?, modelLabel: String?, promise: Promise) {
    try {
      if (!Settings.canDrawOverlays(reactContext)) {
        promise.reject(
          "E_OVERLAY_PERMISSION",
          "Display over other apps permission is not granted.",
        )
        return
      }
      FloatingAssistantService.eventSink = { name, params -> emitEvent(name, params) }
      val intent = Intent(reactContext, FloatingAssistantService::class.java).apply {
        action = FloatingAssistantService.ACTION_START
        putExtra(FloatingAssistantService.EXTRA_THEME, sanitizeTheme(theme))
        putExtra(FloatingAssistantService.EXTRA_MODEL, modelLabel?.trim().orEmpty())
      }
      // Called from the visible Activity (JS button), as Android 15-17 require.
      ContextCompat.startForegroundService(reactContext, intent)
      promise.resolve(true)
    } catch (t: Throwable) {
      promise.reject(
        "E_START_FAILED",
        t.message ?: "Could not start the floating service.",
        t,
      )
    }
  }

  @ReactMethod
  fun stopOverlay(promise: Promise) {
    try {
      reactContext.stopService(Intent(reactContext, FloatingAssistantService::class.java))
      promise.resolve(true)
    } catch (t: Throwable) {
      promise.reject(
        "E_STOP_FAILED",
        t.message ?: "Could not stop the floating service.",
        t,
      )
    }
  }

  @ReactMethod
  fun setTheme(theme: String?, promise: Promise) {
    val mode = sanitizeTheme(theme)
    mainHandler.post {
      val service = FloatingAssistantService.instance
      if (service == null) {
        promise.resolve(false)
      } else {
        service.applyThemeFromHost(mode)
        promise.resolve(true)
      }
    }
  }

  @ReactMethod
  fun getStatus(promise: Promise) {
    try {
      val runtimeRequired = Build.VERSION.SDK_INT >= 33
      val notificationGranted = if (runtimeRequired) {
        ContextCompat.checkSelfPermission(
          reactContext,
          Manifest.permission.POST_NOTIFICATIONS,
        ) == PackageManager.PERMISSION_GRANTED
      } else {
        val manager =
          reactContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        manager?.areNotificationsEnabled() ?: true
      }
      val audioGranted = ContextCompat.checkSelfPermission(
        reactContext,
        Manifest.permission.RECORD_AUDIO,
      ) == PackageManager.PERMISSION_GRANTED
      val result = Arguments.createMap().apply {
        putBoolean("overlayPermission", Settings.canDrawOverlays(reactContext))
        putBoolean("notificationPermission", notificationGranted)
        putBoolean("notificationsRuntimeRequired", runtimeRequired)
        putBoolean("audioPermission", audioGranted)
        putBoolean("overlayRunning", FloatingAssistantService.instance != null)
        putInt("sdkInt", Build.VERSION.SDK_INT)
      }
      promise.resolve(result)
    } catch (t: Throwable) {
      promise.reject("E_STATUS_FAILED", t.message ?: "Could not read status.", t)
    }
  }

  @ReactMethod
  fun openOverlaySettings() {
    val activity = reactContext.currentActivity
    val starter = activity ?: reactContext
    try {
      val intent = Intent(
        Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
        Uri.parse("package:${reactContext.packageName}"),
      )
      if (activity == null) {
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      starter.startActivity(intent)
    } catch (_: Throwable) {
      try {
        val fallback = Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION)
        if (activity == null) {
          fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        starter.startActivity(fallback)
      } catch (_: Throwable) {
        // Device has no overlay settings screen.
      }
    }
  }

  @ReactMethod
  fun requestNotificationPermission(promise: Promise) {
    if (Build.VERSION.SDK_INT < 33) {
      promise.resolve(true)
      return
    }
    if (
      ContextCompat.checkSelfPermission(
        reactContext,
        Manifest.permission.POST_NOTIFICATIONS,
      ) == PackageManager.PERMISSION_GRANTED
    ) {
      promise.resolve(true)
      return
    }
    requestRuntimePermission(
      Manifest.permission.POST_NOTIFICATIONS,
      REQUEST_NOTIFICATIONS,
      promise,
    )
  }

  @ReactMethod
  fun requestAudioPermission(promise: Promise) {
    if (
      ContextCompat.checkSelfPermission(
        reactContext,
        Manifest.permission.RECORD_AUDIO,
      ) == PackageManager.PERMISSION_GRANTED
    ) {
      promise.resolve(true)
      return
    }
    requestRuntimePermission(
      Manifest.permission.RECORD_AUDIO,
      REQUEST_AUDIO,
      promise,
    )
  }

  private fun requestRuntimePermission(
    permission: String,
    requestCode: Int,
    promise: Promise,
  ) {
    mainHandler.post {
      val activity = reactContext.currentActivity
      if (activity !is PermissionAwareActivity) {
        promise.resolve(false)
        return@post
      }
      val listener = PermissionListener { code, _, grantResults ->
        if (code == requestCode) {
          val granted =
            grantResults.isNotEmpty() &&
              grantResults[0] == PackageManager.PERMISSION_GRANTED
          promise.resolve(granted)
          true
        } else {
          false
        }
      }
      activity.requestPermissions(
        arrayOf(permission),
        requestCode,
        listener,
      )
    }
  }

  @ReactMethod
  fun openMainApp() {
    try {
      val launch =
        reactContext.packageManager.getLaunchIntentForPackage(reactContext.packageName) ?: return
      launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
      reactContext.startActivity(launch)
    } catch (_: Throwable) {
      // No launcher intent available.
    }
  }

  @ReactMethod
  fun sendReply(requestId: String?, reply: String?) {
    val id = requestId ?: ""
    val text = reply ?: ""
    mainHandler.post { FloatingAssistantService.instance?.showReply(id, text) }
  }

  @ReactMethod
  fun sendStreamChunk(requestId: String?, text: String?) {
    val id = requestId ?: ""
    val chunkText = text ?: ""
    mainHandler.post {
      FloatingAssistantService.instance?.showStreamChunk(id, chunkText)
    }
  }

  @ReactMethod
  fun sendPlayback(
    requestId: String?,
    elapsedSec: Double,
    durationSec: Double,
    playing: Boolean,
  ) {
    mainHandler.post {
      FloatingAssistantService.instance?.showPlayback(elapsedSec, durationSec, playing)
    }
  }

  @ReactMethod
  fun sendPlaybackStopped(requestId: String?) {
    mainHandler.post { FloatingAssistantService.instance?.markPlaybackStopped() }
  }

  @ReactMethod
  fun sendAskFailed(requestId: String?, message: String?) {
    val id = requestId ?: ""
    val text = message ?: "Something went wrong."
    mainHandler.post { FloatingAssistantService.instance?.showAskError(id, text) }
  }

  @ReactMethod
  fun setBubbleState(state: String?) {
    val clean = state ?: "idle"
    mainHandler.post { FloatingAssistantService.instance?.setBubbleState(clean) }
  }

  @ReactMethod
  fun setModelLabel(label: String?) {
    val text = label?.trim().orEmpty()
    mainHandler.post { FloatingAssistantService.instance?.setModelLabel(text) }
  }

  @ReactMethod
  fun showStatus(message: String?, isError: Boolean) {
    val text = message ?: ""
    mainHandler.post {
      FloatingAssistantService.instance?.showStatusFromHost(text, isError)
    }
  }

  @ReactMethod
  fun clearConversation() {
    mainHandler.post {
      FloatingAssistantService.instance?.clearConversationFromHost()
    }
  }

  @ReactMethod
  fun submitPrompt(prompt: String?) {
    val text = prompt?.trim().orEmpty()
    if (text.isEmpty()) {
      return
    }
    mainHandler.post {
      FloatingAssistantService.instance?.submitExternalPrompt(text)
    }
  }

  @ReactMethod
  fun streamChat(
    requestId: String?,
    url: String?,
    apiKey: String?,
    bodyJson: String?,
    headersJson: String?,
  ) {
    val id = requestId ?: return
    val cleanUrl = url?.trim().orEmpty()
    if (cleanUrl.isEmpty()) {
      emitEvent(
        FloatingAssistantEvents.STREAM_ERROR,
        Arguments.createMap().apply {
          putString("requestId", id)
          putString("code", "invalid_url")
          putInt("status", 0)
          putString("message", "")
        },
      )
      return
    }
    networkClient.stream(
      id,
      cleanUrl,
      apiKey?.trim().orEmpty(),
      bodyJson ?: "{}",
      headersJson ?: "{}",
    )
  }

  @ReactMethod
  fun abortStream(requestId: String?) {
    val id = requestId ?: return
    networkClient.abort(id)
  }

  @ReactMethod
  fun speakText(requestId: String?, text: String?) {
    val id = requestId ?: return
    val clean = text ?: ""
    mainHandler.post {
      FloatingAssistantService.instance?.speakText(id, clean)
    }
  }

  @ReactMethod
  fun stopSpeaking() {
    mainHandler.post { FloatingAssistantService.instance?.stopSpeaking() }
  }

  @ReactMethod
  fun readSecureValue(key: String?, promise: Promise) {
    val cleanKey = key?.trim().orEmpty()
    if (cleanKey.isEmpty()) {
      promise.resolve(null)
      return
    }
    storageExecutor.execute {
      try {
        promise.resolve(secureStore.read(cleanKey))
      } catch (t: Throwable) {
        promise.reject(
          "E_SECURE_READ",
          t.message ?: "Could not read secure value.",
          t,
        )
      }
    }
  }

  @ReactMethod
  fun writeClipboard(text: String?, promise: Promise) {
    val value = text ?: ""
    mainHandler.post {
      try {
        val manager =
          reactContext.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        if (manager == null) {
          promise.resolve(false)
          return@post
        }
        manager.setPrimaryClip(ClipData.newPlainText("BD Assistant", value))
        promise.resolve(true)
      } catch (_: Throwable) {
        promise.resolve(false)
      }
    }
  }

  @ReactMethod
  fun writeSecureValue(key: String?, value: String?, promise: Promise) {
    val cleanKey = key?.trim().orEmpty()
    if (cleanKey.isEmpty()) {
      promise.resolve(false)
      return
    }
    val cleanValue = value ?: ""
    storageExecutor.execute {
      try {
        secureStore.write(cleanKey, cleanValue)
        promise.resolve(true)
      } catch (t: Throwable) {
        promise.reject(
          "E_SECURE_WRITE",
          t.message ?: "Could not save secure value.",
          t,
        )
      }
    }
  }

  @ReactMethod
  fun readClipboard(promise: Promise) {
    mainHandler.post {
      try {
        val manager =
          reactContext.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        val clip = manager?.primaryClip
        if (clip == null || clip.itemCount == 0) {
          promise.resolve(null)
          return@post
        }
        val text = clip.getItemAt(0).coerceToText(reactContext)?.toString()
        promise.resolve(text?.takeIf { it.isNotBlank() })
      } catch (_: Throwable) {
        promise.resolve(null)
      }
    }
  }

  companion object {
    const val NAME = "FloatingAssistantModule"
    private const val REQUEST_NOTIFICATIONS = 4202
    private const val REQUEST_AUDIO = 4203
  }
}
