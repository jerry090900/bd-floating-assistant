package com.bdfloating.floating

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityServiceInfo
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.graphics.Rect
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo

/**
 * Optional screen reader. The floating bubble works fully without it.
 *
 * Reads the active window's accessibility tree, compresses it with
 * [FloatingScreenCompressor] and keeps the last compressed elements so
 * [FloatingActionExecutor] can act on a numbered element.
 *
 * Privacy: password fields are skipped, FLAG_SECURE windows return a clean
 * "Screen content protected by app" notice, and nothing is stored or uploaded.
 *
 * Pattern inspired by joungminsung/OpenPhoneUse (MIT License,
 * AccessibilityTreeReader + TreeCompressor).
 */
class FloatingAssistantAccessibilityService : AccessibilityService() {

  @Volatile
  private var lastElements: Map<Int, CompressedScreenElement> = emptyMap()

  @Volatile
  private var lastPackage: String? = null

  override fun onServiceConnected() {
    super.onServiceConnected()
    instance = this
    // Ask for every interactive window, not only the focused one. Without
    // this the reader can end up with the status bar window only.
    serviceInfo?.let { info ->
      info.flags = info.flags or
        AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS or
        AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS
      runCatching { serviceInfo = info }
    }
  }

  override fun onDestroy() {
    if (instance === this) {
      instance = null
    }
    lastElements = emptyMap()
    super.onDestroy()
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent?) {
    // Read on demand only (Read screen chip / actions). Never capture silently.
  }

  override fun onInterrupt() {
    // No continuous feedback or audio.
  }

  fun lastElements(): Map<Int, CompressedScreenElement> = lastElements

  fun lastPackageName(): String? = lastPackage

  /** Read and compress the active app window. Safe to call on the main thread. */
  fun readScreen(): CompressedScreen {
    val metrics = resources.displayMetrics
    val width = metrics.widthPixels.coerceAtLeast(1)
    val height = metrics.heightPixels.coerceAtLeast(1)
    var keyboardVisible = false
    var active: AccessibilityWindowInfo? = null
    var root: AccessibilityNodeInfo? = null

    // Top-to-bottom order: the top window is the one the user sees. Skip the
    // keyboard, our own overlay and the system UI (status bar clock/battery),
    // so "Read screen" returns the real app window instead of the clock.
    val windowList = runCatching { windows }.getOrNull().orEmpty()
      .sortedByDescending { runCatching { it.layer }.getOrDefault(0) }
    for (window in windowList) {
      if (window.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD) {
        keyboardVisible = true
        continue
      }
      if (window.type == AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY) {
        continue
      }
      val windowRoot = runCatching { window.root }.getOrNull() ?: continue
      val pkg = windowRoot.packageName?.toString()
      if (pkg == packageName || isSystemChrome(pkg)) {
        continue
      }
      // Prefer the active app window, otherwise the topmost readable one.
      if (window.isActive || active == null) {
        active = window
        root = windowRoot
        if (window.isActive) {
          break
        }
      }
    }
    if (root == null) {
      val fallback = runCatching { rootInActiveWindow }.getOrNull()
      val fallbackPackage = fallback?.packageName?.toString()
      if (
        fallback != null &&
        fallbackPackage != packageName &&
        !isSystemChrome(fallbackPackage)
      ) {
        root = fallback
      }
    }
    val appRoot = root
    if (appRoot == null) {
      // Window blocked capture (FLAG_SECURE) or returned nothing.
      lastElements = emptyMap()
      lastPackage = null
      return CompressedScreen(
        FloatingScreenCompressor.PROTECTED_TEXT,
        emptyMap(),
        truncated = false,
        blocked = true,
      )
    }

    val packageName = appRoot.packageName?.toString()
      ?: active?.root?.packageName?.toString()
    var budget = MAX_NODES
    val nodes = ArrayList<ScreenNode>()
    for (i in 0 until appRoot.childCount) {
      val child = runCatching { appRoot.getChild(i) }.getOrNull() ?: continue
      convert(child, 0, budget)?.let {
        nodes.add(it)
        budget -= countNodes(it)
      }
      if (budget <= 0) {
        break
      }
    }
    if (nodes.isEmpty()) {
      // A protected window can expose a root with no readable children.
      val ownText = appRoot.text?.toString()?.trim().orEmpty()
      val ownDesc = appRoot.contentDescription?.toString()?.trim().orEmpty()
      if (ownText.isEmpty() && ownDesc.isEmpty() && appRoot.childCount == 0) {
        lastElements = emptyMap()
        lastPackage = null
        return CompressedScreen(
          FloatingScreenCompressor.PROTECTED_TEXT,
          emptyMap(),
          truncated = false,
          blocked = true,
        )
      }
      convert(appRoot, 0, budget)?.let { nodes.add(it) }
    }

    val compressed = FloatingScreenCompressor.compress(
      packageName = packageName,
      nodes = nodes,
      displayWidth = width,
      displayHeight = height,
      keyboardVisible = keyboardVisible,
    )
    lastElements = compressed.elements
    lastPackage = packageName
    return compressed
  }

  /** System UI windows only add the clock, battery and notification icons. */
  private fun isSystemChrome(pkg: String?): Boolean {
    val clean = pkg?.trim()?.lowercase().orEmpty()
    if (clean.isEmpty()) {
      return true
    }
    return clean == "com.android.systemui" ||
      clean == "android" ||
      clean == "com.android.permissioncontroller" ||
      clean.startsWith("com.android.launcher")
  }

