package com.bdfloating.floating

/**
 * Markdown to readable card text.
 *
 * The model answers in Markdown. The card shows plain text, so raw `**`,
 * `###` and backticks never reach the bubble. `src/floating/replyFormat.ts`
 * holds the same rules for tests.
 *
 * Source chips `[1](https://example.com/a)` become a short `[1] example.com`
 * label that the card makes tappable.
 */
object FloatingReplyFormat {

  data class SourceChip(val label: String, val url: String)

  private val FENCE = Regex("```[a-zA-Z0-9_-]*\\s*\\n?([\\s\\S]*?)```")
  private val INLINE_CODE = Regex("`([^`\\n]+)`")
  private val IMAGE = Regex("!\\[([^\\]]*)\\]\\([^)]*\\)")
  private val SOURCE_CHIP = Regex("\\[(\\d+)]\\(([^)\\s]+)\\)")
  private val LINK = Regex("\\[([^\\]]+)]\\(([^)]*)\\)")
  // Headings may omit the space ("###Title"), and bold may span lines.
  private val HEADING = Regex("^[ \\t]{0,3}#{1,6}[ \\t]*", RegexOption.MULTILINE)
  private val TRAILING_HASHES = Regex("[ \\t]+#{1,6}[ \\t]*$", RegexOption.MULTILINE)
  private val BOLD = Regex("\\*\\*([\\s\\S]+?)\\*\\*")
  private val BOLD_UNDERSCORE = Regex("__([^_]+)__")
  private val ITALIC_STAR = Regex("(^|[\\s(])\\*([^*\\n]+)\\*(?=[\\s).,;:!?]|$)")
  private val ITALIC_UNDERSCORE = Regex("(^|[\\s(])_([^_\\n]+)_(?=[\\s).,;:!?]|$)")
  private val STRIKE = Regex("~~([^~]+)~~")
  private val BULLET = Regex("^[ \\t]*[-*+][ \\t]+", RegexOption.MULTILINE)
  private val QUOTE = Regex("^[ \\t]{0,3}>[ \\t]?", RegexOption.MULTILINE)
  private val LEFTOVER = Regex("[*_`#~]+")
  private val SPACES = Regex("[ \\t]{2,}")
  private val BLANK_LINES = Regex("\\n{3,}")

  /** Short domain for a chip label: no scheme, no `www.`, no path. */
  fun hostOf(url: String): String {
    val trimmed = url.trim()
    if (trimmed.isEmpty()) {
      return ""
    }
    val withoutScheme = trimmed
      .removePrefix("https://")
      .removePrefix("http://")
    val host = withoutScheme.substringBefore('/').substringBefore('?')
    return host.removePrefix("www.")
  }

  /** The `[n] domain` chips found in a reply's source footer. */
  fun sourceChips(input: String): List<SourceChip> {
    val seen = HashSet<String>()
    val chips = ArrayList<SourceChip>()
    for (match in SOURCE_CHIP.findAll(input)) {
      val index = match.groupValues[1]
      val url = match.groupValues[2]
      if (!seen.add(index)) {
        continue
      }
      chips.add(SourceChip("[$index] ${hostOf(url)}", url))
    }
    return chips
  }

  /** Clean Markdown for on-screen display and compact the source chips. */
  fun toDisplay(input: String): String {
    var text = input
    if (text.isBlank()) {
      return ""
    }
    text = SOURCE_CHIP.replace(text) { match ->
      "[${match.groupValues[1]}] ${hostOf(match.groupValues[2])}"
    }
    text = FENCE.replace(text) { match -> "\n${match.groupValues[1]}\n" }
    text = INLINE_CODE.replace(text) { match -> match.groupValues[1] }
    text = IMAGE.replace(text) { match -> match.groupValues[1] }
    text = LINK.replace(text) { match -> match.groupValues[1] }
    text = HEADING.replace(text, "")
    text = TRAILING_HASHES.replace(text, "")
    text = BOLD.replace(text) { match -> match.groupValues[1] }
    text = BOLD_UNDERSCORE.replace(text) { match -> match.groupValues[1] }
    text = ITALIC_STAR.replace(text) { match -> match.groupValues[1] + match.groupValues[2] }
    text = ITALIC_UNDERSCORE.replace(text) { match -> match.groupValues[1] + match.groupValues[2] }
    text = STRIKE.replace(text) { match -> match.groupValues[1] }
    text = BULLET.replace(text, "\u2022 ")
    text = QUOTE.replace(text, "")
    text = LEFTOVER.replace(text, "")
    text = SPACES.replace(text, " ")
    text = BLANK_LINES.replace(text, "\n\n")
    return text
      .split("\n")
      .joinToString("\n") { line -> line.trimEnd() }
      .trim()
  }
}
