# BD Floating Assistant

A standalone Android floating AI assistant built with bare React Native +
TypeScript + Kotlin. It works with many API providers (saved as profiles), loads
the full model list automatically, and keeps the code small enough to copy into
`jerry090900/BD-ai` later. See [MERGE_INTO_BD_AI.md](MERGE_INTO_BD_AI.md).

## What it does

- **Neutral default assistant**: the public app ships no character artwork.
  The floating bubble is a crisp, theme-aware `BD` circular badge, and the card
  header shows `BD Assistant` plus a clean status label: `Ready`,
  `Reading screen…`, `Thinking…` or `Speaking…`. You can pick a private custom
  bubble image on the phone (downsampled to about 128×128 px, stored only in
  private app storage) and reset it to the `BD` icon at any time.
- **Optional local persona**: leave the prompt empty for the neutral default
  (`You are BD Assistant, a helpful, concise, and reliable AI assistant.`) or
  write your own. A persona stays on the phone, is never sent in a provider
  config export, and can be saved/restored as a local persona backup file.
- **Multiple provider profiles**: save OpenAI, OpenRouter, Google Gemini,
  Anthropic, Groq, DeepSeek, Mistral, Cerebras, Ollama (Local / PC), LM Studio
  (Local / PC) or Custom. Add, edit, duplicate, rename, delete and switch
  profiles. A profile keeps its own Base URL, protocol, model, headers, timeout,
  reasoning effort, cached models and API key (stored encrypted by profile id).
- **Backup provider**: mark any profile as Backup. It automatically takes over
  when the active provider fails with a network error, timeout, HTTP 429 or
  5xx. A bad API key (401/403) does not switch providers.
- **Automatic model loading**: after you enter a Base URL and API key (or a
  keyless local URL), the app waits ~700 ms and loads every model from the
  endpoint. A newer request cancels the old one, and stale answers are ignored.
  Models are cached per profile so switching profiles shows the list instantly.
- **Searchable model picker**: search hundreds of models (`free`, `flash`,
  `claude`, `llama`, `gpt`, `gemini`), filter by All / Free / Favorites /
  Recent, see badges (context length like `128k` / `1M`, `FREE`, `VISION`), and
  still type a Model ID by hand when a server has no `/models`.
- **3 API protocols**:
  - `openai-compatible`: `Authorization: Bearer <key>` (no auth header when the
    key is empty, for local Ollama / LM Studio). Sends only safe fields, so
    Groq / OpenRouter / DeepSeek / Gemini never return 400 for unknown params.
  - `anthropic`: `x-api-key` + `anthropic-version: 2023-06-01`, `GET /v1/models`
    and streaming `POST /v1/messages`.
  - `ollama`: `GET /api/tags`, plus OpenAI-compatible `/v1/models` and
    `/v1/chat/completions`. API key is optional.
- **Smart URL and key cleanup**: spaces, newlines and invisible characters are
  removed from the Base URL, API key and model. Trailing slashes are removed,
  pasted `/chat/completions` or `/models` suffixes are dropped, and
  `/v1/v1` never happens.
- **Model list fallbacks**: root hosts also try `/v1/models`. OpenRouter prefers
  `GET /models/user` (verifies the key), then falls back to `/models`.
- **Clear error diagnostics**: shows the HTTP status, the sanitized URL tried
  and the server message. Covers `401 Invalid API key`,
  `403 Forbidden / billing / no access`, `404 Wrong Base URL or path`,
  `429 Rate limited`, `Timeout`, `Network / cleartext HTTP blocked` and
  `Malformed JSON`. A **Copy error details** button copies a redacted report
  (never the API key).
- **Two-step Test connection**: **Models check** (`Connected · X models
  loaded`) and **Key/Chat ping** (`max_tokens: 1`), so invalid keys are caught
  even on gateways where `/models` is public.
- **JSON config import / export**: export all profiles as JSON. API keys are
  stripped unless you turn on **Include API keys in export**. Import validates
  the JSON strictly and merges new profiles without overwriting existing ones.
- **Real AI replies** with streaming, a Stop button, and a streaming off switch.
- **Conversation history**: the last 20 messages are kept and saved.
- **Android system TTS** (Play / Pause + timer + progress bar) and **Android
  system STT** (Mic chip).
