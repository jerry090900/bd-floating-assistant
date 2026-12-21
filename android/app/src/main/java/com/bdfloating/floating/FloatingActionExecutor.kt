package com.bdfloating.floating

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONObject

/**
 * Safe, opt-in basic phone actions. Only runs when the user turned on
 * "Allow screen actions" in the app and asked the assistant to act.
 *
 * Action set: tap, tap_text, type_text, scroll, back, home, open_app and
 * open_app_name. Every touch point is clamped away from the system gesture
 * strips by [FloatingEdgeGuard]. Sensitive actions must be confirmed in the
 * card before [execute] is called (see [requiresConfirmation]).
 *
 * The matching TypeScript rules live in `src/floating/phoneActions.ts`.
 *
 * Pattern inspired by joungminsung/OpenPhoneUse (MIT License, EdgeGuard).
 */
object FloatingActionExecutor {
  const val KIND_TAP = "tap"
  const val KIND_TAP_TEXT = "tap_text"
  const val KIND_TYPE_TEXT = "type_text"
  const val KIND_SCROLL = "scroll"
  const val KIND_BACK = "back"
  const val KIND_HOME = "home"
  const val KIND_OPEN_APP = "open_app"
  const val KIND_OPEN_APP_NAME = "open_app_name"

  val SUPPORTED_KINDS = setOf(
    KIND_TAP,
    KIND_TAP_TEXT,
    KIND_TYPE_TEXT,
    KIND_SCROLL,
    KIND_BACK,
    KIND_HOME,
    KIND_OPEN_APP,
    KIND_OPEN_APP_NAME,
  )

  private val PACKAGE_NAME_PATTERN = Regex("^[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z][A-Za-z0-9_]*)+$")

  private val SENSITIVE_PACKAGES = listOf(
    "settings",
    "bank",
    "wallet",
    "pay",
    "upi",
    "checkout",
    "account",
    "gpay",
    "phonepe",
    "paytm",
    "messages",
    "mms",
    "sms",
    "whatsapp",
    "telegram",
    "gmail",
    "mail",
    "instagram",
    "facebook",
    "twitter",
    "amazon",
    "flipkart",
  )

  private val SENSITIVE_LABEL = Regex(
    "(?i)\\b(send|delete|remove|erase|clear|pay|payment|buy|purchase|order|checkout|transfer|confirm|submit|post|tweet|share|call|subscribe|unsubscribe|log\\s*out|sign\\s*out|settings|password|account|book|donate|allow|grant|install|uninstall)\\b",
  )

  fun requiresConfirmation(
    kind: String,
    args: JSONObject,
    packageName: String?,
    elementLabel: String? = null,
  ): Boolean {
    return when (kind) {
      KIND_OPEN_APP -> {
        val target = args.optString("packageName", "").lowercase()
        isSensitivePackage(target)
      }
      KIND_OPEN_APP_NAME -> isSensitivePackage(args.optString("name", ""))
      KIND_TYPE_TEXT -> {
        // Typing itself is not destructive; a following tap on Send is
        // confirmed.
        isSensitivePackage(packageName.orEmpty())
      }
      KIND_TAP_TEXT -> {
        val label = args.optString("text", "").trim()
        if (label.isNotEmpty() && SENSITIVE_LABEL.containsMatchIn(label)) {
          return true
        }
        isSensitivePackage(packageName.orEmpty())
      }
      else -> {
        val label = elementLabel.orEmpty()
        if (label.isNotEmpty() && SENSITIVE_LABEL.containsMatchIn(label)) {
          return true
        }
        isSensitivePackage(packageName.orEmpty())
      }
    }
  }

  fun isSensitivePackage(packageName: String): Boolean {
    val clean = packageName.lowercase()
    if (clean.isEmpty()) {
      return false
    }
    return SENSITIVE_PACKAGES.any { clean.contains(it) }
  }

  fun confirmationMessage(kind: String, args: JSONObject, label: String?): String {
    val target = when {
      !label.isNullOrBlank() -> "\"$label\""
      kind == KIND_OPEN_APP -> args.optString("packageName", "this app")
      kind == KIND_OPEN_APP_NAME -> args.optString("name", "this app")
      else -> "the screen"
    }
    return "Confirm: $kind on $target?"
  }

  /** Short step pill text, mirrored in `phoneActions.actionStepLabel`. */
  fun stepLabel(
    service: FloatingAssistantAccessibilityService,
    kind: String,
    args: JSONObject,
  ): String = when (kind.trim().lowercase()) {
    KIND_OPEN_APP -> {
      val pkg = args.optString("packageName", "")
      "Opening ${appLabel(service, pkg) ?: pkg}…"
    }
    KIND_OPEN_APP_NAME -> {
      val name = args.optString("name", "").trim()
      "Opening ${appLabel(service, resolveAppPackage(service, name)) ?: name}…"
    }
    KIND_TAP_TEXT -> {
      val text = args.optString("text", "").trim()
      if (text.isEmpty()) "Tapping…" else "Tapping \"$text\"…"
    }
    KIND_TAP -> "Tapping…"
    KIND_TYPE_TEXT -> "Typing…"
    KIND_SCROLL -> "Scrolling ${args.optString("direction", "down")}…"
    KIND_BACK -> "Going back…"
    KIND_HOME -> "Going home…"
    else -> "Working…"
  }

