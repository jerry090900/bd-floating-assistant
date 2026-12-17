# BD Floating Assistant

A standalone Android floating AI assistant built with bare React Native +
TypeScript + Kotlin. It works with **only an API key** (any OpenAI-compatible
endpoint) and keeps the code small enough to copy into
`jerry090900/BD-ai` later. See [MERGE_INTO_BD_AI.md](MERGE_INTO_BD_AI.md).

## What it does

- **Real AI replies** from any OpenAI-compatible `/chat/completions` endpoint:
  OpenAI, Groq, OpenRouter, DeepSeek, Together, Fireworks, a local server, etc.
- **Streaming replies** (server-sent events) shown as the model writes them, with
  a **Stop** button to cancel mid-reply. You can also turn streaming off in
  Settings (the app then shows the full reply when it is ready).
- **Conversation history**: the last 20 user/assistant messages are kept in
  memory and saved on the phone, so follow-up questions work.
- **New Chat** in the card, the long-press menu, the notification and the app.
- **Android system Text-to-Speech** (Play / Pause row + `m:ss / m:ss` timer and
  progress bar) — no Kokoro needed yet.
- **Android system Speech-to-Text** (Mic chip) for voice input. It sends the
  recognised text as your question.
- **Copy reply**, **Share reply**, **Paste clipboard** as a question, clickable
  **links** in replies, and **Open App**.
- **Remember this** notes that stay on the phone and are added to the system
  prompt as extra context. You can also add/remove notes in the app.
- **Quick model switcher**: save up to 3 favorite models; tap the model chip in
  the card (or long-press the bubble → Settings) to cycle fast.
- **System prompt / persona** field in Settings.
- **Long-press the bubble** for quick actions: New chat, Speak last reply, Stop,
  Settings.
- **Bubble status**: a colored ring + dot shows when the assistant is thinking
  (blue) or speaking (green).
- **Notification actions**: Stop reply, New chat, Close.
- **Dark / Light theme** with explicit text colors (WCAG AA contrast).
- **Encrypted storage**: API key, settings, notes and history are encrypted with
  an AES-256-GCM key in the Android Keystore (no extra libraries).

## First-time setup (on the phone)

1. Open the app.
2. Tap **Permission → Display over other apps → Allow** for BD Floating
   Assistant.
3. Tap **Notifications → Allow** (recommended, for the ongoing notification).
4. Tap **Microphone → Allow** (needed only for the Mic button).
5. In **API settings**, enter:
   - **Base URL**: the part before `/chat/completions`, for example:
     - OpenAI: `https://api.openai.com/v1`
     - Groq: `https://api.groq.com/openai/v1`
     - OpenRouter: `https://openrouter.ai/api/v1`
     - DeepSeek: `https://api.deepseek.com/v1`
     - Together: `https://api.together.xyz/v1`
     - Fireworks: `https://api.fireworks.ai/inference/v1`
     - Local server (same Wi-Fi): `http://192.168.x.x:8080/v1`
     (A full `.../chat/completions` URL also works.)
   - **API key**: your provider key. Local/private-network servers may leave it
     empty.
   - **Model**: the model name, for example `gpt-4o-mini`,
     `llama-3.3-70b-versatile`, or a full OpenRouter name like
     `openai/gpt-4o-mini`.
6. Optional: add a **system prompt / persona**, save favorite models, add notes.
7. Tap **Save settings**, then **Test connection**. You should see
   `Connection OK. Model replied: "OK"`.
8. Tap **Start Floating Bubble**.

HTTPS is recommended. Cleartext HTTP is enabled only so LAN/local servers work;
over HTTP your API key is sent unencrypted.

## Testing the assistant

### Chat + streaming
1. Tap the bubble to open the card.
2. Type a question and tap **Send**.
3. While the reply is streaming, the card shows the partial answer and the
   **Send** button becomes **Stop**. Tap **Stop** to cancel; any partial text is
   kept. The bubble ring turns blue while thinking, green while speaking.
4. Ask a follow-up question — the model gets the last 20 messages as context.
5. Tap **New** (or long-press the bubble → New chat) to clear the conversation.

### Errors you may see
- `Invalid API key or access denied` → check the key in Settings.
- `Endpoint or model not found (404)` → check Base URL and model name.
- `Rate limit or quota reached (429)` → wait or check provider credits.
- `Network error` → check connection and Base URL.
- `The model returned an empty reply` → try again or change the model.
- `Add your API key in the app Settings` → save settings first.

### Copy, Share, links, clipboard
- **Copy** copies the last reply (a confirmation line appears in the card).
- **Share** opens the Android share sheet with the last reply.
- Tap any `https://…` or `www.…` link in a reply to open it in the browser.
- **Paste** uses the clipboard as your next question. Android 10+ blocks
  background clipboard reads, so if the card says "Clipboard is empty or blocked
  by Android", open the app first, then try again.

### System TTS
- After a reply, tap **Play**. The phone speaks the last reply with Android's
  text-to-speech engine. The timer and progress bar move with playback; tap
  **Pause** to stop.
