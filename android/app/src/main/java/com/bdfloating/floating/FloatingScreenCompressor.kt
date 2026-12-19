package com.bdfloating.floating

/**
 * Compressed screen tree for the optional screen reader.
 *
 * Ported pattern from joungminsung/OpenPhoneUse (MIT License):
 * AccessibilityTreeReader + TreeCompressor, reduced to a small, dependency-free
 * compressor. The pure TypeScript mirror lives in `src/floating/screenTree.ts`.
 *
 * Output format, one element per line:
 *   [1] Button "Send" clickable (920,2100)
 */
data class ScreenBounds(
  val left: Int,
  val top: Int,
  val right: Int,
  val bottom: Int,
) {
  val isEmpty: Boolean get() = right <= left || bottom <= top
  val width: Int get() = (right - left).coerceAtLeast(0)
  val height: Int get() = (bottom - top).coerceAtLeast(0)
}

data class ScreenNode(
  val className: String? = null,
  val text: String? = null,
  val contentDescription: String? = null,
  val hint: String? = null,
  val clickable: Boolean = false,
  val editable: Boolean = false,
  val scrollable: Boolean = false,
  val moreBefore: Boolean = false,
  val moreAfter: Boolean = false,
  val horizontal: Boolean = false,
  val checkable: Boolean = false,
  val checked: Boolean = false,
  val enabled: Boolean = true,
  val focused: Boolean = false,
  val selected: Boolean = false,
  val password: Boolean = false,
  val bounds: ScreenBounds? = null,
  val children: List<ScreenNode> = emptyList(),
)

data class CompressedScreenElement(
  val index: Int,
  val label: String,
  val centerX: Int,
  val centerY: Int,
  val clickable: Boolean,
  val editable: Boolean,
  val scrollable: Boolean,
)

data class CompressedScreen(
  val text: String,
  val elements: Map<Int, CompressedScreenElement>,
  val truncated: Boolean,
  val blocked: Boolean,
)

object FloatingScreenCompressor {
  const val MAX_CHARS = 6000
  const val MAX_ELEMENTS = 300
  const val PROTECTED_TEXT = "Screen content protected by app"
  private const val MAX_LABEL = 80
  private const val MAX_DEPTH = 60
  private const val MAX_NODES = 3000

  private data class Entry(
    val node: ScreenNode,
    val label: String,
    val centerX: Int,
    val centerY: Int,
  )