  /** Run one action. Caller must confirm sensitive actions first. */
  fun execute(
    service: FloatingAssistantAccessibilityService,
    kind: String,
    args: JSONObject,
  ): String {
    return when (kind.trim().lowercase()) {
      KIND_TAP -> tap(service, args)
      KIND_TAP_TEXT -> tapText(service, args)
      KIND_TYPE_TEXT -> typeText(service, args)
      KIND_SCROLL -> scroll(service, args)
      KIND_BACK -> if (service.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)) {
        "Done: back."
      } else {
        "Could not press Back."
      }
      KIND_HOME -> if (service.performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME)) {
        "Done: home."
      } else {
        "Could not go Home."
      }
      KIND_OPEN_APP -> openApp(service, args)
      KIND_OPEN_APP_NAME -> openAppByName(service, args)
      else -> "Unsupported action. Allowed: tap, tap_text, type_text, scroll, back, home, open_app, open_app_name."
    }
  }

  private fun edgeArea(service: FloatingAssistantAccessibilityService): FloatingEdgeGuard.Area {
    val metrics = service.resources.displayMetrics
    return FloatingEdgeGuard.areaFor(
      metrics.widthPixels,
      metrics.heightPixels,
      metrics.density,
    )
  }

  private fun tap(
    service: FloatingAssistantAccessibilityService,
    args: JSONObject,
  ): String {
    val area = edgeArea(service)
    val index = if (args.has("index")) args.optInt("index", -1) else -1
    val rawX: Int
    val rawY: Int
    if (index > 0) {
      val element = service.lastElements()[index]
        ?: return "Element [$index] is not on screen. Tap Read screen first."
      rawX = element.centerX
      rawY = element.centerY
    } else if (args.has("x") && args.has("y")) {
      rawX = args.optInt("x", 0)
      rawY = args.optInt("y", 0)
      if (rawX <= 0 || rawY <= 0) {
        return "Tap needs a valid element index or screen coordinates."
      }
    } else {
      return "Tap needs an element index or x/y coordinates."
    }
    val safe = FloatingEdgeGuard.keepOff(rawX, rawY, area)
    val ok = service.tapAt(safe.x, safe.y)
    return if (ok) "Done: tapped (${safe.x},${safe.y})." else "Could not send the tap."
  }

  /**
   * Tap a button by its visible text. Reads the screen first, then matches
   * the label exactly (case-insensitive), else a part of it.
   */
  private fun tapText(
    service: FloatingAssistantAccessibilityService,
    args: JSONObject,
  ): String {
    val query = args.optString("text", "").trim()
    if (query.isEmpty()) {
      return "Tap text needs a label, for example \"Send\"."
    }
    if (query.length > 80) {
      return "That label is too long. Use 80 characters or fewer."
    }
    service.readScreen()
    val elements = service.lastElements().values.toList()
    val exact = elements.firstOrNull {
      it.label.equals(query, ignoreCase = true)
    }
    val target = exact ?: elements.firstOrNull {
      it.label.contains(query, ignoreCase = true)
    } ?: return "No button with \"$query\" is on screen. Tap Read screen first."
    val safe = FloatingEdgeGuard.keepOff(target.centerX, target.centerY, edgeArea(service))
    val ok = service.tapAt(safe.x, safe.y)
    return if (ok) {
      "Done: tapped \"${target.label}\"."
    } else {
      "Could not send the tap."
    }
  }

  private fun typeText(
    service: FloatingAssistantAccessibilityService,
    args: JSONObject,
  ): String {
    val text = args.optString("text", "")
    if (text.isEmpty()) {
      return "Type text needs some text."
    }
    if (text.length > 4000) {
      return "Text is too long (max 4000 characters)."
    }
    val focused = runCatching { service.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) }
      .getOrNull()
    val target = focused ?: service.findEditableField()
    if (target == null) {
      return "No text field is focused. Tap one first."
    }
    if (runCatching { target.isPassword }.getOrDefault(false)) {
      // Privacy: never fill password or OTP fields.
      if (focused == null) {
        runCatching { target.recycle() }
      }
      return "Refused: password fields are never filled."
    }
    if (!runCatching { target.isEditable }.getOrDefault(false)) {
      runCatching { target.recycle() }
      return "The focused field is not a text field."
    }
    runCatching {
      target.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
    }
    val bundle = Bundle().apply {
      putCharSequence(
        AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,
        text,
      )
    }
    val ok = runCatching {
      target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, bundle)
    }.getOrDefault(false)
    if (focused == null) {
      runCatching { target.recycle() }
    }
    return if (ok) "Done: text typed." else "Could not type the text."
  }

  private fun scroll(
    service: FloatingAssistantAccessibilityService,
    args: JSONObject,
  ): String {
    val direction = args.optString("direction", "down").lowercase()
    if (direction != "up" && direction != "down") {
      return "Scroll direction must be up or down."
    }
    val area = edgeArea(service)
    val centerX = area.width / 2
    val startY = if (direction == "down") (area.height * 0.65f).toInt() else (area.height * 0.35f).toInt()
    val endY = if (direction == "down") (area.height * 0.35f).toInt() else (area.height * 0.65f).toInt()
    val from = FloatingEdgeGuard.keepOff(centerX, startY, area)
    val to = FloatingEdgeGuard.keepOff(centerX, endY, area)
    val ok = service.swipe(from.x, from.y, to.x, to.y)
    return if (ok) "Done: scrolled $direction." else "Could not scroll."
  }

  private fun openApp(
    service: FloatingAssistantAccessibilityService,
    args: JSONObject,
  ): String {
    val target = args.optString("packageName", "").trim()
    if (!PACKAGE_NAME_PATTERN.matches(target)) {
      return "Open app needs a valid package name."
    }
    return launch(service, target)
  }

  /** Launch an installed app by its visible name, for example "YouTube". */
  private fun openAppByName(
    service: FloatingAssistantAccessibilityService,
    args: JSONObject,
  ): String {
    val name = args.optString("name", "").trim()
    if (name.isEmpty()) {
      return "Open app needs an app name."
    }
    if (name.length > 60) {
      return "That app name is too long."
    }
    val packageName = resolveAppPackage(service, name)
      ?: return "No app called \"$name\" is installed."
    return launch(service, packageName)
  }

  private fun launch(
    service: FloatingAssistantAccessibilityService,
    packageName: String,
  ): String {
    val launch = service.packageManager.getLaunchIntentForPackage(packageName)
      ?: return "That app is not installed."
    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    return try {
      service.startActivity(launch)
      "Done: opened $packageName."
    } catch (_: Throwable) {
      "Could not open $packageName."
    }
  }

  /** Best installed app match: exact label, then prefix, then substring. */
  fun resolveAppPackage(
    service: FloatingAssistantAccessibilityService,
    query: String,
  ): String? {
    val clean = query.trim()
    if (clean.isEmpty()) {
      return null
    }
    // Fast path: the index is already in RAM, so this is a few string
    // compares instead of a PackageManager query.
    FloatingAppIndex.resolve(clean)?.let { return it }
    if (FloatingAppIndex.isReady()) {
      return null
    }
    val launcherIntent = Intent(Intent.ACTION_MAIN)
      .addCategory(Intent.CATEGORY_LAUNCHER)
    val infos = try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        service.packageManager.queryIntentActivities(
          launcherIntent,
          PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_ALL.toLong()),
        )
      } else {
        @Suppress("DEPRECATION")
        service.packageManager.queryIntentActivities(launcherIntent, PackageManager.MATCH_ALL)
      }
    } catch (_: Throwable) {
      emptyList()
    }
    var best: String? = null
    var bestLabel = ""
    for (info in infos) {
      val pkg = info.activityInfo.packageName
      if (pkg == service.packageName) {
        continue
      }
      val label = runCatching {
        info.loadLabel(service.packageManager).toString()
      }.getOrNull() ?: continue
      if (label.isBlank()) {
        continue
      }
      val matches = label.equals(clean, ignoreCase = true) ||
        packageLabelPart(pkg).equals(clean, ignoreCase = true) ||
        label.startsWith(clean, ignoreCase = true) ||
        label.contains(clean, ignoreCase = true)
      if (!matches) {
        continue
      }
      if (best == null || label.length < bestLabel.length) {
        best = pkg
        bestLabel = label
      }
    }
    return best
  }

  /** Human app label for the step pill, when the app is installed. */
  fun appLabel(
    service: FloatingAssistantAccessibilityService,
    packageName: String?,
  ): String? {
    val clean = packageName?.trim().orEmpty()
    if (clean.isEmpty()) {
      return null
    }
    FloatingAppIndex.labelFor(clean)?.let { return it }
    return runCatching {
      val info = service.packageManager.getApplicationInfo(clean, 0)
      service.packageManager.getApplicationLabel(info).toString()
    }.getOrNull()
  }

  private fun packageLabelPart(packageName: String): String {
    val part = packageName.substringAfterLast('.')
    return part.replaceFirstChar { it.uppercase() }
  }
}
