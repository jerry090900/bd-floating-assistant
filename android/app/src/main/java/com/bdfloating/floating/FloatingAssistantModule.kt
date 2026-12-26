package com.bdfloating.floating

import android.Manifest
import android.app.Activity
import android.app.ActivityManager
import android.app.NotificationManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.facebook.react.modules.core.PermissionAwareActivity
import com.facebook.react.modules.core.PermissionListener
import java.io.File
import java.io.FileOutputStream
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.roundToInt
import java.nio.ByteBuffer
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

  private var pendingImagePick: Promise? = null
  private var pendingAssistantZip: Promise? = null
  private var pendingAssistantPng: Promise? = null
  private var pendingAssistantPngMultiple = false
  private var pendingPersonaSave: Promise? = null
  private var pendingPersonaJson = ""
  private var pendingPersonaOpen: Promise? = null

  private val activityListener = object : BaseActivityEventListener() {
    override fun onActivityResult(
      activity: Activity,
      requestCode: Int,
      resultCode: Int,
      data: Intent?,
    ) {
      when (requestCode) {
        REQUEST_PICK_BUBBLE_IMAGE -> finishImagePick(resultCode, data)
        REQUEST_SAVE_PERSONA -> finishPersonaSave(resultCode, data)
        REQUEST_OPEN_PERSONA -> finishPersonaOpen(resultCode, data)
        REQUEST_PICK_ASSISTANT_ZIP -> finishAssistantZipPick(resultCode, data)
        REQUEST_PICK_ASSISTANT_PNG -> finishAssistantPngPick(resultCode, data)
      }
    }
  }

  override fun getName(): String = NAME

  override fun initialize() {
    super.initialize()
    FloatingAssistantService.eventSink = { name, params -> emitEvent(name, params) }
    FloatingDebugLog.init(reactContext)
    // Native overlay lines reach JS only while the app is open.
    FloatingDebugLog.sink = { line ->
      emitEvent(
        "FloatingAssistantDebugLog",
        Arguments.createMap().apply { putString("line", line) },
      )
    }
    reactContext.addActivityEventListener(activityListener)
  }

  override fun invalidate() {
    reactContext.removeActivityEventListener(activityListener)
    FloatingAssistantService.eventSink = null
    FloatingDebugLog.sink = null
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
        putBoolean(
          "accessibilityEnabled",
          FloatingAssistantAccessibilityService.isConnected(),
        )
        putBoolean(
          "customBubbleImage",
          FloatingAssistantAvatar.hasCustomBubble(reactContext),
        )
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

  /** Short assistant reaction from JS, for example `special`. */
  @ReactMethod
  fun setAssistantState(state: String?) {
    val clean = state?.trim().orEmpty()
    if (clean.isEmpty()) {
      return
    }
    mainHandler.post { FloatingAssistantService.instance?.playAssistantStateFromHost(clean) }
  }

  private fun refreshAssistantBubbleOnMain() {
    mainHandler.post { FloatingAssistantService.instance?.refreshBubbleAvatar() }
  }

  /** Pick a `.zip` assistant pack, copy it to the cache, validate and install. */
  @ReactMethod
  fun importAssistantPackZip(promise: Promise) {
    if (pendingAssistantZip != null) {
      promise.resolve("")
      return
    }
    val activity = reactContext.currentActivity
    if (activity == null) {
      promise.resolve("")
      return
    }
    pendingAssistantZip = promise
    try {
      val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
        addCategory(Intent.CATEGORY_OPENABLE)
        type = "*/*"
        putExtra(
          Intent.EXTRA_MIME_TYPES,
          arrayOf("application/zip", "application/x-zip-compressed", "application/octet-stream"),
        )
      }
      activity.startActivityForResult(intent, REQUEST_PICK_ASSISTANT_ZIP)
    } catch (_: Throwable) {
      pendingAssistantZip = null
      promise.resolve(errorJson("No file picker is available."))
    }
  }

  /** Pick one sheet PNG or several frame PNGs for the Assistant Studio. */
  @ReactMethod
  fun pickAssistantPng(multiple: Boolean, promise: Promise) {
    if (pendingAssistantPng != null) {
      promise.resolve("[]")
      return
    }
    val activity = reactContext.currentActivity
    if (activity == null) {
      promise.resolve("[]")
      return
    }
    pendingAssistantPng = promise
    pendingAssistantPngMultiple = multiple
    try {
      val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
        addCategory(Intent.CATEGORY_OPENABLE)
        type = "image/png"
        if (multiple) {
          putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        }
      }
      activity.startActivityForResult(intent, REQUEST_PICK_ASSISTANT_PNG)
    } catch (_: Throwable) {
      pendingAssistantPng = null
      pendingAssistantPngMultiple = false
      promise.resolve("[]")
    }
  }

  @ReactMethod
  fun listAssistantPacks(promise: Promise) {
    storageExecutor.execute {
      val result = try {
        AssistantPackManager.listPacksJson(reactContext)
      } catch (_: Throwable) {
        "[]"
      }
      promise.resolve(result)
    }
  }

  @ReactMethod
  fun getAssistantActive(promise: Promise) {
    storageExecutor.execute {
      val result = try {
        AssistantPackManager.activeJson(reactContext)
      } catch (_: Throwable) {
        "{}"
      }
      promise.resolve(result)
    }
  }

  @ReactMethod
  fun activateAssistantPack(packId: String?, promise: Promise) {
    val id = packId?.trim().orEmpty()
    storageExecutor.execute {
      val ok = try {
        AssistantPackManager.activatePack(reactContext, id)
      } catch (_: Throwable) {
        false
      }
      if (ok) {
        refreshAssistantBubbleOnMain()
      }
      promise.resolve(ok)
    }
  }

  @ReactMethod
  fun deleteAssistantPack(packId: String?, promise: Promise) {
    val id = packId?.trim().orEmpty()
    storageExecutor.execute {
      val ok = try {
        AssistantPackManager.deletePack(reactContext, id)
      } catch (_: Throwable) {
        false
      }
      if (ok) {
        refreshAssistantBubbleOnMain()
      }
      promise.resolve(ok)
    }
  }

  @ReactMethod
  fun getAssistantStore(packId: String?, promise: Promise) {
    val id = packId?.trim().orEmpty()
    storageExecutor.execute {
      val result = try {
        AssistantPackManager.readStoreJson(reactContext, id)
      } catch (_: Throwable) {
        ""
      }
      promise.resolve(result)
    }
  }

  @ReactMethod
  fun buildAssistantPack(requestJson: String?, promise: Promise) {
    val body = requestJson ?: ""
    storageExecutor.execute {
      val result = try {
        AssistantPackManager.buildFromStudio(reactContext, body)
      } catch (t: Throwable) {
        errorJson(t.message ?: "Could not build the assistant pack.")
      }
      val ok = runCatching { JSONObject(result).optBoolean("ok", false) }.getOrDefault(false)
      if (ok) {
        refreshAssistantBubbleOnMain()
      }
      promise.resolve(result)
    }
  }

  /** Zip `assistants/<id>/` into `<id>-pack.zip` and open the share sheet. */
  @ReactMethod
  fun exportAssistantPackZip(packId: String?, promise: Promise) {
    val id = packId?.trim().orEmpty()
    storageExecutor.execute {
      val outcome = try {
        AssistantPackManager.exportZip(reactContext, id)
      } catch (t: Throwable) {
        AssistantPackManager.ZipOutcome(false, t.message ?: "Could not export the pack.", null)
      }
      val file = outcome.file
      if (!outcome.ok || file == null) {
        promise.resolve(errorJson(outcome.error ?: "Could not export the pack."))
        return@execute
      }
      val shared = shareZipFile(file)
      promise.resolve(
        JSONObject().apply {
          put("ok", true)
          put("path", file.absolutePath)
          put("shared", shared)
        }.toString(),
      )
    }
  }

  private fun errorJson(message: String): String =
    JSONObject().apply {
      put("ok", false)
      put("error", message)
    }.toString()

  private fun shareZipFile(file: File): Boolean {
    val activity = reactContext.currentActivity ?: return false
    mainHandler.post {
      try {
        val uri = FileProvider.getUriForFile(
          reactContext,
          "${reactContext.packageName}.assistantfiles",
          file,
        )
        val send = Intent(Intent.ACTION_SEND).apply {
          type = "application/zip"
          putExtra(Intent.EXTRA_STREAM, uri)
          putExtra(Intent.EXTRA_SUBJECT, file.name)
          clipData = ClipData.newUri(reactContext.contentResolver, file.name, uri)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        activity.startActivity(Intent.createChooser(send, "Share or save assistant pack"))
      } catch (_: Throwable) {
        // The .zip is still saved in the app cache.
      }
    }
    return true
  }

  private fun finishAssistantZipPick(resultCode: Int, data: Intent?) {
    val promise = pendingAssistantZip ?: return
    pendingAssistantZip = null
    val uri = data?.data
    if (resultCode != Activity.RESULT_OK || uri == null) {
      promise.resolve("")
      return
    }
    storageExecutor.execute {
      val result = try {
        reactContext.contentResolver.openInputStream(uri)?.use { input ->
          // Android 17 providers can close a stream early: copy it first.
          val staged = AssistantPackManager.stagePickedZip(reactContext, input)
            ?: return@use errorJson("Could not copy the .zip file.")
          try {
            staged.inputStream().use { cached ->
              AssistantPackManager.importZip(reactContext, cached)
            }
          } finally {
            runCatching { staged.delete() }
          }
        } ?: errorJson("Could not open the .zip file.")
      } catch (t: Throwable) {
        errorJson(t.message ?: "Could not read the .zip file.")
      }
      val ok = runCatching { JSONObject(result).optBoolean("ok", false) }.getOrDefault(false)
      if (ok) {
        refreshAssistantBubbleOnMain()
      }
      promise.resolve(result)
    }
  }

  private fun finishAssistantPngPick(resultCode: Int, data: Intent?) {
    val promise = pendingAssistantPng ?: return
    pendingAssistantPng = null
    val multiple = pendingAssistantPngMultiple
    pendingAssistantPngMultiple = false
    if (resultCode != Activity.RESULT_OK || data == null) {
      promise.resolve("[]")
      return
    }
    val uris = ArrayList<Uri>()
    val clip = data.clipData
    if (multiple && clip != null) {
      for (index in 0 until clip.itemCount) {
        val itemUri = clip.getItemAt(index).uri
        if (itemUri != null) {
          uris.add(itemUri)
        }
      }
    }
    if (uris.isEmpty()) {
      data.data?.let { uris.add(it) }
    }
    if (uris.isEmpty()) {
      promise.resolve("[]")
      return
    }
    storageExecutor.execute {
      val result = JSONArray()
      for (itemUri in uris) {
        try {
          val name = displayNameForUri(itemUri)
          val described = reactContext.contentResolver.openInputStream(itemUri)?.use { input ->
            AssistantPackManager.savePickedPng(reactContext, input, name)
          }
          if (described != null) {
            result.put(described)
          }
        } catch (_: Throwable) {
          // Skip one unreadable file; the other picks still work.
        }
      }
      promise.resolve(result.toString())
    }
  }

  private fun displayNameForUri(uri: Uri): String {
    return try {
      reactContext.contentResolver
        .query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)
        ?.use { cursor ->
          if (cursor.moveToFirst()) {
            val index = cursor.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME)
            if (index >= 0) cursor.getString(index) ?: "image.png" else "image.png"
          } else {
            "image.png"
          }
        } ?: uri.lastPathSegment ?: "image.png"
    } catch (_: Throwable) {
      uri.lastPathSegment ?: "image.png"
    }
  }

  @ReactMethod
  fun setModelLabel(label: String?) {
    val text = label?.trim().orEmpty()
    mainHandler.post { FloatingAssistantService.instance?.setModelLabel(text) }
  }

  /** Run one local daily intent (timer, alarm, reminder, link or draft). */
  @ReactMethod
  fun performDailyAction(kind: String?, argsJson: String?) {
    val clean = kind?.trim().orEmpty()
    if (clean.isEmpty()) {
      return
    }
    val args = argsJson ?: "{}"
    val service = FloatingAssistantService.instance
    if (service != null) {
      service.performDailyActionFromHost(clean, args)
      return
    }
    FloatingDailyIntentLauncher.launch(reactContext, clean, args)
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

  @ReactMethod
  fun openAccessibilitySettings() {
    val activity = reactContext.currentActivity
    val starter = activity ?: reactContext
    try {
      val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
      if (activity == null) {
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      starter.startActivity(intent)
    } catch (_: Throwable) {
      // Device has no accessibility settings screen.
    }
  }

  @ReactMethod
  fun pickBubbleImage(promise: Promise) {
    if (pendingImagePick != null) {
      promise.resolve(false)
      return
    }
    val activity = reactContext.currentActivity
    if (activity == null) {
      promise.resolve(false)
      return
    }
    pendingImagePick = promise
    try {
      val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
        addCategory(Intent.CATEGORY_OPENABLE)
        type = "image/*"
      }
      activity.startActivityForResult(intent, REQUEST_PICK_BUBBLE_IMAGE)
    } catch (_: Throwable) {
      pendingImagePick = null
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun resetBubbleImage(promise: Promise) {
    val removed = runCatching {
      val still = FloatingAssistantAvatar.customBubbleFile(reactContext)
      val gif = FloatingAssistantAvatar.customBubbleGifFile(reactContext)
      (!still.exists() || still.delete()) && (!gif.exists() || gif.delete())
    }.getOrDefault(false)
    mainHandler.post { FloatingAssistantService.instance?.refreshBubbleAvatar() }
    promise.resolve(removed)
  }

  @ReactMethod
  fun savePersonaBackup(json: String?, promise: Promise) {
    val text = json ?: ""
    if (text.isBlank()) {
      promise.resolve(false)
      return
    }
    val activity = reactContext.currentActivity
    if (activity == null || pendingPersonaSave != null) {
      promise.resolve(false)
      return
    }
    pendingPersonaSave = promise
    pendingPersonaJson = text
    try {
      val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
        addCategory(Intent.CATEGORY_OPENABLE)
        type = "application/json"
        putExtra(Intent.EXTRA_TITLE, "bd-assistant-persona.json")
      }
      activity.startActivityForResult(intent, REQUEST_SAVE_PERSONA)
    } catch (_: Throwable) {
      pendingPersonaSave = null
      pendingPersonaJson = ""
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun openPersonaBackup(promise: Promise) {
    val activity = reactContext.currentActivity
    if (activity == null || pendingPersonaOpen != null) {
      promise.resolve(null)
      return
    }
    pendingPersonaOpen = promise
    try {
      val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
        addCategory(Intent.CATEGORY_OPENABLE)
        type = "application/json"
        putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("application/json", "text/plain"))
      }
      activity.startActivityForResult(intent, REQUEST_OPEN_PERSONA)
    } catch (_: Throwable) {
      pendingPersonaOpen = null
      promise.resolve(null)
    }
  }

  @ReactMethod
  fun setScreenActionsEnabled(enabled: Boolean) {
    reactContext
      .getSharedPreferences(
        FloatingAssistantService.PREFS_NAME,
        Context.MODE_PRIVATE,
      )
      .edit()
      .putBoolean(FloatingAssistantService.KEY_SCREEN_ACTIONS, enabled)
      .apply()
    mainHandler.post {
      FloatingAssistantService.instance?.setScreenActionsEnabledFromHost(enabled)
    }
  }

  @ReactMethod
  fun setWebSearchEnabled(enabled: Boolean) {
    setWebSearchMode(if (enabled) "on" else "off")
  }

  /** Keep the card chip in sync with Off / Auto / On. */
  @ReactMethod
  fun setWebSearchMode(mode: String?) {
    val clean = when (mode?.trim()?.lowercase()) {
      "on" -> "on"
      "off" -> "off"
      else -> "auto"
    }
    reactContext
      .getSharedPreferences(
        FloatingAssistantService.PREFS_NAME,
        Context.MODE_PRIVATE,
      )
      .edit()
      .putString(FloatingAssistantService.KEY_WEB_SEARCH_MODE, clean)
      .putBoolean(FloatingAssistantService.KEY_WEB_SEARCH, clean == "on")
      .apply()
    mainHandler.post {
      FloatingAssistantService.instance?.setWebSearchModeFromHost(clean)
    }
  }

  /** Open the card with shared text typed in, without sending it. */
  @ReactMethod
  fun prefillPrompt(prompt: String?) {
    val clean = prompt?.trim().orEmpty()
    if (clean.isEmpty()) {
      return
    }
    mainHandler.post {
      FloatingAssistantService.instance?.prefillPromptFromHost(clean)
    }
  }

  /** Live RAM badge values for the control screen. */
  @ReactMethod
  fun getMemoryInfo(promise: Promise) {
    try {
      val manager =
        reactContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
      if (manager == null) {
        promise.resolve(
          Arguments.createMap().apply {
            putDouble("totalRamMb", 0.0)
            putDouble("availRamMb", 0.0)
            putBoolean("lowMemory", false)
          },
        )
        return
      }
      val info = ActivityManager.MemoryInfo()
      manager.getMemoryInfo(info)
      val megaByte = 1024.0 * 1024.0
      promise.resolve(
        Arguments.createMap().apply {
          putDouble("totalRamMb", info.totalMem / megaByte)
          putDouble("availRamMb", info.availMem / megaByte)
          putBoolean("lowMemory", info.lowMemory)
        },
      )
    } catch (t: Throwable) {
      promise.reject("E_MEMORY_FAILED", t.message ?: "Could not read memory.", t)
    }
  }

  /** Apply the Pet bubble size (dp) and opacity (0.4 - 1) right away. */
  @ReactMethod
  fun setBubbleAppearance(sizeDp: Double, opacity: Double) {
    val safeSize =
      if (sizeDp.isFinite()) sizeDp.toInt() else OverlayBubbleView.DEFAULT_SIZE_DP
    val safeOpacity = if (opacity.isFinite()) opacity.toFloat() else 1f
    mainHandler.post {
      FloatingAssistantService.instance?.applyBubbleAppearance(safeSize, safeOpacity)
    }
  }

  /**
   * Switch between `bubble`, `edge_handle` and `character` at once, with the
   * matching size and opacity. Same limits as `src/floating/overlayStyle.ts`.
   */
  @ReactMethod
  fun setOverlayStyle(
    mode: String?,
    sizeDp: Double,
    opacity: Double,
    edgeHeightDp: Double,
    edgeOpacity: Double,
  ) {
    val safeSize =
      if (sizeDp.isFinite()) sizeDp.toInt() else OverlayBubbleView.DEFAULT_SIZE_DP
    val safeOpacity = if (opacity.isFinite()) opacity.toFloat() else 1f
    val safeEdgeHeight = if (edgeHeightDp.isFinite()) {
      edgeHeightDp.toInt()
    } else {
      OverlayBubbleView.EDGE_HANDLE_HEIGHT_DP
    }
    val safeEdgeOpacity = if (edgeOpacity.isFinite()) edgeOpacity.toFloat() else 0.6f
    mainHandler.post {
      FloatingAssistantService.instance?.applyOverlayStyle(
        mode,
        safeSize,
        safeOpacity,
        safeEdgeHeight,
        safeEdgeOpacity,
      )
    }
  }

  /** Run the bounded multi-step phone plan built in `phoneAgent.ts`. */
  @ReactMethod
  fun performPhonePlan(stepsJson: String?) {
    val clean = stepsJson?.trim().orEmpty()
    if (clean.isEmpty()) {
      return
    }
    mainHandler.post {
      FloatingAssistantService.instance?.performPhonePlanFromHost(clean)
    }
  }

  /** Fill the card model list with remote and local `.gguf` models. */
  @ReactMethod
  fun showModelChooser(requestId: String?, modelsJson: String?) {
    val cleanId = requestId?.trim().orEmpty()
    mainHandler.post {
      FloatingAssistantService.instance?.showModelChooserFromHost(
        cleanId,
        modelsJson ?: "[]",
      )
    }
  }

  /** Read the last share-sheet text once. */
  @ReactMethod
  fun consumeSharedText(promise: Promise) {
    promise.resolve(FloatingAssistantShared.consume())
  }

  @ReactMethod
  fun performScreenAction(kind: String?, argsJson: String?) {
    val clean = kind?.trim().orEmpty()
    if (clean.isEmpty()) {
      return
    }
    val args = argsJson ?: "{}"
    mainHandler.post {
      FloatingAssistantService.instance?.performScreenActionFromHost(clean, args)
    }
  }

  private fun finishImagePick(resultCode: Int, data: Intent?) {
    val promise = pendingImagePick ?: return
    pendingImagePick = null
    val uri = data?.data
    if (resultCode != Activity.RESULT_OK || uri == null) {
      promise.resolve(false)
      return
    }
    promise.resolve(saveBubbleImage(uri))
    mainHandler.post { FloatingAssistantService.instance?.refreshBubbleAvatar() }
  }

  /** Save a picked `.gif` as-is (max 8 MB) or a still image as 128x128 PNG. */
  private fun saveBubbleImage(uri: Uri): Boolean {
    return try {
      val header = reactContext.contentResolver.openInputStream(uri)?.use { input ->
        val buffer = ByteArray(6)
        val read = input.read(buffer)
        if (read >= 6) String(buffer, 0, 6, Charsets.US_ASCII) else ""
      }.orEmpty()
      val isGif = header.startsWith("GIF8") ||
        reactContext.contentResolver.getType(uri)?.contains("gif", ignoreCase = true) == true
      if (isGif) {
        return saveAnimatedBubbleImage(uri)
      }
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      reactContext.contentResolver.openInputStream(uri)?.use {
        BitmapFactory.decodeStream(it, null, bounds)
      }
      val maxSide = maxOf(bounds.outWidth, bounds.outHeight)
      if (maxSide <= 0) {
        return false
      }
      // Keep the whole picture: no square crop, transparency preserved.
      val target = 256
      var sample = 1
      while (maxSide / (sample * 2) >= target) {
        sample *= 2
      }
      val decoded = reactContext.contentResolver.openInputStream(uri)?.use {
        BitmapFactory.decodeStream(
          it,
          null,
          BitmapFactory.Options().apply { inSampleSize = sample },
        )
      } ?: return false
      val scale = minOf(
        target.toFloat() / decoded.width.coerceAtLeast(1),
        target.toFloat() / decoded.height.coerceAtLeast(1),
      ).coerceAtMost(1f)
      val scaledWidth = (decoded.width * scale).roundToInt().coerceAtLeast(1)
      val scaledHeight = (decoded.height * scale).roundToInt().coerceAtLeast(1)
      val scaled = Bitmap.createScaledBitmap(
        decoded,
        scaledWidth,
        scaledHeight,
        true,
      )
      val saved = FileOutputStream(
        FloatingAssistantAvatar.customBubbleFile(reactContext),
      ).use { out -> scaled.compress(Bitmap.CompressFormat.PNG, 92, out) }
      if (scaled !== decoded) {
        scaled.recycle()
      }
      decoded.recycle()
      if (saved) {
        // A new still image replaces any older GIF avatar.
        runCatching { FloatingAssistantAvatar.customBubbleGifFile(reactContext).delete() }
      }
      saved
    } catch (_: Throwable) {
      false
    }
  }

  /**
   * Keep a private animated GIF for the bubble. Android 9+ plays it with
   * `AnimatedImageDrawable` (see `FloatingAssistantAvatar`).
   */
  private fun saveAnimatedBubbleImage(uri: Uri): Boolean {
    return try {
      val bytes = reactContext.contentResolver.openInputStream(uri)?.use { input ->
        val max = FloatingAssistantAvatar.MAX_GIF_BYTES
        val buffer = java.io.ByteArrayOutputStream()
        val chunk = ByteArray(16 * 1024)
        var total = 0
        while (true) {
          val read = input.read(chunk)
          if (read <= 0) {
            break
          }
          total += read
          if (total > max) {
            return false
          }
          buffer.write(chunk, 0, read)
        }
        buffer.toByteArray()
      } ?: return false
      if (bytes.isEmpty()) {
        return false
      }
      // Check that this phone can decode the GIF before keeping it.
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        val decodable = runCatching {
          ImageDecoder.decodeDrawable(
            ImageDecoder.createSource(ByteBuffer.wrap(bytes)),
          )
        }.isSuccess
        if (!decodable) {
          return false
        }
      }
      val target = FloatingAssistantAvatar.customBubbleGifFile(reactContext)
      target.outputStream().use { out ->
        out.write(bytes)
        out.flush()
      }
      // A new GIF replaces any older still image.
      runCatching { FloatingAssistantAvatar.customBubbleFile(reactContext).delete() }
      true
    } catch (_: Throwable) {
      false
    }
  }

  // ---------------------------------------------------------------------------
  // Debug log (src/debug/)
  // ---------------------------------------------------------------------------

  /** Mirror JS log lines into the shared `floating-debug.log` file. */
  @ReactMethod
  fun appendDebugLog(lines: ReadableArray?, promise: Promise) {
    FloatingDebugLog.init(reactContext)
    var stored = 0
    val count = lines?.size() ?: 0
    for (index in 0 until count) {
      val line = runCatching { lines?.getString(index) }.getOrNull() ?: continue
      if (line.isNotBlank()) {
        FloatingDebugLog.appendRaw(line)
        stored += 1
      }
    }
    promise.resolve(stored)
  }

  @ReactMethod
  fun clearDebugLog(promise: Promise) {
    FloatingDebugLog.clear()
    promise.resolve(true)
  }

  /** Share `floating-debug.log` through the system share sheet. */
  @ReactMethod
  fun shareDebugLogFile(promise: Promise) {
    val file = FloatingDebugLog.logFile()
    if (file == null || !file.isFile) {
      promise.resolve(false)
      return
    }
    val activity = reactContext.currentActivity
    if (activity == null) {
      promise.resolve(false)
      return
    }
    mainHandler.post {
      val shared = runCatching {
        val uri = FileProvider.getUriForFile(
          reactContext,
          "${reactContext.packageName}.assistantfiles",
          file,
        )
        val send = Intent(Intent.ACTION_SEND).apply {
          type = "text/plain"
          putExtra(Intent.EXTRA_STREAM, uri)
          putExtra(Intent.EXTRA_SUBJECT, FloatingDebugLog.FILE_NAME)
          clipData = ClipData.newUri(
            reactContext.contentResolver,
            FloatingDebugLog.FILE_NAME,
            uri,
          )
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        activity.startActivity(Intent.createChooser(send, "Share debug log"))
        true
      }.getOrDefault(false)
      FloatingDebugLog.log(
        "[DIAG]",
        if (shared) "Debug log shared" else "Debug log share failed",
      )
      promise.resolve(shared)
    }
  }

  private fun finishPersonaSave(resultCode: Int, data: Intent?) {
    val promise = pendingPersonaSave ?: return
    pendingPersonaSave = null
    val text = pendingPersonaJson
    pendingPersonaJson = ""
    val uri = data?.data
    if (resultCode != Activity.RESULT_OK || uri == null) {
      promise.resolve(false)
      return
    }
    val saved = runCatching {
      reactContext.contentResolver.openOutputStream(uri)?.use { out ->
        out.write(text.toByteArray(Charsets.UTF_8))
        out.flush()
      } != null
    }.getOrDefault(false)
    promise.resolve(saved)
  }

  private fun finishPersonaOpen(resultCode: Int, data: Intent?) {
    val promise = pendingPersonaOpen ?: return
    pendingPersonaOpen = null
    val uri = data?.data
    if (resultCode != Activity.RESULT_OK || uri == null) {
      promise.resolve(null)
      return
    }
    val text = runCatching {
      reactContext.contentResolver.openInputStream(uri)?.use { input ->
        input.readBytes().toString(Charsets.UTF_8).take(MAX_PERSONA_BYTES)
      }
    }.getOrNull()
    promise.resolve(text?.takeIf { it.isNotBlank() })
  }

  companion object {
    const val NAME = "FloatingAssistantModule"
    private const val REQUEST_NOTIFICATIONS = 4202
    private const val REQUEST_AUDIO = 4203
    private const val REQUEST_PICK_BUBBLE_IMAGE = 4204
    private const val REQUEST_SAVE_PERSONA = 4205
    private const val REQUEST_OPEN_PERSONA = 4206
    private const val REQUEST_PICK_ASSISTANT_ZIP = 4207
    private const val REQUEST_PICK_ASSISTANT_PNG = 4208
    private const val MAX_PERSONA_BYTES = 64 * 1024
  }
}
