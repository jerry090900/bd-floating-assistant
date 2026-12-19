package com.bdfloating.floating

/**
 * Notification preview text polish + update throttling.
 *
 * Pattern ported from joungminsung/OpenPhoneUse (MIT License, NotifyText.kt
 * and UpdateThrottle in NotifyRoutes.kt). Replies are Markdown; the shade
 * would show raw `**`, `#`, backticks and link brackets, so previews are
 * converted to clean plain lines first. TypeScript mirror:
 * `src/floating/notifyText.ts`.
 */
object FloatingNotifyText {
  const val BIG_CHARS = 900
  const val LINE_CHARS = 140
  const val TITLE_CHARS = 40

  private val FENCE = Regex("""^\s*(```|~~~).*$""")
  private val RULE = Regex("""^\s*([-*_])(\s*\1){2,}\s*$""")
  private val TABLE_SEPARATOR = Regex("""^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$""")
  private val HEADING = Regex("""^#{1,6}\s+""")
  private val QUOTE = Regex("""^>\s?""")
  private val BULLET = Regex("""^[-*+]\s+""")
  private val IMAGE = Regex("""!\[([^\]]*)]\((?:[^()]|\([^()]*\))*\)""")
  private val LINK = Regex("""\[([^\]]+)]\((?:[^()]|\([^()]*\))*\)""")
  private val BOLD = Regex("""(\*\*|__)(?=\S)(.+?)(?<=\S)\1""")
  private val STRIKE = Regex("""~~(?=\S)(.+?)(?<=\S)~~""")
  private val ITALIC_STAR = Regex("""(?<![\w*])\*(?=\S)(.+?)(?<=\S)\*(?![\w*])""")
  private val ITALIC_UNDERSCORE = Regex("""(?<![\p{L}\p{N}_])_(?=\S)(.+?)(?<=\S)_(?![\p{L}\p{N}_])""")
  private val CODE = Regex("""`([^`]+)`""")
  private val ESCAPE = Regex("""\\([\\`*_{}\[\]()#+\-.!|>~])""")

  /** Markdown as plain notification lines: no emphasis marks, headings or rules. */
  fun plain(markdown: String): String {
    val out = ArrayList<String>()
    var fenced = false
    for (raw in markdown.lines()) {
      if (FENCE.matches(raw)) {
        fenced = !fenced
        continue
      }
      if (fenced) {
        out += raw.trimEnd()
        continue
      }
      val line = raw.trim()
      when {
        line.isEmpty() -> out += ""
        RULE.matches(line) -> out += ""
        line.startsWith("|") && TABLE_SEPARATOR.matches(line) -> continue
        line.startsWith("|") -> out += line.trim('|').split('|')
          .map { inline(it.trim()) }
          .filter { it.isNotEmpty() }
          .joinToString(" · ")
        else -> out += block(line)
      }
    }
    return collapse(out)
  }

  fun stripMarkdown(markdown: String): String = plain(markdown)

  /** The first line with text of [plainText], cut to [LINE_CHARS]. */
  fun firstLine(plainText: String): String =
    clip(
      plainText.lineSequence().map { it.trim() }.firstOrNull { it.isNotEmpty() }.orEmpty(),
      LINE_CHARS,
    )

  /** Markdown reply -> clean first line for the ongoing notification. */
  fun replyPreview(markdown: String): String = firstLine(plain(markdown))

  /** [text] cut to at most [max] characters with "…" when anything was cut. */
  fun clip(text: String, max: Int): String {
    val t = text.trim()
    if (t.length <= max) return t
    val head = t.substring(0, (max - 1).coerceAtLeast(0))
    val cut = maxOf(head.lastIndexOf('\n'), head.lastIndexOf(' '))
    val kept = if (cut >= max * 2 / 3) head.substring(0, cut) else head
    return kept.trimEnd() + "…"
  }

  fun title(title: String?, fallback: String): String {
    val first = title?.let { plain(it).lineSequence().firstOrNull { l -> l.isNotBlank() } }
    return if (first != null) clip(first, TITLE_CHARS) else fallback
  }

  private fun block(line: String): String {
    var t = line.replace(HEADING, "").replace(QUOTE, "")
    if (BULLET.containsMatchIn(t)) t = "• " + t.replace(BULLET, "")
    return inline(t)
  }

  private fun inline(text: String): String {
    val spans = ArrayList<String>()
    var t = CODE.replace(text.replace("\u0000", "")) {
      spans += it.groupValues[1]
      "\u0000${spans.size - 1}\u0000"
    }
    t = t.replace(IMAGE, "$1").replace(LINK, "$1")
    t = t.replace(BOLD, "$2").replace(STRIKE, "$1")
      .replace(ITALIC_STAR, "$1").replace(ITALIC_UNDERSCORE, "$1")
    t = t.replace(ESCAPE, "$1")
    return Regex("\u0000(\\d+)\u0000").replace(t) {
      spans.getOrNull(it.groupValues[1].toIntOrNull() ?: -1) ?: ""
    }.trim()
  }

  private fun collapse(lines: List<String>): String {
    val out = ArrayList<String>()
    for (l in lines) {
      val line = l.trimEnd()
      if (line.isEmpty() && (out.isEmpty() || out.last().isEmpty())) continue
      out += line
    }
    while (out.isNotEmpty() && out.last().isEmpty()) out.removeAt(out.lastIndex)
    return out.joinToString("\n")
  }
}

/**
 * Throttles notification updates: the first post waits [firstDelayMs] from
 * [startedAt], later posts come at most every [intervalMs], and a post equal
 * to the last one is skipped. Times are a monotonic clock in milliseconds.
 */
class UpdateThrottle(
  private val startedAt: Long,
  private val firstDelayMs: Long,
  private val intervalMs: Long,
) {
  private var lastAt: Long? = null
  private var last: Any? = null

  /** How long to wait before posting [content] at [now]; null when unchanged. */
  fun waitFor(content: Any, now: Long): Long? {
    val at = lastAt
    if (at != null && content == last) return null
    val earliest = if (at == null) startedAt + firstDelayMs else at + intervalMs
    return (earliest - now).coerceAtLeast(0)
  }

  fun posted(content: Any, now: Long) {
    lastAt = now
    last = content
  }

  fun cleared() {
    last = null
  }
}
