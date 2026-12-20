package com.bdfloating.floating

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.Locale
import kotlin.math.max

/**
 * Android system TextToSpeech wrapper with simple progress reporting.
 *
 * Progress is time based: ~420 ms per word, clamped between 2 and 300 seconds.
 * The final tick is sent on done/stop so the overlay timer always lands cleanly.
 */
internal class FloatingAssistantTts(
  context: Context,
  private val events: Events,
) {
  interface Events {
    fun onProgress(
      requestId: String,
      elapsedSec: Double,
      durationSec: Double,
      playing: Boolean,
    )
    fun onDone(requestId: String)
    fun onError(requestId: String, message: String)
  }

  private data class Pending(
    val requestId: String,
    val text: String,
    val durationSec: Double,
    var startedAt: Long = 0L,
  )

  private val handler = Handler(Looper.getMainLooper())
  private val readyLock = Any()
  private var ready = false
  private var failed = false
  private var pending: Pending? = null
  private var current: Pending? = null
  private var ticker: Runnable? = null
  private var tts: TextToSpeech? = null

  init {
    try {
      tts = TextToSpeech(context.applicationContext) { status ->
        handler.post { onInit(status) }
      }
    } catch (_: Throwable) {
      failed = true
      tts = null
    }
  }

  fun isSpeaking(): Boolean = current != null

  private fun onInit(status: Int) {
    val engine = tts
    if (status != TextToSpeech.SUCCESS || engine == null) {
      failed = true
      failAll("Text-to-speech is not available on this device.")
      return
    }
    val localeResult = engine.setLanguage(Locale.getDefault())
    if (
      localeResult == TextToSpeech.LANG_MISSING_DATA ||
      localeResult == TextToSpeech.LANG_NOT_SUPPORTED
    ) {
      val fallback = engine.setLanguage(Locale.US)
      if (
        fallback == TextToSpeech.LANG_MISSING_DATA ||
        fallback == TextToSpeech.LANG_NOT_SUPPORTED
      ) {
        failed = true
        failAll(
          "No text-to-speech voice is installed. Install a voice in Android Settings > Accessibility > Text-to-speech.",
        )
        return
      }
    }
    engine.setSpeechRate(1.0f)
    engine.setPitch(1.0f)
    engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
      override fun onStart(utteranceId: String?) {
        // The ticker starts right after speak() so progress is smooth.
      }

      override fun onDone(utteranceId: String?) {
        handler.post { finish(utteranceId) }
      }

      override fun onStop(utteranceId: String?, interrupted: Boolean) {
        handler.post { finish(utteranceId) }
      }

      @Deprecated("Deprecated in Java")
      override fun onError(utteranceId: String?) {
        handler.post { fail(utteranceId, "Text-to-speech failed.") }
      }

      override fun onError(utteranceId: String?, errorCode: Int) {
        handler.post {
          fail(utteranceId, "Text-to-speech failed ($errorCode).")
        }
      }
    })
    synchronized(readyLock) { ready = true }
    pending?.let { queued ->
      pending = null
      speak(queued.requestId, queued.text)
    }
  }

  private fun failAll(message: String) {
    val queued = pending
    pending = null
    if (queued != null) {
      events.onError(queued.requestId, message)
    }
    current?.let { active ->
      current = null
      stopTicker()
      events.onError(active.requestId, message)
    }
  }

  fun speak(requestId: String, text: String) {
    stopTicker()
    current = null
    pending = null
    if (failed) {
      events.onError(requestId, "Text-to-speech is not available on this device.")
      return
    }
    // Strip Markdown first, so TTS never says "asterisk asterisk" or
    // "backquote". Same rules as src/floating/ttsText.ts.
    val clean = stripMarkdownForSpeech(text).trim()
    if (clean.isEmpty()) {
      events.onError(requestId, "Nothing to speak.")
      return
    }
    val trimmedText = if (clean.length > 4000) clean.substring(0, 4000) else clean
    val next = Pending(
      requestId = requestId,
      text = trimmedText,
      durationSec = estimateDurationSec(trimmedText),
    )
    val isReady = synchronized(readyLock) { ready }
    if (!isReady) {
      pending = next
      return
    }
    val engine = tts
    if (engine == null) {
      events.onError(requestId, "Text-to-speech is not available on this device.")
      return
    }
    current = next
    val result = try {
      engine.speak(trimmedText, TextToSpeech.QUEUE_FLUSH, null, requestId)
    } catch (_: Throwable) {
      TextToSpeech.ERROR
    }
    if (result != TextToSpeech.SUCCESS) {
      current = null
      events.onError(requestId, "Text-to-speech could not start.")
      return
    }
    startTicker(next)
  }

  fun stop() {
    stopTicker()
    pending = null
    val active = current
    current = null
    runCatching { tts?.stop() }
    if (active != null) {
      events.onProgress(
        active.requestId,
        active.durationSec,
        active.durationSec,
        false,
      )
      events.onDone(active.requestId)
    }
  }

  fun shutdown() {
    stopTicker()
    pending = null
    current = null
    handler.removeCallbacksAndMessages(null)
    runCatching { tts?.stop() }
    runCatching { tts?.shutdown() }
    tts = null
  }

  private fun startTicker(item: Pending) {
    stopTicker()
    item.startedAt = SystemClock.elapsedRealtime()
    events.onProgress(item.requestId, 0.0, item.durationSec, true)
    val runnable = object : Runnable {
      override fun run() {
        val active = current
        if (active == null || active.requestId != item.requestId) {
          return
        }
        val rawElapsed =
          (SystemClock.elapsedRealtime() - active.startedAt) / 1000.0
        val cap = max(0.0, active.durationSec - 0.01)
        val elapsed = rawElapsed.coerceIn(0.0, cap)
        events.onProgress(active.requestId, elapsed, active.durationSec, true)
        handler.postDelayed(this, 150)
      }
    }
    ticker = runnable
    handler.postDelayed(runnable, 150)
  }

  private fun stopTicker() {
    ticker?.let { handler.removeCallbacks(it) }
    ticker = null
  }

  private fun finish(utteranceId: String?) {
    val active = current ?: return
    if (utteranceId != null && utteranceId != active.requestId) {
      return
    }
    current = null
    stopTicker()
    events.onProgress(
      active.requestId,
      active.durationSec,
      active.durationSec,
      false,
    )
    events.onDone(active.requestId)
  }

  private fun fail(utteranceId: String?, message: String) {
    val active = current ?: return
    if (utteranceId != null && utteranceId != active.requestId) {
      return
    }
    current = null
    stopTicker()
    events.onError(active.requestId, message)
  }

  /** Remove Markdown markers and keep plain sentences for the voice. */
  private fun stripMarkdownForSpeech(input: String): String {
    if (input.isBlank()) {
      return ""
    }
    var text = input
    // Fenced code blocks keep the code, lose the fences.
    text = text.replace(Regex("```[a-zA-Z0-9_-]*\\s*\\n?([\\s\\S]*?)```")) { " ${it.groupValues[1]} " }
    text = text.replace(Regex("`([^`\\n]+)`"), "\$1")
    // Images then links.
    text = text.replace(Regex("!\\[([^\\]]*)\\]\\([^)]*\\)"), "\$1")
    text = text.replace(Regex("\\[([^\\]]+)\\]\\([^)]*\\)"), "\$1")
    // Headings and blockquotes.
    text = text.replace(Regex("(?m)^[ \\t]{0,3}#{1,6}[ \\t]+"), "")
    text = text.replace(Regex("(?m)^[ \\t]{0,3}>[ \\t]?"), "")
    // Horizontal rules.
    text = text.replace(Regex("(?m)^[ \\t]{0,3}([-*_])(?:[ \\t]*\\1){2,}[ \\t]*$"), " ")
    // Bold, italic, strikethrough.
    text = text.replace(Regex("\\*\\*\\*([^*]+)\\*\\*\\*"), "$1")
    text = text.replace(Regex("\\*\\*([^*]+)\\*\\*"), "$1")
    text = text.replace(Regex("__([^_]+)__"), "$1")
    text = text.replace(Regex("(^|[\\s(])\\*([^*\\n]+)\\*(?=[\\s).,;:!?]|$)"), "\$1\$2")
    text = text.replace(Regex("(^|[\\s(])_([^_\\n]+)_(?=[\\s).,;:!?]|$)"), "\$1\$2")
    text = text.replace(Regex("~~([^~]+)~~"), "$1")
    // List markers.
    text = text.replace(Regex("(?m)^[ \\t]*[-*+][ \\t]+"), "")
    text = text.replace(Regex("(?m)^[ \\t]*\\d+[.)][ \\t]+"), "")
    // Table pipes read better as commas.
    text = text.replace(Regex("(?m)^[ \\t]*\\|?[ \\t]*:?-{3,}:?[ \\t]*(\\|[ \\t]*:?-{3,}:?[ \\t]*)*\\|?[ \\t]*$"), "")
    text = text.replace(Regex("[ \\t]*\\|[ \\t]*"), ", ")
    // Any leftover single marker.
    text = text.replace(Regex("[*_`#~]+"), " ")
    return text
      .replace(Regex("[ \\t]{2,}"), " ")
      .split("\\n")
      .joinToString("\\n") { it.trim() }
      .replace(Regex("\\n{3,}"), "\\n\\n")
      .trim()
  }

  private fun estimateDurationSec(text: String): Double {
    val words = text.trim().split(Regex("\\s+")).count { it.isNotEmpty() }
    return max(2.0, words * 0.42).coerceAtMost(300.0)
  }
}