- **Copy reply**, **Share reply**, **Paste clipboard**, clickable links, **Open
  App**, **Pin note** notes, quick model/profile switcher, long-press quick
  menu (New chat, Speak last reply, Switch provider, Stop, Settings),
  notification actions.
- **Dark / Light theme** with explicit `colors.text`, `colors.textSecondary` and
  `colors.textMuted` styling (WCAG AA >= 4.5:1). There is no `textPrimary`.
- **Encrypted storage** with an AES-256-GCM key in the Android Keystore.

## First-time setup (on the phone)

1. Open the app.
2. Tap **Display over other apps → Allow** for BD Floating Assistant.
3. Tap **Notifications → Allow** (the button then shows **Allowed**).
4. Tap **Microphone → Allow** (needed only for the Mic button).
5. In **API settings → Provider profiles**, tap **+ New** or pick a preset:

   | Preset | Base URL | Protocol | API key |
   | --- | --- | --- | --- |
   | OpenAI | `https://api.openai.com/v1` | openai-compatible | required |
   | OpenRouter | `https://openrouter.ai/api/v1` | openai-compatible | required |
   | Google Gemini | `https://generativelanguage.googleapis.com/v1beta/openai` | openai-compatible | required |
   | Anthropic | `https://api.anthropic.com/v1` | anthropic | required |
   | Groq | `https://api.groq.com/openai/v1` | openai-compatible | required |
   | DeepSeek | `https://api.deepseek.com` | openai-compatible | required (fallback hints: `deepseek-flash`, `deepseek-v4-pro`) |
   | Mistral | `https://api.mistral.ai/v1` | openai-compatible | required |
   | Cerebras | `https://api.cerebras.ai/v1` | openai-compatible | required |
   | Ollama (Local / PC) | `http://localhost:11434` | ollama | optional |
   | LM Studio (Local / PC) | `http://localhost:1234/v1` | openai-compatible | optional |
   | Custom | (you type it) | selectable | depends |

   - Tapping a preset fills Base URL and protocol. Live fetched models are the
     source of truth; the small suggested list is only a fallback.
   - Paste your API key. Local/Ollama servers may leave it empty.
   - Watch the banner at the top: `API key needed` → `Loading models…` →
     `Connected · X models` (or `Error: <reason>`).
   - Tap **Choose model** to search and pick a model. Typing a **Model ID** by
     hand always works as a fallback.
   - Tap **Save profile**. Use **+ New** for more providers and tap a profile
     card to make it **ACTIVE**. Use **Set as backup** on a profile to make it
     the automatic fallback.
6. Optional: set **Reasoning effort** (`Default` sends nothing), **Timeout**
   (ms), **Custom headers** as JSON (for example
   `{"HTTP-Referer":"https://myapp.example"}`), **Persona** and **Stream
   replies**. Leave persona empty for the neutral BD Assistant default.
7. Tap **Test connection**. The result chips show the models check and the key
   check. On a failure, tap **Copy error details**.
8. Tap **Start Floating Bubble**.

### Network security (HTTP vs HTTPS)

HTTPS is enforced for all public servers. Cleartext HTTP is allowed **only**
for `localhost`, `127.0.0.1` and `10.0.2.2` (Android emulator), configured in
`android/app/src/main/res/xml/network_security_config.xml`. That is enough for
Ollama / LM Studio running on the phone itself.

For a PC on your Wi-Fi (for example `http://192.168.1.20:11434`), Android's
config cannot match a whole private network range. Add one `<domain>` line for
that exact IP inside the cleartext `<domain-config>` block, rebuild the APK and
install it again:

```xml
<domain includeSubdomains="false">192.168.1.20</domain>
```

Without that line, the app shows `Network / cleartext HTTP blocked`. Never send
API keys over plain HTTP to a public server.

## Testing the assistant

### Auto model loading + search
1. Open the app. Pick a provider preset, paste your key and do not tap
   anything else. After ~0.7 seconds the banner shows `Loading models…`, then
   `Connected · N models`.
2. Tap **Choose model**. Search `free`, `flash`, `claude`, `llama`, `gpt` or
   `gemini`. Try the `All`, `Free`, `Favorites`, `Recent` filters. Badges show
   context length, `FREE` and `VISION` when the API returns that metadata.
