package com.bdfloating.floating

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build
import java.util.concurrent.Executors

/**
 * In-memory index of launchable apps.
 *
 * `PackageManager.queryIntentActivities` costs tens of milliseconds per call,
 * so Rem keeps the launcher labels and package names in RAM. The index builds
 * once in the background when the overlay service starts and refreshes only
 * when an app is installed, removed or updated.
 *
 * Nothing is written to disk and nothing leaves the phone.
 */
object FloatingAppIndex {

  data class Entry(val packageName: String, val label: String)

  @Volatile
  private var entries: List<Entry> = emptyList()

  private val executor = Executors.newSingleThreadExecutor { runnable ->
    Thread(runnable, "bd-app-index").apply { isDaemon = true }
  }

  private var receiver: BroadcastReceiver? = null

  /** Entries in memory. Empty until the first build finishes. */
  fun entries(): List<Entry> = entries

  fun isReady(): Boolean = entries.isNotEmpty()

  /** Build the index now. Safe to call many times: only one build runs. */
  fun refreshAsync(context: Context) {
    val app = context.applicationContext
    executor.execute {
      entries = readLauncherApps(app)
    }
  }

  /** Start the index and keep it fresh on install, remove and update. */
  fun start(context: Context) {
    refreshAsync(context)
    if (receiver != null) {
      return
    }
    val app = context.applicationContext
    val listener = object : BroadcastReceiver() {
      override fun onReceive(receiverContext: Context?, intent: Intent?) {
        refreshAsync(app)
      }
    }
    val filter = IntentFilter().apply {
      addAction(Intent.ACTION_PACKAGE_ADDED)
      addAction(Intent.ACTION_PACKAGE_REMOVED)
      addAction(Intent.ACTION_PACKAGE_CHANGED)
      addAction(Intent.ACTION_PACKAGE_REPLACED)
      addDataScheme("package")
    }
    runCatching {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        app.registerReceiver(listener, filter, Context.RECEIVER_NOT_EXPORTED)
      } else {
        @Suppress("UnspecifiedRegisterReceiverFlag")
        app.registerReceiver(listener, filter)
      }
      receiver = listener
    }
  }

  fun stop(context: Context) {
    val listener = receiver ?: return
    receiver = null
    runCatching { context.applicationContext.unregisterReceiver(listener) }
  }

  /** Best match: exact label, then prefix, then substring. */
  fun resolve(query: String): String? {
    val clean = query.trim()
    if (clean.isEmpty()) {
      return null
    }
    var best: Entry? = null
    for (entry in entries) {
      if (!entry.label.equals(clean, ignoreCase = true)) {
        continue
      }
      return entry.packageName
    }
    for (entry in entries) {
      if (!entry.label.startsWith(clean, ignoreCase = true)) {
        continue
      }
      if (best == null || entry.label.length < best.label.length) {
        best = entry
      }
    }
    if (best != null) {
      return best.packageName
    }
    for (entry in entries) {
      if (!entry.label.contains(clean, ignoreCase = true)) {
        continue
      }
      if (best == null || entry.label.length < best.label.length) {
        best = entry
      }
    }
    if (best != null) {
      return best.packageName
    }
    // Last try: one small typo, so "yotube" still opens YouTube.
    // Same rules as src/floating/fuzzy.ts (3-6 letters -> 1 edit, 7+ -> 2).
    val limit = when {
      clean.length >= 7 -> 2
      clean.length >= 3 -> 1
      else -> 0
    }
    if (limit <= 0) {
      return null
    }
    for (entry in entries) {
      if (entry.label.isEmpty() || entry.label[0].lowercaseChar() != clean[0].lowercaseChar()) {
        continue
      }
      if (distance(clean.lowercase(), entry.label.lowercase()) > limit) {
        continue
      }
      if (best == null || entry.label.length < best.label.length) {
        best = entry
      }
    }
    return best?.packageName
  }

  /** Levenshtein distance for the app-name typo fallback. */
  private fun distance(a: String, b: String): Int {
    if (a == b) {
      return 0
    }
    if (a.isEmpty() || b.isEmpty()) {
      return maxOf(a.length, b.length)
    }
    if (kotlin.math.abs(a.length - b.length) > 3) {
      return 4
    }
    var previous = IntArray(b.length + 1) { it }
    var current = IntArray(b.length + 1)
    for (i in 1..a.length) {
      current[0] = i
      for (j in 1..b.length) {
        val cost = if (a[i - 1] == b[j - 1]) 0 else 1
        current[j] = minOf(
          previous[j] + 1,
          current[j - 1] + 1,
          previous[j - 1] + cost,
        )
      }
      val swap = previous
      previous = current
      current = swap
    }
    return previous[b.length]
  }

  fun labelFor(packageName: String?): String? {
    val clean = packageName?.trim().orEmpty()
    if (clean.isEmpty()) {
      return null
    }
    return entries.firstOrNull { it.packageName == clean }?.label
  }

  private fun readLauncherApps(context: Context): List<Entry> {
    val manager = context.packageManager
    val launcherIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
    val infos = try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        manager.queryIntentActivities(
          launcherIntent,
          PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_ALL.toLong()),
        )
      } else {
        @Suppress("DEPRECATION")
        manager.queryIntentActivities(launcherIntent, PackageManager.MATCH_ALL)
      }
    } catch (_: Throwable) {
      emptyList()
    }
    val found = ArrayList<Entry>(infos.size)
    for (info in infos) {
      val pkg = info.activityInfo?.packageName ?: continue
      if (pkg == context.packageName) {
        continue
      }
      val label = runCatching {
        info.loadLabel(manager).toString().trim()
      }.getOrNull().orEmpty()
      if (label.isEmpty()) {
        continue
      }
      found.add(Entry(pkg, label))
    }
    if (found.isEmpty()) {
      return entries
    }
    return found
  }
}
