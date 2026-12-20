package com.bdfloating.floating

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build

/**
 * One place for the overlay notification channel and IDs.
 *
 * IDs stay inside **4100–4199** so the floating assistant never collides with
 * BD-ai's keep-alive service (4820) or other app notifications.
 */
object FloatingAssistantNotifications {

  const val CHANNEL_ID = "bd_floating_assistant_overlay"
  const val CHANNEL_NAME = "Floating assistant"

  /** Reserved range for this module. */
  const val ID_RANGE_START = 4100
  const val ID_RANGE_END = 4199

  /** The single ongoing notification of the overlay service. */
  const val ID_OVERLAY = 4100

  fun isReserved(id: Int): Boolean = id in ID_RANGE_START..ID_RANGE_END

  /** Create the low-importance channel once. Safe to call on every start. */
  fun createChannel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      return
    }
    val channel = NotificationChannel(
      CHANNEL_ID,
      CHANNEL_NAME,
      NotificationManager.IMPORTANCE_LOW,
    ).apply {
      description = "Keeps the floating assistant bubble active."
      setShowBadge(false)
    }
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    manager.createNotificationChannel(channel)
  }
}