3. Tap **Refresh models** to reload. Tap **Cancel** while loading to stop.
4. Kill the app and reopen it: cached models appear immediately, then refresh.
5. If a custom server has no `/models`, close the picker and type the Model ID
   by hand in the **Model ID (manual fallback)** field.

### Profiles + backup
1. Tap **+ New**, fill a second provider (for example Groq), save it.
2. Tap its card to make it ACTIVE. The model chip in the floating card cycles
   favorites and saved `Provider · Model` entries. Long-press the bubble and
   tap **Switch provider** to cycle too.
3. Mark a profile **Set as backup**. If the active provider has a network
   error, timeout, 429 or 5xx, the backup answers and the card shows
   `Main provider failed. Using backup: <model>`.
4. Duplicate, rename (Profile name field + Save) and Delete work per profile.
   Deleting removes that profile's saved key.

### Error diagnostics
- Wrong key → `Invalid API key (401) (https://…/models). Check or re-paste the
  key. Server said: …` and the `Invalid key` chip.
- Wrong path → `Wrong Base URL, path or model (404) …`.
- Blocked HTTP LAN IP → `Network / cleartext HTTP blocked …`.
- `Copy error details (API key removed)` copies provider, protocol, Base URL,
  masked key, HTTP status, tried URLs, message and server detail. The raw key is
  never included.

### JSON import / export
1. Tap **Export JSON** to show the config. **Share JSON** opens the share sheet.
   Leave **Include API keys in export** off to keep keys out of the file.
2. Paste exported JSON into the import box and tap **Import JSON**. Invalid
   JSON, wrong version, missing fields or bad protocol show a clear error. New
   profiles are added; existing profiles stay untouched.

### Bubble and status
- **Three overlay styles:** pick one in the app screen and it changes at once:
  1. **Bubble** — one crisp circle in the theme surface colour with a slim
     primary ring. A dot means Ready, a turning arc means Thinking or Reading,
     and three small bars mean Speaking.
  2. **Right edge handle** — a slim, translucent pill flush with the right
     edge. Tap it or swipe inward to open the card. Hold to talk. It has its
     own **Edge handle size** (72–220 dp) and **Edge idle opacity**
     (20–100 %).
  3. **Character assistant** — your own `.png` or animated `.gif` sprite,
     shown uncropped. The GIF stops when the bubble is hidden or stopped.
- **Size and opacity:** 44, 52, 60, 68 or 76 dp, and 40, 60, 80 or 100 %
  opacity, saved on this phone. Drag keeps the overlay close to the nearest
  left or right edge, so it is always easy to find.
- **Landscape cutout:** in a fullscreen landscape video the camera cutout is
  read from the window insets, so the bubble and the edge handle snap and
  auto-tuck cleanly on both the left and the right edge.
- **Auto-tuck in fullscreen:** when an app hides the status bar (a fullscreen
  video or a game), the bubble tucks small at the edge at 35 % opacity. It
  returns to your size and opacity when you leave fullscreen.
- **Quick menu:** double tap opens one compact menu: `Open chat  New chat
  Speak last  Provider` and `Hide  Stop  Settings`.
- **Choose bubble image (.gif / .png)** keeps the picked image local. A still
  image keeps its whole picture and transparency (no square crop) and is
  saved in private app storage. An animated `.gif` plays in the bubble
  (Android 9+) and stops when the bubble is hidden. **Reset to the default
  bubble** deletes it.
- **One tap while it speaks** stops the voice at once and keeps the card
  closed. One tap while it is quiet opens or closes the card.
- **Voice-only when minimized:** if the card is closed, an answer is spoken
  and never drawn as text over another app. A small pill shows only
  `Thinking…`, `Searching web…` or `Speaking…`.
- Status label: `Ready`, `Reading screen…`, `Thinking…`, `Searching web…` or
  `Speaking…`.
- **Chat stays:** minimize the card during an answer and open it again later;
  the whole chat is still there. **Stop** returns to `Send` at once.
- **`open youtube app`, `launch Chrome`**: typed or spoken, these launch the
  app without asking the model, and the pill shows `Opening YouTube…`.
