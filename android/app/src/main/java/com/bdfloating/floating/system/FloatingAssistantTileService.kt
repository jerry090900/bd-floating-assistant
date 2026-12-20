package com.bdfloating.floating.system

import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import com.bdfloating.MainActivity
import com.bdfloating.floating.FloatingAssistantService

/**
 * Quick Settings tile for the floating bubble.
 *
 * Active: one tap stops the bubble. Inactive: it opens the app through
 * `startActivityAndCollapse`, so the user starts the foreground service from a
 * visible Activity (safe on Android 15–17).
 *
 * When merging into BD-ai, change `MainActivity` to BD-ai's own activity.
 */
class FloatingAssistantTileService : TileService() {

  override fun onStartListening() {
    super.onStartListening()
    updateTile()
  }

  override fun onClick() {
    super.onClick()
    if (FloatingAssistantService.instance != null) {
      try {
        stopService(Intent(this, FloatingAssistantService::class.java))
      } catch (_: Throwable) {
        // Service already stopped.
      }
      updateTile()
      return
    }
    openAppFromTile()
  }

  private fun openAppFromTile() {
    val intent = Intent(this, MainActivity::class.java).apply {
      action = FloatingAssistantService.ACTION_START_FROM_TILE
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    }
    val pending = PendingIntent.getActivity(
      this,
      0,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val start = Runnable { collapseAndStart(pending, intent) }
    if (isLocked) {
      unlockAndRun(start)
    } else {
      start.run()
    }
  }

  private fun collapseAndStart(pending: PendingIntent, intent: Intent) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        startActivityAndCollapse(pending)
      } else {
        // PendingIntent.getIntent() only exists on API 34+, so pass the Intent.
        @Suppress("DEPRECATION")
        startActivityAndCollapse(intent)
      }
    } catch (_: Throwable) {
      // Foreground-service start denied from the shade: opening the app failed.
    }
  }

  private fun updateTile() {
    val tile = qsTile ?: return
    tile.state = if (FloatingAssistantService.instance != null) {
      Tile.STATE_ACTIVE
    } else {
      Tile.STATE_INACTIVE
    }
    tile.label = "BD Assistant"
    tile.contentDescription = if (tile.state == Tile.STATE_ACTIVE) {
      "BD Assistant bubble is running. Tap to stop."
    } else {
      "Start the BD Assistant bubble."
    }
    tile.updateTile()
  }
}