  fun compress(
    packageName: String?,
    nodes: List<ScreenNode>,
    displayWidth: Int = 1080,
    displayHeight: Int = 2400,
    keyboardVisible: Boolean = false,
    blocked: Boolean = false,
    maxChars: Int = MAX_CHARS,
    maxElements: Int = MAX_ELEMENTS,
  ): CompressedScreen {
    val width = if (displayWidth > 0) displayWidth else 1080
    val height = if (displayHeight > 0) displayHeight else 2400
    val charLimit = maxChars.coerceAtLeast(80)
    val elementLimit = maxElements.coerceAtLeast(1)
    if (blocked || nodes.isEmpty()) {
      return CompressedScreen(PROTECTED_TEXT, emptyMap(), truncated = false, blocked = true)
    }

    val entries = ArrayList<Entry>()
    val absorbed = java.util.Collections.newSetFromMap(java.util.IdentityHashMap<ScreenNode, Boolean>())
    var budget = MAX_NODES
    lateinit var collect: (ScreenNode, Int) -> Unit

    fun visible(node: ScreenNode): Boolean {
      val b = node.bounds ?: return true
      if (b.isEmpty) return false
      return b.left < width && b.right > 0 && b.top < height && b.bottom > 0
    }

    fun center(node: ScreenNode): Pair<Int, Int> {
      val b = node.bounds ?: return 0 to 0
      val left = b.left.coerceIn(0, (width - 1).coerceAtLeast(0))
      val right = b.right.coerceIn(0, (width - 1).coerceAtLeast(0))
      val top = b.top.coerceIn(0, (height - 1).coerceAtLeast(0))
      val bottom = b.bottom.coerceIn(0, (height - 1).coerceAtLeast(0))
      return ((left + right) / 2) to ((top + bottom) / 2)
    }

    fun ownText(node: ScreenNode): String? =
      node.text?.trim()?.takeIf { it.isNotEmpty() }
        ?: node.contentDescription?.trim()?.takeIf { it.isNotEmpty() }

    fun actionable(node: ScreenNode): Boolean =
      node.clickable || node.editable || node.scrollable || node.checkable || node.password

    fun gather(node: ScreenNode, parts: MutableList<String>, depth: Int) {
      if (depth > MAX_DEPTH || actionable(node)) return
      if (visible(node) && !node.password && node !in absorbed) {
        ownText(node)?.let {
          parts.add(it)
          absorbed.add(node)
        }
      }
      node.children.forEach { gather(it, parts, depth + 1) }
    }

    collect = fun(node: ScreenNode, depth: Int) {
      if (depth > MAX_DEPTH || budget <= 0 || entries.size >= elementLimit + 1) return
      budget -= 1
      // Privacy: password fields are skipped together with their text.
      if (node.password) return
      if (visible(node) && node !in absorbed) {
        val own = ownText(node)
        val (cx, cy) = center(node)
        if (actionable(node)) {
          var label = own ?: node.hint?.trim()?.takeIf { it.isNotEmpty() }
          if (label == null) {
            val parts = ArrayList<String>()
            node.children.forEach { gather(it, parts, depth + 1) }
            label = parts.joinToString(" ")
          }
          val clean = normalize(label).ifEmpty { "(no label)" }
          entries.add(Entry(node, clean, cx, cy))
        } else if (own != null) {
          entries.add(Entry(node, normalize(own), cx, cy))
        }
      }
      node.children.forEach { collect(it, depth + 1) }
    }

    nodes.forEach { collect(it, 0) }

    val shown = entries.take(elementLimit)
    var truncated = entries.size > shown.size
    val lines = ArrayList<String>()
    val header = ArrayList<String>()
    val pkg = packageName?.trim()
    header.add("app: " + if (pkg.isNullOrEmpty()) "unknown" else pkg)
    header.add("screen ${width}x${height}")
    if (keyboardVisible) header.add("keyboard open")
    lines.add(header.joinToString(" | "))

    val elements = LinkedHashMap<Int, CompressedScreenElement>()
    shown.forEachIndexed { idx, entry ->
      val index = idx + 1
      lines.add(formatLine(index, entry))
      elements[index] = CompressedScreenElement(
        index = index,
        label = entry.label,
        centerX = entry.centerX,
        centerY = entry.centerY,
        clickable = entry.node.clickable,
        editable = entry.node.editable,
        scrollable = entry.node.scrollable,
      )
    }
    if (truncated) {
      lines.add("... (${entries.size - shown.size} more elements omitted)")
    }

    var text = lines.joinToString("\n")
    if (text.length > charLimit) {
      truncated = true
      val marker = "\n... (output capped)"
      val budgetChars = (charLimit - marker.length).coerceAtLeast(0)
      text = text.take(budgetChars).trimEnd() + marker
    }
    return CompressedScreen(text, elements, truncated, blocked = false)
  }

  private fun normalize(value: String): String = value.replace(Regex("\\s+"), " ").trim()

  private fun truncateLabel(label: String): String =
    if (label.length > MAX_LABEL) label.take(MAX_LABEL - 1) + "…" else label

  private fun shortClass(name: String?): String =
    name?.substringAfterLast('.')?.takeIf { it.isNotEmpty() } ?: "View"

  private fun formatLine(index: Int, entry: Entry): String {
    val n = entry.node
    val sb = StringBuilder()
    sb.append('[').append(index).append("] ")
      .append(shortClass(n.className))
      .append(" \"").append(truncateLabel(entry.label)).append('"')
    if (n.clickable) sb.append(" clickable")
    if (n.editable) sb.append(" editable")
    if (n.scrollable) {
      sb.append(" scrollable")
      if (n.moreBefore) sb.append(if (n.horizontal) " more-left" else " more-above")
      if (n.moreAfter) sb.append(if (n.horizontal) " more-right" else " more-below")
    }
    if (n.checkable) sb.append(if (n.checked) " checked" else " unchecked")
    if (!n.enabled) sb.append(" disabled")
    if (n.focused) sb.append(" focused")
    if (n.selected) sb.append(" selected")
    sb.append(" (").append(entry.centerX).append(',').append(entry.centerY).append(')')
    return sb.toString()
  }

  /** Prompt block attached when the user taps "Read screen". */
  fun formatScreenContext(compressedText: String): String {
    val clean = compressedText.trim()
    if (clean.isEmpty()) return ""
    return "Screen context (compressed UI tree; password fields are omitted):\n$clean"
  }
}