- **Icon-only card:** every card action is a small drawn icon, not a wide
  text label, so nothing is clipped on a narrow screen: Send/Stop,
  Play/Pause, Open, Summarize, Reply, Translate, Explain, Read screen, Copy,
  Share, Paste, Web, New, Mic and Pin. Every icon has a TalkBack description.
- **Model name in the header:** the active model shows under `BD Assistant`.
  Tap it to see every model of every saved provider in one list, plus local
  `.gguf` models when BD-ai provides them. Tap a model to switch.
- **Typing never jumps:** the card is focusable from the first frame, so no
  window flag changes while Gboard opens. Only the reply area resizes, once
  the keyboard animation ends, so the input box, `Send`/`Stop` and the chips
  never blink.

### Everyday commands (no model, no internet)

- **Math:** `18% of 2450`, `250 * 14`, `(1200 + 350) / 3` are answered on the
  phone in milliseconds.
- **Timers and alarms:** `set a 5 minute timer`, `set alarm for 7:30 am`,
  `wake me up at 6 pm` open the Clock app with the values filled in.
- **Reminders:** `remind me to call the plumber` opens the calendar editor
  with the title filled in. Nothing is saved until you tap Save.
- **YouTube and Maps:** `search YouTube for lo-fi beats`,
  `directions to the airport` open the matching app or browser.
- **Drafts only:** `email mom@example.com about dinner` and `send a message to
  9876543210` open a draft. You always tap Send yourself.
- **One-tap screen chips:** `Summarize`, `Reply`, `Translate` and `Explain`
  read the screen with the optional screen reader and ask the active model.
- **Pin note:** one tap saves the last reply as a local note, with no provider
  export. Notes are stored on this phone and can be copied in the app.
- **Spelling is forgiven:** `opn yotube`, `tmer`, `alrm`, `remider` and
  `serch` still work. Short words need a near-exact match, so a real question
  still goes to the model. `set a reminder for 2 minutes` sets a timer named
  `Reminder`.
- **Multi-step phone control:** with safe phone actions on, try
  `Open YouTube and search for lo-fi beats` or `Open youtube app and start a
  video`. The assistant looks at the screen before every step, taps with the
  app's own click action first, types the words, and waits about 0.6 seconds
  between steps (max 6 steps). The pill shows each step and `Stop` cancels at
  once. Sending, paying, deleting or acting in a message app waits for one
  confirmation tap.
- **Accessibility is off?** A one-tap prompt shows the exact path: App info →
  ⋮ → Allow restricted settings → Accessibility → BD Floating Assistant.

### Optional screen reader (`OpenPhoneUse` pattern)

The bubble works fully without it. Turn on **BD Assistant screen reader
(Optional)** in Android Settings → Accessibility to use the **Read screen**
chip. It compresses the current app window into compact numbered lines and
sends them as context with your next question. Password fields are skipped,
protected screens show `Screen content protected by app`, and nothing is
stored or sent on its own.

The compressor, edge guard, notification text polish and safe actions follow
the pattern of `joungminsung/OpenPhoneUse` (MIT License). No original artwork
is included.

### Other checks
- **Chat + streaming**: tap the bubble, ask a question, watch partial words,
  tap **Stop** to cancel. Follow-ups get the last 20 messages.
- **Copy, Share, links, clipboard**: **Copy**, **Share**, clickable links, and
  **Paste** (Android 10+ may block background clipboard reads; open the app
  first).
- **System TTS / STT**: **Play** speaks the reply; **Mic** listens and sends the
  recognized text.
- **Notes**: **Pin note** saves a note; add/remove them in the app.
- **New Chat**: in the card, long-press menu, notification or app.

## Folder map

