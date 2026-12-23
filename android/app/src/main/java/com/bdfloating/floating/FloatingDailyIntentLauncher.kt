package com.bdfloating.floating

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.AlarmClock
import android.provider.CalendarContract
import android.util.Log
import org.json.JSONObject
import java.net.URLEncoder
import java.util.Calendar
import java.util.TimeZone

/**
 * Runs one local daily intent that the TypeScript side already parsed
 * (`src/floating/dailyActions.ts`). Everything here opens a normal Android
 * screen; nothing is sent or saved without the user's own tap.
 *
 * Returned text is short and safe to show in the card or speak aloud.
 */
object FloatingDailyIntentLauncher {

  private const val TAG = "BdDailyIntent"

  fun launch(context: Context, kind: String?, argsJson: String?): String {
    val cleanKind = kind?.trim()?.lowercase().orEmpty()
    val args = runCatching { JSONObject(argsJson?.ifBlank { "{}" } ?: "{}") }
      .getOrElse { JSONObject() }
    return when (cleanKind) {
      "timer" -> setTimer(context, args)
      "alarm" -> setAlarm(context, args)
      "reminder" -> insertReminder(context, args)
      "youtube_search" -> openUrl(context, youtubeUrl(args.optString("query", "")))
      "maps_directions" -> openUrl(context, mapsUrl(args.optString("place", "")))
      "compose_email" -> composeEmail(context, args)
      "compose_message" -> composeMessage(context, args)
      else -> "Unsupported phone action."
    }
  }

  private fun encode(value: String): String =
    URLEncoder.encode(value, "UTF-8")

  private fun setTimer(context: Context, args: JSONObject): String {
    val seconds = args.optInt("seconds", 0)
    if (seconds <= 0) {
      return "Timer needs a length."
    }
    val message = args.optString("message", "BD Assistant timer")
    val intent = Intent(AlarmClock.ACTION_SET_TIMER).apply {
      putExtra(AlarmClock.EXTRA_LENGTH, seconds)
      putExtra(AlarmClock.EXTRA_MESSAGE, message)
      putExtra(AlarmClock.EXTRA_SKIP_UI, true)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    return start(context, intent, "Timer set.")
  }

  private fun setAlarm(context: Context, args: JSONObject): String {
    if (!args.has("hour") || !args.has("minute")) {
      return "Alarm needs a time."
    }
    val hour = args.optInt("hour", 0).coerceIn(0, 23)
    val minute = args.optInt("minute", 0).coerceIn(0, 59)
    val intent = Intent(AlarmClock.ACTION_SET_ALARM).apply {
      putExtra(AlarmClock.EXTRA_HOUR, hour)
      putExtra(AlarmClock.EXTRA_MINUTES, minute)
      putExtra(AlarmClock.EXTRA_MESSAGE, args.optString("message", "BD Assistant alarm"))
      // The clock app shows its own confirm screen, so a wrong time is easy
      // to fix before the alarm is saved.
      putExtra(AlarmClock.EXTRA_SKIP_UI, false)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    return start(context, intent, "Alarm opened.")
  }

  private fun insertReminder(context: Context, args: JSONObject): String {
    val title = args.optString("title", "").trim()
    if (title.isEmpty()) {
      return "Reminder needs a task."
    }
    val start = Calendar.getInstance(TimeZone.getDefault()).apply {
      if (args.has("hour") && args.has("minute")) {
        add(Calendar.DAY_OF_YEAR, 1)
        set(Calendar.HOUR_OF_DAY, args.optInt("hour", 9).coerceIn(0, 23))
        set(Calendar.MINUTE, args.optInt("minute", 0).coerceIn(0, 59))
        set(Calendar.SECOND, 0)
        set(Calendar.MILLISECOND, 0)
      } else {
        add(Calendar.HOUR_OF_DAY, 1)
        set(Calendar.SECOND, 0)
        set(Calendar.MILLISECOND, 0)
      }
    }
    val begin = start.timeInMillis
    val intent = Intent(Intent.ACTION_INSERT).apply {
      data = CalendarContract.Events.CONTENT_URI
      putExtra(CalendarContract.Events.TITLE, title)
      putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, begin)
      putExtra(CalendarContract.EXTRA_EVENT_END_TIME, begin + 30 * 60 * 1000L)
      putExtra(CalendarContract.Events.EVENT_TIMEZONE, TimeZone.getDefault().id)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    return start(context, intent, "Reminder opened.")
  }

  private fun youtubeUrl(query: String): String =
    "https://www.youtube.com/results?search_query=${encode(query.trim())}"

  private fun mapsUrl(place: String): String =
    "geo:0,0?q=${encode(place.trim())}"

  private fun openUrl(context: Context, url: String): String {
    if (url.trim().isEmpty() || url.endsWith("=")) {
      return "Nothing to search for."
    }
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    return start(context, intent, "Opened.")
  }

  private fun composeEmail(context: Context, args: JSONObject): String {
    val to = args.optString("to", "").trim()
    val subject = args.optString("subject", "").trim()
    val body = args.optString("body", "").trim()
    val intent = Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:${Uri.encode(to)}")).apply {
      if (subject.isNotEmpty()) {
        putExtra(Intent.EXTRA_SUBJECT, subject)
      }
      if (body.isNotEmpty()) {
        putExtra(Intent.EXTRA_TEXT, body)
      }
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    // A draft only: the user taps Send in their mail app.
    return start(context, intent, "Email draft opened.")
  }

  private fun composeMessage(context: Context, args: JSONObject): String {
    val to = args.optString("to", "").trim()
    val body = args.optString("body", "").trim()
    val intent = Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:${Uri.encode(to)}")).apply {
      if (body.isNotEmpty()) {
        putExtra("sms_body", body)
      }
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    return start(context, intent, "Message draft opened.")
  }

  private fun start(context: Context, intent: Intent, fallbackText: String): String {
    return try {
      context.startActivity(intent)
      fallbackText
    } catch (error: Throwable) {
      Log.w(TAG, "Could not open the target app", error)
      "No app on this phone can do that."
    }
  }
}
