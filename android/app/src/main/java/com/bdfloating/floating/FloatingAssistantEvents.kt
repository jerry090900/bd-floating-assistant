package com.bdfloating.floating

/** Event names shared with TypeScript (src/floating/bridge.ts). */
internal object FloatingAssistantEvents {
  // Native overlay -> JS host
  const val ASK = "FloatingAssistantAsk"
  const val SPEAK = "FloatingAssistantSpeak"
  const val TOGGLE_SPEAK = "FloatingAssistantToggleSpeak"
  const val STOP = "FloatingAssistantStop"
  const val CLOSE = "FloatingAssistantClose"
  const val OPEN_APP = "FloatingAssistantOpenApp"
  const val NEW_CHAT = "FloatingAssistantNewChat"
  const val PASTE = "FloatingAssistantPaste"
  const val CYCLE_MODEL = "FloatingAssistantCycleModel"
  const val REMEMBER = "FloatingAssistantRemember"
  const val TOGGLE_WEB_SEARCH = "FloatingAssistantToggleWebSearch"

  // Network client -> JS transport
  const val STREAM_CHUNK = "FloatingAssistantStreamChunk"
  const val STREAM_DONE = "FloatingAssistantStreamDone"
  const val STREAM_ERROR = "FloatingAssistantStreamError"

  // System TTS -> JS adapter
  const val SPEECH_PROGRESS = "FloatingAssistantSpeechProgress"
  const val SPEECH_DONE = "FloatingAssistantSpeechDone"
  const val SPEECH_ERROR = "FloatingAssistantSpeechError"

  // Voice input -> JS host
  const val VOICE_STATE = "FloatingAssistantVoiceState"
  const val VOICE_RESULT = "FloatingAssistantVoiceResult"
  const val VOICE_ERROR = "FloatingAssistantVoiceError"
}
