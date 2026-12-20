package com.bdfloating

import android.content.Intent
import android.os.Bundle
import androidx.core.content.ContextCompat
import com.bdfloating.floating.FloatingAssistantService
import com.bdfloating.floating.FloatingAssistantShared
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {

  override fun getMainComponentName(): String = "BDFloatingAssistant"

  override fun createReactActivityDelegate(): ReactActivityDelegate =
    DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    handleIntent(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    handleIntent(intent)
  }

  /**
   * Reads a share once and clears the action, so a rotation or a resume never
   * replays the same share. Nothing is sent automatically: the app prefills the
   * prompt box and shows four quick chips.
   */
  private fun handleIntent(intent: Intent?) {
    if (intent == null) {
      return
    }
    when (intent.action) {
      Intent.ACTION_SEND -> {
        val text = intent.getStringExtra(Intent.EXTRA_TEXT)
        if (!text.isNullOrBlank()) {
          FloatingAssistantShared.set(text)
        }
        // A forwarded URI would need this flag; we only keep the text.
        if (intent.getParcelableExtra<android.net.Uri>(Intent.EXTRA_STREAM) != null) {
          intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
      }
      FloatingAssistantService.ACTION_START_FROM_TILE -> startBubbleFromActivity()
      else -> return
    }
    intent.action = null
  }

  /** A visible Activity may start the foreground overlay service on Android 15–17. */
  private fun startBubbleFromActivity() {
    try {
      val intent = Intent(this, FloatingAssistantService::class.java).apply {
        action = FloatingAssistantService.ACTION_START
        putExtra(FloatingAssistantService.EXTRA_THEME, "dark")
      }
      ContextCompat.startForegroundService(this, intent)
    } catch (_: Throwable) {
      // Missing overlay permission or denied background start: the app stays open.
    }
  }
}