- `src/floating/`
  - `providerEndpoint.ts` — URL/key sanitizing, protocol URLs, model list
    candidates, model JSON parsing, auth headers, secret redaction,
    diagnostics.
  - `providers.ts` — 11 provider presets (2026 endpoints + protocols).
  - `providerStore.ts` — saved profiles, active/backup, model cache, JSON
    import/export with strict validation.
  - `modelDiscovery.ts` — model fetching with fallback URLs, OpenRouter
    `/models/user`, debounced race-safe auto loader, two-step connection test.
  - `ProviderPanel.tsx` — profile list, settings form, auto-load, model picker
    modal, error details, JSON import/export.
  - `settings.ts` — settings model, protocol/reasoning/timeout/headers,
    favorites, validation.
  - `errors.ts` — status classification, cleartext/timeout/malformed errors,
    fallback decision.
  - `sse.ts` — SSE parser + OpenAI and Anthropic content extraction.
  - `transport.ts` — native streaming transport + fetch fallback.
  - `apiClient.ts` — OpenAI-compatible / Anthropic / Ollama requests, streaming
    `sendChat`, `testConnection`, neutral BD Assistant prompt, history
    trimming.
  - `nativeAdapter.ts` — API chat + Android TTS + backup provider fallback.
  - `hostController.ts` — overlay events, history, stop/new chat/paste/remember,
    provider + model switching; `// BD-AI MERGE HOOK` comments.
  - `floatingStore.ts` — Zustand store (settings, profiles, notes, messages).
  - `storage.ts` — encrypted load/save; API keys stored per profile id.
  - `bridge.ts` — typed wrapper around the Kotlin module and event names.
  - `types.ts`, `tokens.ts`, `mockAdapter.ts`, `playbackClock.ts`, `index.ts`.
- `android/app/src/main/java/com/bdfloating/floating/`
  - `FloatingAssistantService.kt`, `OverlayAssistantCardView.kt`,
    `OverlayBubbleView.kt`, `OverlayQuickMenuView.kt` (has **Switch
    provider**), `OverlayPetPillView.kt`
  - `FloatingAssistantModule.kt` — bridge (overlay, TTS, STT, streaming with
    headers, secure storage, clipboard read/write, permissions).
  - `FloatingAssistantNetworkClient.kt` — HttpURLConnection streaming client
    with custom headers and OpenAI/Anthropic parsing.
  - `FloatingAssistantAvatar.kt` (neutral states + private custom bubble
    image), `FloatingScreenCompressor.kt` (screen tree → compact lines),
    `FloatingAssistantAccessibilityService.kt` (optional screen reader),
    `FloatingActionExecutor.kt` (safe opt-in actions),
    `FloatingEdgeGuard.kt` (keeps taps off system gesture edges),
    `FloatingNotifyText.kt` (Markdown stripping + ~400 ms throttle).
  - `FloatingAssistantSecureStore.kt`, `FloatingAssistantTts.kt`,
    `FloatingAssistantVoiceInput.kt`, `FloatingAssistantEvents.kt`,
    `FloatingAssistantPalette.kt`, `FloatingAssistantGeometry.kt`,
    `FloatingAssistantPackage.kt`.
- `android/app/src/main/res/xml/accessibility_service_config.xml` — config for
  the optional screen reader. `res/drawable-nodpi/` no longer exists: the old
  character PNG files were deleted.
- `android/app/src/main/res/xml/network_security_config.xml` — HTTPS enforced;
  cleartext only for local test hosts.
- `__tests__/floating/` — Jest tests (URL normalization, model parsing across
  shapes, auto-fetch debounce + race guard, OpenRouter key check/fallback,
  Anthropic headers, keyless local, fallback provider, redaction, JSON
  export/import, multi-profile storage, theme contrast).
- `.github/workflows/build-apk.yml` — cloud build of an installable arm64-v8a
  APK (debug-signed release build with the JS bundle inside).

## Android OS safety

- Permissions: `INTERNET`, `SYSTEM_ALERT_WINDOW`, `POST_NOTIFICATIONS`,
  `RECORD_AUDIO`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_SPECIAL_USE`.
- Service is `android:exported="false"`, `foregroundServiceType="specialUse"`,
  with `PROPERTY_SPECIAL_USE_FGS_SUBTYPE`.
- `ServiceCompat.startForeground(...)` uses
  `FOREGROUND_SERVICE_TYPE_SPECIAL_USE` on API 34+.
- Started from the visible Activity only; runtime permissions are requested
  from the visible Activity.
- Native libraries are packaged uncompressed for 16 KB page devices.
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
- Private-LAN HTTP needs the exact IP added to `network_security_config.xml`.
- The APK is arm64-v8a only and signed with the debug key (sideload use only).
