package com.bdfloating.floating

import android.Manifest
import android.app.NotificationManager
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

/**
 * React Native bridge to the overlay service.
 * Name must stay "FloatingAssistantModule" (see src/floating/bridge.ts).
 */
class FloatingAssistantModule(
  private val reactContext: ReactApplicationContext,
) : ReactContextBaseJavaModule(reactContext) {

  private val mainHandler = Handler(Looper.getMainLooper())

  override fun getName(): String = NAME

  override fun initialize() {
    super.initialize()
    FloatingAssistantService.eventSink = { name, params -> emitEvent(name, params) }
  }

  override fun invalidate() {
    FloatingAssistantService.eventSink = null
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
  fun startOverlay(theme: String?, promise: Promise) {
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
      val result = Arguments.createMap().apply {
        putBoolean("overlayPermission", Settings.canDrawOverlays(reactContext))
        putBoolean("notificationPermission", notificationGranted)
        putBoolean("notificationsRuntimeRequired", runtimeRequired)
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
    mainHandler.post {
      val activity = reactContext.currentActivity
      if (activity !is PermissionAwareActivity) {
        promise.resolve(false)
        return@post
      }
      val listener = PermissionListener { requestCode, _, grantResults ->
        if (requestCode == REQUEST_NOTIFICATIONS) {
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
        arrayOf(Manifest.permission.POST_NOTIFICATIONS),
        REQUEST_NOTIFICATIONS,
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

  companion object {
    const val NAME = "FloatingAssistantModule"
    private const val REQUEST_NOTIFICATIONS = 4202
  }
}
