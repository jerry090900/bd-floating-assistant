package com.bdfloating.floating

/**
 * Mood tags and mood names shared by the bubble, the card and the service.
 *
 * The model may start a reply with one tag: `[happy]`, `[thinking]`,
 * `[teasing]`, `[surprised]` or `[sleepy]`. The tag changes the pose only and
 * is removed from the shown and spoken text. Mirrors
 * `src/characters/reactionEngine.ts`.
 */
object CharacterMood {

  const val IDLE = "idle"
  const val THINKING = "thinking"
  const val SPEAKING = "speaking"
  const val HAPPY = "happy"
  const val TEASING = "teasing"
  const val SURPRISED = "surprised"
  const val SLEEPY = "sleepy"
  const val ERROR = "error"

  val ALL = listOf(IDLE, THINKING, SPEAKING, HAPPY, TEASING, SURPRISED, SLEEPY, ERROR)

  private val TAG_REGEX = Regex(
    "\\[\\s*(happy|thinking|teasing|surprised|sleepy)\\s*\\]",
    RegexOption.IGNORE_CASE,
  )

  fun normalize(value: String?): String {
    val clean = value?.trim()?.lowercase().orEmpty()
    return if (clean in ALL) clean else IDLE
  }

  /** First mood tag in a reply, or null when the reply has none. */
  fun tagOf(reply: String?): String? {
    val match = TAG_REGEX.find(reply.orEmpty()) ?: return null
    return normalize(match.groupValues[1])
  }

  /** The reply without any mood tag: safe for the card, copy and speech. */
  fun stripTags(text: String?): String =
    text.orEmpty()
      .replace(TAG_REGEX, " ")
      .replace(Regex("[ \\t]{2,}"), " ")
      .replace(Regex("\\n{3,}"), "\n\n")
      .trim()

  /** Status string the card shows for a mood. */
  fun statusLabel(mood: String): String = when (normalize(mood)) {
    THINKING -> "Thinking…"
    SPEAKING -> "Speaking…"
    HAPPY -> "Happy"
    TEASING -> "Teasing"
    SURPRISED -> "Surprised"
    SLEEPY -> "Sleepy"
    ERROR -> "Trouble"
    else -> "Ready"
  }

  /** Pose name the renderers understand. */
  fun poseFor(mood: String): String = when (normalize(mood)) {
    THINKING, HAPPY, SPEAKING, SLEEPY, ERROR -> normalize(mood)
    TEASING -> "teasing"
    SURPRISED -> "surprised"
    else -> IDLE
  }
}
