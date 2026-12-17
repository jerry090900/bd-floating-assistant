package com.bdfloating.floating

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import java.util.Locale

/**
 * Android system speech-to-text wrapper (SpeechRecognizer).
 * Must be created and used on the main thread.
 */
internal class FloatingAssistantVoiceInput(private val context: Context) {

  interface Callback {
    fun onPartial(text: String)
    fun onResult(text: String)
    fun onError(message: String)
  }

  private var recognizer: SpeechRecognizer? = null

  fun isAvailable(): Boolean = SpeechRecognizer.isRecognitionAvailable(context)

  fun start(callback: Callback) {
    stop()
    if (!isAvailable()) {
      callback.onError("Speech recognition is not available on this device.")
      return
    }
    val instance = try {
      SpeechRecognizer.createSpeechRecognizer(context)
    } catch (_: Throwable) {
      callback.onError("Could not start voice input.")
      return
    }
    recognizer = instance
    instance.setRecognitionListener(object : RecognitionListener {
      override fun onReadyForSpeech(params: Bundle?) {}
      override fun onBeginningOfSpeech() {}
      override fun onRmsChanged(rmsdB: Float) {}
      override fun onBufferReceived(buffer: ByteArray?) {}
      override fun onEndOfSpeech() {}

      override fun onError(error: Int) {
        if (recognizer !== instance) {
          return
        }
        cleanup(instance)
        callback.onError(voiceErrorMessage(error))
      }

      override fun onResults(results: Bundle?) {
        if (recognizer !== instance) {
          return
        }
        val text = results
          ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
          ?.firstOrNull()
          ?.trim()
          .orEmpty()
        cleanup(instance)
        if (text.isEmpty()) {
          callback.onError("I did not catch that. Try again.")
        } else {
          callback.onResult(text)
        }
      }

      override fun onPartialResults(partialResults: Bundle?) {
        if (recognizer !== instance) {
          return
        }
        val text = partialResults
          ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
          ?.firstOrNull()
          ?.trim()
          .orEmpty()
        if (text.isNotEmpty()) {
          callback.onPartial(text)
        }
      }

      override fun onEvent(eventType: Int, params: Bundle?) {}
    })

    val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
      putExtra(
        RecognizerIntent.EXTRA_LANGUAGE_MODEL,
        RecognizerIntent.LANGUAGE_MODEL_FREE_FORM,
      )
      putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
      putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
      putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault().toLanguageTag())
      putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.packageName)
    }
    try {
      instance.startListening(intent)
    } catch (_: Throwable) {
      cleanup(instance)
      callback.onError("Could not start voice input.")
    }
  }

  fun stop() {
    val instance = recognizer ?: return
    recognizer = null
    runCatching { instance.stopListening() }
    runCatching { instance.destroy() }
  }

  fun destroy() {
    stop()
  }

  private fun cleanup(instance: SpeechRecognizer) {
    if (recognizer === instance) {
      recognizer = null
    }
    runCatching { instance.destroy() }
  }

  private fun voiceErrorMessage(code: Int): String = when (code) {
    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ->
      "Microphone permission is not granted. Allow Microphone in the app."
    SpeechRecognizer.ERROR_NO_MATCH,
    SpeechRecognizer.ERROR_SPEECH_TIMEOUT,
    -> "I did not catch that. Try again."
    SpeechRecognizer.ERROR_NETWORK,
    SpeechRecognizer.ERROR_NETWORK_TIMEOUT,
    -> "Voice input needs a network connection."
    SpeechRecognizer.ERROR_AUDIO -> "Microphone error. Try again."
    SpeechRecognizer.ERROR_RECOGNIZER_BUSY ->
      "Speech recognizer is busy. Try again."
    SpeechRecognizer.ERROR_SERVER ->
      "Speech recognition server error. Try again."
    else -> "Voice input failed. Try again."
  }
}