  private fun countNodes(node: ScreenNode): Int {
    var total = 1
    for (child in node.children) {
      total += countNodes(child)
    }
    return total
  }

  private fun convert(
    node: AccessibilityNodeInfo,
    depth: Int,
    budget: Int,
  ): ScreenNode? {
    if (depth > MAX_DEPTH || budget <= 0) {
      runCatching { node.recycle() }
      return null
    }
    // Skip hidden and decorative subtrees: they cost time and add no text.
    if (!runCatching { node.isVisibleToUser }.getOrDefault(true)) {
      runCatching { node.recycle() }
      return null
    }
    val rect = Rect()
    node.getBoundsInScreen(rect)
    val bounds = ScreenBounds(rect.left, rect.top, rect.right, rect.bottom)
    val password = runCatching { node.isPassword }.getOrDefault(false)
    // Privacy: never read or keep the text of a password field.
    if (password) {
      runCatching { node.recycle() }
      return null
    }
    val className = node.className?.toString()
    val clickable = runCatching { node.isClickable }.getOrDefault(false)
    val editable = runCatching { node.isEditable }.getOrDefault(false)
    val scrollable = runCatching { node.isScrollable }.getOrDefault(false)
    var moreBefore = false
    var moreAfter = false
    if (scrollable) {
      val actions = runCatching { node.actionList }.getOrNull().orEmpty()
      moreBefore = actions.any {
        it.id == AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
      }
      moreAfter = actions.any {
        it.id == AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
      }
    }
    val children = ArrayList<ScreenNode>()
    if (depth < MAX_DEPTH && budget > 1) {
      var remaining = budget - 1
      for (i in 0 until node.childCount) {
        if (remaining <= 0) {
          break
        }
        val child = runCatching { node.getChild(i) }.getOrNull() ?: continue
        val converted = convert(child, depth + 1, remaining)
        if (converted != null) {
          children.add(converted)
          remaining -= countNodes(converted)
        }
      }
    }
    val result = ScreenNode(
      className = className,
      text = node.text?.toString(),
      contentDescription = node.contentDescription?.toString(),
      hint = runCatching { node.hintText?.toString() }.getOrNull(),
      clickable = clickable,
      editable = editable,
      scrollable = scrollable,
      moreBefore = moreBefore,
      moreAfter = moreAfter,
      horizontal = className?.contains("HorizontalScrollView", ignoreCase = true) == true ||
        className?.contains("ViewPager", ignoreCase = true) == true,
      checkable = runCatching { node.isCheckable }.getOrDefault(false),
      checked = runCatching { node.isChecked }.getOrDefault(false),
      enabled = runCatching { node.isEnabled }.getOrDefault(true),
      focused = runCatching { node.isFocused }.getOrDefault(false),
      selected = runCatching { node.isSelected }.getOrDefault(false),
      password = false,
      bounds = bounds,
      children = children,
    )
    runCatching { node.recycle() }
    return result
  }

  /**
   * First editable, non-password text field in the active window. Used when
   * no field has focus yet, so Rem can tap and type into it. The caller owns
   * the returned node and should recycle it.
   */
  fun findEditableField(): AccessibilityNodeInfo? {
    val root = runCatching { rootInActiveWindow }.getOrNull() ?: return null
    return findEditable(root, 0)
  }

  private fun findEditable(
    node: AccessibilityNodeInfo,
    depth: Int,
  ): AccessibilityNodeInfo? {
    if (depth > MAX_DEPTH) {
      runCatching { node.recycle() }
      return null
    }
    val editable = runCatching { node.isEditable }.getOrDefault(false)
    val password = runCatching { node.isPassword }.getOrDefault(false)
    if (editable && !password) {
      return node
    }
    for (i in 0 until node.childCount) {
      val child = runCatching { node.getChild(i) }.getOrNull() ?: continue
      val found = findEditable(child, depth + 1)
      if (found != null) {
        return found
      }
    }
    runCatching { node.recycle() }
    return null
  }

  /** Single-finger tap gesture. Coordinates must already be edge-guarded. */
  fun tapAt(x: Int, y: Int): Boolean {
    val path = Path().apply { moveTo(x.toFloat(), y.toFloat()) }
    val gesture = GestureDescription.Builder()
      .addStroke(GestureDescription.StrokeDescription(path, 0L, 60L))
      .build()
    return runCatching { dispatchGesture(gesture, null, null) }.getOrDefault(false)
  }

  /** Single-finger swipe gesture between two edge-guarded points. */
  fun swipe(fromX: Int, fromY: Int, toX: Int, toY: Int, durationMs: Long = 260L): Boolean {
    val path = Path().apply {
      moveTo(fromX.toFloat(), fromY.toFloat())
      lineTo(toX.toFloat(), toY.toFloat())
    }
    val gesture = GestureDescription.Builder()
      .addStroke(GestureDescription.StrokeDescription(path, 0L, durationMs))
      .build()
    return runCatching { dispatchGesture(gesture, null, null) }.getOrDefault(false)
  }

  companion object {
    @Volatile
    var instance: FloatingAssistantAccessibilityService? = null
      private set

    const val MAX_DEPTH = 30
    const val MAX_NODES = 1200

    fun isConnected(): Boolean = instance != null
  }
}
