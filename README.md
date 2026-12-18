# BD Floating Assistant

A standalone Android floating AI assistant built with bare React Native +
TypeScript + Kotlin. It works with **only an API key** (any OpenAI-compatible
endpoint) and keeps the code small enough to copy into
`jerry090900/BD-ai` later. See [MERGE_INTO_BD_AI.md](MERGE_INTO_BD_AI.md).

## What it does

- **DeviG, the visual character**: a circular DeviG avatar is the floating
  bubble, and a half-body DeviG portrait sits at the top of the reply card.
  DeviG has 4 local states: Idle, Thinking, Speaking and a happy/teasing
  reaction after each reply.
- **Provider presets**: pick OpenAI, OpenRouter, Groq, DeepSeek or Custom. The
  Base URL fills in automatically and suggested model chips appear. You can
  still edit the Base URL and Model by hand.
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
- **System prompt / persona** field in Settings. Leave it empty to use the
  default DeviG persona: teasing, playful, helpful and English only.
- **Long-press the bubble** for quick actions: New chat, Speak last reply, Stop,
  Settings.
- **Bubble status**: a colored ring + dot shows when the assistant is thinking
  (blue) or speaking (green). The card portrait follows the same states and
  shows a happy teasing face after a reply.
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
5. In **API settings**, pick a **Provider** preset:

   | Preset | Base URL (filled automatically) | Suggested models |
   | --- | --- | --- |
   | OpenAI | `https://api.openai.com/v1` | `gpt-4o-mini`, `gpt-4.1-mini`, `gpt-4o` |
   | OpenRouter | `https://openrouter.ai/api/v1` | `free/kimi-k3`, `google/gemini-2.0-flash-exp:free`, `meta-llama/llama-3.3-70b-instruct:free` |
   | Groq | `https://api.groq.com/openai/v1` | `llama-3.3-70b-versatile`, `llama-3.1-8b-instant`, `mixtral-8x7b-32768` |
   | DeepSeek | `https://api.deepseek.com` | `deepseek-chat`, `deepseek-reasoner` |
   | Custom | (you type it) | (you type it) |

   - Tapping a preset fills **Base URL** and selects the first suggested model.
     Tap any **Recommended models** chip to switch models, or type your own.
   - Choose **Custom** to keep the free text fields. It works with any
     OpenAI-compatible Base URL, for example Together
     (`https://api.together.xyz/v1`), Fireworks
     (`https://api.fireworks.ai/inference/v1`), a full `.../chat/completions`
     URL, or a local server (`http://192.168.x.x:8080/v1`).
   - **API key**: paste your provider key. Local/private-network servers may
     leave it empty. The key stays encrypted on the phone.
   - **Model**: the model name, or pick a suggested chip.
6. Optional: add a **system prompt / persona** (leave empty for DeviG's default
   personality), save up to 3 favorite models, add notes.
7. Tap **Save settings**, then **Test connection**. The banner at the top shows
   the status: `API ready` → `Testing…` → `Connected`, or `Invalid key` if the
   provider rejected the key. On success you also see
   `Connected. Model replied: "OK"`.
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

### Provider presets and connection test
1. Open the app and look at the banner under the title.
2. In **API settings**, tap a provider preset (for example **Groq**). The Base
   URL changes to `https://api.groq.com/openai/v1` and model chips appear.
3. Tap a recommended model chip, paste your API key, and tap **Save settings**.
4. Tap **Test connection**. The banner shows `Testing…`, then `Connected`
   with the model's `OK` reply. A wrong key shows `Invalid key` and the
   provider's message. A slow or wrong Base URL shows a clear timeout or
   network error after about 25 seconds.
5. Edit the Base URL by hand to any other address: the preset chip switches to
   **Custom** automatically.

### DeviG character states
- The floating bubble shows DeviG's circular avatar. It is still draggable,
  snaps to edges and can be dropped on the dismiss target.
- Open the card: the DeviG portrait is at the top left.
- `Idle` = waiting. `Thinking…` when you send a question (bubble ring turns
  blue). `Speaking…` while Android TTS plays a reply (ring turns green).
  `Teasing you` = happy reaction shown for about 2.5 seconds after a reply.

### Setting up DeviG images
DeviG uses 5 local PNG files in
`android/app/src/main/res/drawable-nodpi/`:
- `devig_avatar.png` — square avatar for the circular bubble (160×160 or
  larger).
- `devig_idle.png` — card portrait, idle state (3:4, 160×215 or larger).
- `devig_thinking.png` — thinking state.
- `devig_speaking.png` — speaking state.
- `devig_happy.png` — happy/teasing reaction.

To change the art, replace these files with your own PNGs and keep the same
names. Use the same aspect ratios (square for the avatar, 3:4 for the card
portrait) so the circular crop and card picture look right. No code changes
are needed. To rename them, edit `FloatingAssistantDeviG.kt`. If a file is
missing, the bubble falls back to a plain circle with `BD` and the card shows
no portrait.

### Errors you may see
- `Invalid API key or access denied … Provider said: …` → check the key for the
  selected provider in Settings.
- `Endpoint or model not found (404)` → check Base URL and model name.
- `Rate limit or quota reached (429)` → wait or check provider credits.
- `Network error` → check connection and Base URL.
- `No reply from the provider after 25 seconds` → Base URL is slow or wrong.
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
  - `providers.ts` — OpenAI / OpenRouter / Groq / DeepSeek / Custom presets
    and Base URL matching.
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
  - `FloatingAssistantDeviG.kt` — DeviG states, drawable lookup and a tiny
    bitmap cache for the bubble avatar and card portrait.
  - `FloatingAssistantEvents.kt`, `FloatingAssistantPalette.kt`,
    `FloatingAssistantGeometry.kt`, `FloatingAssistantPackage.kt`.
- `android/app/src/main/res/drawable-nodpi/` — DeviG PNG images
  (`devig_avatar.png`, `devig_idle.png`, `devig_thinking.png`,
  `devig_speaking.png`, `devig_happy.png`).
- `__tests__/floating/` — Jest tests for the API client, SSE parser, transport,
  settings, provider presets, mock adapter, playback clock and theme contrast.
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