- If you hear nothing, check Android **Settings → Accessibility →
  Text-to-speech**: choose an engine/language and install voice data.

### Voice input (System STT)
- Allow **Microphone** in the app first.
- Tap **Mic** in the card, speak, and wait. The card shows "Listening…" and
  partial words; the final text is sent as your question.
- Tap **Stop mic** to cancel. Voice input needs a speech recognition service
  (Google app / Android speech services) and usually a network connection.

### Notes and "Remember"
- Tap **Remember** in the card to save the last question + reply as a note.
- Notes are listed in the app under **Remembered notes**; you can add or remove
  them. They are sent to the model as "Things the user asked you to remember".
- Tap **New Chat** in the app to clear the saved conversation.

### Quick actions
- **Long-press the bubble** (about half a second): New chat, Speak last reply,
  Stop, Settings. Tap outside the menu to close it.
- **Notification**: Stop reply, New chat, Close.
- **Tap the model chip** in the card to cycle through saved favorite models.

## Folder map

- `src/floating/`
  - `types.ts` — host adapter contract, history/note/bubble types.
  - `settings.ts` — settings model, URL normalization, favorites, validation.
  - `errors.ts` — friendly error messages and HTTP status classification.
  - `sse.ts` — incremental SSE parser + OpenAI response extraction.
  - `transport.ts` — chat transport interface, native streaming transport,
    fetch fallback.
  - `apiClient.ts` — request building, streaming `sendChat`, `testConnection`,
    system prompt + notes composition, history trimming.
  - `nativeAdapter.ts` — real adapter: API chat + Android TTS.
  - `hostController.ts` — connects overlay events to the adapter, keeps history,
    handles stop / new chat / paste / remember / model cycle.
  - `floatingStore.ts` — Zustand store (settings, notes, messages, status).
  - `storage.ts` — encrypted load/save for settings, notes and history.
  - `bridge.ts` — typed wrapper around the Kotlin module and event names.
  - `mockAdapter.ts`, `playbackClock.ts`, `tokens.ts` — mock + helpers + theme.
- `android/app/src/main/java/com/bdfloating/floating/`
  - `FloatingAssistantService.kt` — foreground service, overlay windows,
    transcript, notification, TTS/voice wiring, quick menu.
  - `OverlayAssistantCardView.kt` — card UI (reply, input, chips, links).
  - `OverlayBubbleView.kt` — draggable bubble, long press, status ring/dot.
  - `OverlayQuickMenuView.kt`, `OverlayDismissTargetView.kt` — quick menu and
    drag-to-dismiss target.
  - `FloatingAssistantModule.kt` — React Native bridge (overlay, TTS, STT,
    streaming, secure storage, clipboard, permissions).
  - `FloatingAssistantNetworkClient.kt` — HttpURLConnection streaming client.
  - `FloatingAssistantSecureStore.kt` — Android Keystore AES-GCM store.
  - `FloatingAssistantTts.kt`, `FloatingAssistantVoiceInput.kt` — system TTS
    and speech recognition helpers.
  - `FloatingAssistantEvents.kt`, `FloatingAssistantPalette.kt`,
    `FloatingAssistantGeometry.kt`, `FloatingAssistantPackage.kt`.
- `__tests__/floating/` — Jest tests for the API client, SSE parser, transport,
  settings, mock adapter, playback clock and theme contrast.
- `.github/workflows/build-apk.yml` — cloud build of an installable arm64-v8a
  APK (debug-signed release build with the JS bundle inside).

## Android OS safety

- Permissions: `INTERNET`, `SYSTEM_ALERT_WINDOW`, `POST_NOTIFICATIONS`,
  `RECORD_AUDIO`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_SPECIAL_USE`.
- Service is `android:exported="false"`, `foregroundServiceType="specialUse"`,
  with `PROPERTY_SPECIAL_USE_FGS_SUBTYPE`.
- `ServiceCompat.startForeground(...)` uses
  `FOREGROUND_SERVICE_TYPE_SPECIAL_USE` on API 34+.
- Started from the visible Activity only. Notification and microphone runtime
  permissions are requested from the visible Activity.
- Native libraries are packaged uncompressed (`useLegacyPackaging = false`)
  for 16 KB page devices.
- All views, listeners, speech recognizer, TTS engine, handlers and network
  calls are released in `onDestroy()` / `invalidate()`.

## Getting the APK on your phone

1. Push to `main` or open **Actions → Build Android APK → Run workflow**.
2. Wait for the green check, then open the run and scroll to **Artifacts**.
3. Tap **bd-floating-assistant-apk** to download the zip, unzip it, and open the
   `.apk` to install. Allow "install unknown apps" for Chrome if Android asks.

## Local JS checks

```bash
npm install
npm run typecheck
npm run lint
npm test
```

## Current limits

- Replies are shown as plain text (Markdown is not rendered).
- TTS Pause stops speech; Play starts from the beginning.
- History is kept to the last 20 messages and cleared on Close / New Chat.
- The APK is arm64-v8a only and signed with the debug key (sideload use only).
