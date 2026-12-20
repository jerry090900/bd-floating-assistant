package com.bdfloating.floating

/**
 * Hand-off for Android share sheet text (ACTION_SEND, text/plain).
 *
 * `MainActivity` writes one shared string here; the React Native module reads
 * and clears it. Only one share is kept, and the text is never auto-sent.
 */
object FloatingAssistantShared {
  const val MAX_TEXT = 2000

  @Volatile
  private var pending: String? = null

  fun set(text: String?) {
    val clean = text?.replace("\r\n", "\n")?.trim().orEmpty()
    pending = if (clean.isEmpty()) null else clean.take(MAX_TEXT)
  }

  /** Read the shared text once. A second call returns null. */
  fun consume(): String? {
    val value = pending
    pending = null
    return value
  }
}
