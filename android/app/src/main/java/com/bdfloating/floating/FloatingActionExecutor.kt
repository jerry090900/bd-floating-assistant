package com.bdfloating.floating

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.os.Bundle
import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONObject

/**
 * Safe, opt-in basic phone actions. Only runs when the user turned on
 * "Allow screen actions" in the app and asked the assistant to act.
 *
 * Action set: tap, type_text (refuses password fields), scroll, back, home,
 * open_app. Every touch point is clamped away from the system gesture strips
 * by [FloatingEdgeGuard]. Sensitive actions must be confirmed in the card
 * before [execute] is called (see [requiresConfirmation]).
 *
 * Pattern inspired by joungminsung/OpenPhoneUse (MIT License, EdgeGuard).
 */
object FloatingActionExecutor {
  const val KIND_TAP = "tap"
  const val KIND_TYPE_TEXT = "type_text"
  const val KIND_SCROLL = "scroll"
  const val KIND_BACK = "back"
  const val KIND_HOME = "home"
  const val KIND_OPEN_APP = "open_app"

  val SUPPORTED_KINDS = setOf(
    KIND_TAP,
    KIND_TYPE_TEXT,
    KIND_SCROLL,
    KIND_BACK,
    KIND_HOME,
    KIND_OPEN_APP,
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
    if (kind == KIND_OPEN_APP) {
      val target = args.optString("packageName", "").lowercase()
      return isSensitivePackage(target)
    }
    if (kind == KIND_TYPE_TEXT) {
      // Typing itself is not destructive; a following tap on Send is confirmed.
      return isSensitivePackage(packageName.orEmpty())
    }
    val label = elementLabel.orEmpty()
    if (label.isNotEmpty() && SENSITIVE_LABEL.containsMatchIn(label)) {
      return true
    }
    return isSensitivePackage(packageName.orEmpty())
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
      else -> "the screen"
    }
    return "Confirm: $kind on $target?"
  }

  /** Run one action. Caller must confirm sensitive actions first. */
  fun execute(
    service: FloatingAssistantAccessibilityService,
    kind: String,
    args: JSONObject,
  ): String {
    return when (kind.trim().lowercase()) {
      KIND_TAP -> tap(service, args)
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
      else -> "Unsupported action. Allowed: tap, type_text, scroll, back, home, open_app."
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
    val root = service.rootInActiveWindow
      ?: return "No active window to type into."
    val focused = runCatching { service.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) }
      .getOrNull()
    val target = focused ?: return "No text field is focused. Tap one first."
    if (runCatching { target.isPassword }.getOrDefault(false)) {
      // Privacy: never fill password or OTP fields.
      return "Refused: password fields are never filled."
    }
    if (!runCatching { target.isEditable }.getOrDefault(false)) {
      return "The focused field is not a text field."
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
    runCatching { root.recycle() }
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
    val launch = service.packageManager.getLaunchIntentForPackage(target)
      ?: return "That app is not installed."
    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    return try {
      service.startActivity(launch)
      "Done: opened $target."
    } catch (_: Throwable) {
      "Could not open $target."
    }
  }
}
