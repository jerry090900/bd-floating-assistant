package com.bdfloating.floating

import android.content.Context
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Release-accessible debug log for the native overlay.
 *
 * The bubble, the card and the accessibility service run without JS, so their
 * failures never reach Metro. Every line goes to a 500-entry ring and to
 * `filesDir/floating-debug.log`, redacted first. The file rotates near 500 KB,
 * so a long session keeps the newest lines instead of growing forever.
 *
 * Mirrors the JS side in `src/debug/debugLogger.ts`.
 */
object FloatingDebugLog {
  const val FILE_NAME = "floating-debug.log"
  const val MAX_FILE_BYTES = 500L * 1024L
  const val MAX_RING_ENTRIES = 500

  private val lock = Any()
  private val ring = ArrayDeque<String>()
  private var logFile: File? = null

  /** JS event sink. Set only while the React Native module is alive. */
  @Volatile
  var sink: ((String) -> Unit)? = null

  fun init(context: Context) {
    synchronized(lock) {
      logFile = File(context.filesDir, FILE_NAME)
    }
  }

  /** Append one tagged line. Safe from any thread. */
  fun log(tag: String, message: String) {
    val cleanTag = normalizeTag(tag)
    store("${stamp()} $cleanTag ${redact(message)}", notifyJs = true)
  }

  /**
   * Store an already formatted `HH:MM:SS [TAG] message` line from JS. The line
   * is redacted again, and it is not echoed back to JS.
   */
  fun appendRaw(line: String) {
    val clean = redact(line).trim()
    if (clean.isEmpty()) {
      return
    }
    store(clean, notifyJs = false)
  }

  private fun store(line: String, notifyJs: Boolean) {
    synchronized(lock) {
      ring.addLast(line)
      while (ring.size > MAX_RING_ENTRIES) {
        ring.removeFirst()
      }
    }
    appendToFile(line)
    if (notifyJs) {
      runCatching { sink?.invoke(line) }
    }
  }

  /** Newest buffered lines, oldest first. */
  fun lines(): List<String> = synchronized(lock) { ring.toList() }

  fun logFile(): File? = synchronized(lock) { logFile }

  fun readText(): String = synchronized(lock) {
    val file = logFile ?: return ""
    runCatching { if (file.isFile) file.readText() else "" }.getOrDefault("")
  }

  /** Clear the ring and empty the log file. */
  fun clear() {
    synchronized(lock) {
      ring.clear()
      runCatching {
        logFile?.let { if (it.isFile) it.writeText("") }
      }
    }
  }

  private fun normalizeTag(raw: String): String {
    val upper = raw.trim().uppercase(Locale.US)
    val bracketed = if (upper.startsWith("[") && upper.endsWith("]")) upper else "[$upper]"
    return if (TAGS.contains(bracketed)) bracketed else "[DIAG]"
  }

  private fun stamp(): String =
    runCatching { SimpleDateFormat("HH:mm:ss", Locale.US).format(Date()) }
      .getOrDefault("--:--:--")

  private fun appendToFile(line: String) {
    synchronized(lock) {
      val file = logFile ?: return
      runCatching {
        if (file.isFile && file.length() > MAX_FILE_BYTES) {
          // Keep the newest half, cut at a line start so no line is broken.
          val kept = file.readText().takeLast((MAX_FILE_BYTES / 2L).toInt())
          val cut = kept.indexOf('\n')
          file.writeText(if (cut >= 0) kept.substring(cut + 1) else kept)
        }
        file.appendText(line + "\n")
      }
    }
  }

  /** Mask credentials so a shared log never leaks a key. */
  fun redact(text: String): String {
    var clean = text
    clean = AUTHORIZATION_JSON.replace(clean) { match ->
      "${match.groupValues[1]}[redacted]${match.groupValues[3]}"
    }
    clean = AUTHORIZATION_HEADER.replace(clean) { match ->
      "${match.groupValues[1]}[redacted]"
    }
    clean = BEARER.replace(clean) { match -> "${match.groupValues[1]} [redacted]" }
    clean = SK_KEY.replace(clean, "sk-[redacted]")
    clean = API_KEY.replace(clean) { match ->
      "${match.groupValues[1]}${match.groupValues[2]}[redacted]"
    }
    clean = TOKEN.replace(clean) { match ->
      "${match.groupValues[1]}${match.groupValues[2]}[redacted]"
    }
    return clean
  }

  private val TAGS = setOf(
    "[BOOT]",
    "[PACK]",
    "[OVERLAY]",
    "[MODEL]",
    "[WEB]",
    "[AGENT]",
    "[ERR]",
    "[DIAG]",
  )

  private val AUTHORIZATION_JSON =
    Regex("(\"authorization\"\\s*:\\s*\")([^\"]*)(\")", RegexOption.IGNORE_CASE)
  private val AUTHORIZATION_HEADER =
    Regex("\\b(authorization\\s*:\\s*)[^\\r\\n]+", RegexOption.IGNORE_CASE)
  private val BEARER =
    Regex("\\b(bearer)\\s+[A-Za-z0-9\\-._~+/]{4,}=*", RegexOption.IGNORE_CASE)
  private val SK_KEY = Regex("\\bsk-[A-Za-z0-9_-]{3,}")
  private val API_KEY =
    Regex("\\b(api[_-]?key)(\\s*[=:]\\s*)[^\\s,;&\"'}]+", RegexOption.IGNORE_CASE)
  private val TOKEN =
    Regex("\\b(token)(\\s*[=:]\\s*)[^\\s,;&\"'}]+", RegexOption.IGNORE_CASE)
}
