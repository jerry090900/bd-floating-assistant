# Merge BD Floating Assistant into BD-ai

This guide is for a phone-only workflow. There is no Gradle or Android Studio
step on your side. Copy two folders, add a few lines, and wire the adapter.

The standalone app now has a real OpenAI-compatible chat adapter, streaming,
Android system TTS, system STT, encrypted storage, notes and quick actions.
BD-ai can keep its own chat/TTS stack by replacing only `createBdAiAdapter()`.

## 1. Copy the two folders

Copy these folders from this repo into `jerry090900/BD-ai`:

1. `src/floating/` → `src/floating/`
   Files: `types.ts`, `tokens.ts`, `providerEndpoint.ts`, `providers.ts`,
   `settings.ts`, `providerStore.ts`, `modelDiscovery.ts`, `ProviderPanel.tsx`,
   `ProviderUi.tsx`, `ProviderPanelStyles.ts`, `ModelPickerModal.tsx`,
   `errors.ts`, `sse.ts`, `transport.ts`, `apiClient.ts`, `nativeAdapter.ts`,
   `hostController.ts`, `floatingStore.ts`, `storage.ts`, `bridge.ts`,
   `mockAdapter.ts`, `playbackClock.ts`, `index.ts`.

   New since the first merge: `providerEndpoint.ts` (URL/key sanitizing,
   protocol URLs, model-list parsing, header building, secret redaction),
   `providerStore.ts` (saved profiles, backup provider, model cache, JSON
   import/export), `modelDiscovery.ts` (model fetching with fallback URLs,
   debounced race-safe auto loader, two-step connection test) and the
   `ProviderPanel*` / `ModelPickerModal` files (standalone settings UI with
   searchable model picker, error diagnostics and JSON import/export; BD-ai can
   keep using its own provider UI and ignore these files). These are pure
   TypeScript except the ProviderPanel UI files.

2. `android/app/src/main/java/com/bdfloating/floating/` →
   `android/app/src/main/java/com/jerry090900/bd/floating/`

   In every copied `.kt` file, change only the first line:

   ```kotlin
   // from
   package com.bdfloating.floating
   // to
   package com.jerry090900.bd.floating
   ```

   Kotlin files: `FloatingAssistantService.kt`, `OverlayAssistantCardView.kt`,
   `OverlayBubbleView.kt`, `OverlayQuickMenuView.kt` (now has **Switch
   provider**),
   `OverlayDismissTargetView.kt`, `FloatingAssistantModule.kt`,
   `FloatingAssistantNetworkClient.kt`, `FloatingAssistantSecureStore.kt`,
   `FloatingAssistantTts.kt`, `FloatingAssistantVoiceInput.kt`,
   `FloatingAssistantAvatar.kt`, `FloatingScreenCompressor.kt`,
   `FloatingAssistantAccessibilityService.kt`, `FloatingActionExecutor.kt`,
   `FloatingEdgeGuard.kt`, `FloatingNotifyText.kt`,
   `FloatingAssistantEvents.kt`, `FloatingAssistantPalette.kt`,
   `FloatingAssistantGeometry.kt`, `FloatingAssistantPackage.kt`.

   Also change the `R` import in `FloatingAssistantService.kt` from
   `import com.bdfloating.R` to `import com.jerry090900.bd.R`. The BD-ai
   namespace is `com.jerry090900.bd`, so `R` resolves through
   `com.jerry090900.bd.R`; no other Kotlin file imports `R`.

3. Also copy `android/app/src/main/res/drawable/ic_floating_notification.xml`
   and `ic_launcher_floating.xml` to the same `res/drawable` folder in BD-ai.

4. No artwork to copy. The old character PNG files and the character helper
   were removed; the bubble draws a `BD` badge and a user can pick a private
   custom image at runtime.

Also copy `android/app/src/main/res/xml/network_security_config.xml` →
`android/app/src/main/res/xml/network_security_config.xml` in BD-ai. It keeps
HTTPS enforced and allows cleartext HTTP only for `localhost`, `127.0.0.1` and
`10.0.2.2`. If BD-ai already has a network security config, merge the
`<domain-config cleartextTrafficPermitted="true">` block into it instead of
overwriting.

No new npm or Gradle dependencies are needed: networking uses
`HttpURLConnection`, storage uses the Android Keystore, and TTS/STT use Android
system APIs. Keep `androidx.core:core-ktx` in BD-ai (it already has it).

Do not copy `MainActivity.kt`, `MainApplication.kt`, `App.tsx`, or Gradle files
from this standalone app. BD-ai already has its own.

## 2. Add these lines to `android/app/src/main/AndroidManifest.xml`

Inside `<manifest>`, make sure these permissions exist:

```xml
<uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW" />
<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
<uses-permission android:name="android.permission.RECORD_AUDIO" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE_SPECIAL_USE" />
```

Add package visibility queries (needed on Android 11+ for system TTS and speech
recognition):

```xml
<queries>
  <intent>
    <action android:name="android.intent.action.TTS_SERVICE" />
  </intent>
  <intent>
    <action android:name="android.speech.RecognitionService" />
  </intent>
</queries>
```

Inside `<application>`, use the network security config and keep cleartext off
globally:

```xml
<application
  android:networkSecurityConfig="@xml/network_security_config"
  android:usesCleartextTraffic="false"
  ... >
```

Then add this service block inside `<application>`:

```xml
<!-- Floating assistant overlay (user-started from the visible Activity). -->
<service
  android:name=".floating.FloatingAssistantService"
  android:exported="false"
  android:foregroundServiceType="specialUse">
  <property
    android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"
    android:value="User-initiated floating assistant bubble for quick questions and replies over other apps." />
</service>
```

`.floating.FloatingAssistantService` resolves to
`com.jerry090900.bd.floating.FloatingAssistantService` because BD-ai's
namespace is `com.jerry090900.bd`.

## 3. Add these lines to `MainApplication.kt`

In `android/app/src/main/java/com/jerry090900/bd/MainApplication.kt`:

```kotlin
// Add this import with the other imports
import com.jerry090900.bd.floating.FloatingAssistantPackage
```

Find `PackageList(this).packages.apply {` and add one line inside the braces:

```kotlin
PackageList(this).packages.apply {
  add(FloatingAssistantPackage())   // <-- add this line
  // ... existing packages stay here
}
```

That registers the native module name `FloatingAssistantModule`. The JS bridge
already looks for that name.

## 4. Replace the standalone adapter with BD-ai wiring

The standalone app uses `createNativeAdapter()` (OpenAI-compatible API +
Android system TTS). In BD-ai, keep `connectFloatingHost()` and replace only
the adapter returned by `createBdAiAdapter()` in `hostController.ts`.

Host contract changes since V1:

- `onAsk(prompt, onChunk?, context?)` gets an optional `context`:
  `{ history: FloatingChatMessage[]; systemPrompt: string }` (already trimmed
  to 20 messages and composed with notes). Call `onChunk(delta)` as text arrives
  if you want streaming in the card; resolve with the final reply text.
- `onStopAsk?()` aborts only the active chat request.
- `onStopSpeak?()` stops only speech. `onStop()` stops both.
- `onSpeak(text, onProgress?)` still resolves when speech ends and reports
  `{ elapsedSec, durationSec, playing }`.

Create `src/floating/bdAiAdapter.ts`:

```ts
// src/floating/bdAiAdapter.ts
import { floatingBridge } from './bridge';
import type { FloatingHostAdapter } from './types';

export function createBdAiAdapter(options: {
  /**
   * Run the normal BD-ai chat turn and resolve with the final assistant text.
   * Call onChunk(delta) for streaming updates if your chat path supports it.
   */
  askInBdAi: (
    prompt: string,
    context: { history: { role: string; content: string }[]; systemPrompt: string },
    onChunk?: (delta: string) => void,
  ) => Promise<string>;
  /** Optional: abort the active BD-ai chat request. */
  stopAskInBdAi?: () => void;
  /** Start BD-ai speech and report progress. Resolve when playback ends. */
  speakInBdAi: (
    text: string,
    onProgress?: (p: { elapsedSec: number; durationSec: number; playing: boolean }) => void,
  ) => Promise<void>;
  /** Stop BD-ai speech only. */
  stopSpeakInBdAi: () => void;
}): FloatingHostAdapter {
  let activeSpeakId = 0;

  return {
    async onAsk(prompt, onChunk, context) {
      // BD-AI MERGE HOOK — onAsk -> capabilityRouter.ts / providerStore.ts
      return options.askInBdAi(
        prompt,
        {
          history: context?.history ?? [],
          systemPrompt: context?.systemPrompt ?? '',
        },
        onChunk,
      );
    },

    onSpeak(text, onProgress) {
      const speakId = ++activeSpeakId;
      return options.speakInBdAi(text, progress => {
        if (speakId === activeSpeakId) {
          onProgress?.(progress);
        }
      });
    },

    onStopAsk() {
      options.stopAskInBdAi?.();
    },

    onStopSpeak() {
      activeSpeakId++;
      options.stopSpeakInBdAi();
    },

    onStop() {
      activeSpeakId++;
      options.stopAskInBdAi?.();
      options.stopSpeakInBdAi();
    },

    onClose() {
      activeSpeakId++;
      options.stopAskInBdAi?.();
      options.stopSpeakInBdAi();
    },

    onOpenMainApp() {
      // Brings the BD-ai task back to the front (same launcher intent).
      floatingBridge.openMainApp();
    },
  };
}
```

Then in `hostController.ts` replace `createBdAiAdapter()`:

```ts
import { createBdAiAdapter as buildBdAiAdapter } from './bdAiAdapter';
import { createNativeAdapter } from './nativeAdapter';

export function createBdAiAdapter(): FloatingHostAdapter {
  return buildBdAiAdapter({
    // TODO: connect these three to BD-ai's existing chat + TTS stores.
    askInBdAi: async (prompt, _context, onChunk) => {
      throw new Error('Connect askInBdAi to BD-ai chat send');
    },
    stopAskInBdAi: () => {},
    speakInBdAi: async () => {
      throw new Error('Connect speakInBdAi to BD-ai TTS');
    },
    stopSpeakInBdAi: () => {},
  });
}
```

Keep the `createNativeAdapter` import only if you still want the standalone
adapter as a fallback. If BD-ai's Kokoro rule applies (af_bella default,
af_nicole removed, zero Android system TTS fallback), implement `speakInBdAi`
with BD-ai's TTS store. The native `FloatingAssistantTts` helper exists only
for the standalone app; BD-ai can leave it unused.

### What the host controller now emits and listens to

Native → JS events (all added in `src/floating/bridge.ts`):

- `ask`, `speak`, `toggleSpeak`, `stop`, `close`, `openApp` (same as V1)
- `newChat` — clear history everywhere
- `paste` — read clipboard, then `floatingBridge.submitPrompt(text)` to ask
- `cycleModel` — JS cycles the active favorite model and calls
  `floatingBridge.setModelLabel(model)` + `showStatus(...)`
- `remember` `{ prompt, reply }` — JS saves a note with `persistNotes`
- `voiceError` `{ message }` — optional status text

JS → native bridge calls (all in `FloatingAssistantModule`):

- Overlay: `startOverlay(theme, modelLabel)`, `stopOverlay`, `setTheme`,
  `getStatus`, `openOverlaySettings`, `openMainApp`
- Card: `sendReply`, `sendStreamChunk`, `sendAskFailed`, `sendPlayback`,
  `sendPlaybackStopped`, `setBubbleState`, `setModelLabel`, `showStatus`,
  `clearConversation`, `submitPrompt`
- Chat streaming: `streamChat(requestId, url, apiKey, bodyJson, headersJson)`,
  `abortStream(requestId)`. `headersJson` carries protocol headers such as
  Anthropic `x-api-key` + `anthropic-version` and custom headers. The Kotlin
  client also parses Anthropic streaming (`content_block_delta`) and full
  `content` array replies, and handles Ollama's OpenAI-compatible endpoint.
- Speech: `speakText(requestId, text)`, `stopSpeaking`
- Web search: `setWebSearchEnabled(enabled)` keeps the card chip in sync; the
  chip emits `FloatingAssistantToggleWebSearch` (`{ enabled }`) to the host
- Screen reader and actions: `openAccessibilitySettings`, `pickBubbleImage`,
  `resetBubbleImage`, `setScreenActionsEnabled(enabled)`,
  `performScreenAction(kind, argsJson)`
- Persona backup: `savePersonaBackup(json)`, `openPersonaBackup()`
- Storage / clipboard / permission: `readSecureValue`, `writeSecureValue`,
  `readClipboard`, `writeClipboard`, `requestNotificationPermission`,
  `requestAudioPermission`

If BD-ai does not copy the standalone settings screen, persist settings, notes
and history with BD-ai's own storage instead of `src/floating/storage.ts`; the
store actions (`setSettings`, `addNote`, `beginAsk`, `completeAsk`, `failAsk`,
`clearMessages`) stay the same.

## 4b. Copy `src/web/` (keyless web search + page reader)

`src/web/` is a standalone module. It is pure TypeScript, has no npm
packages, and imports nothing from `src/floating/`. Copy the folder as-is:

```
src/web/types.ts
src/web/ddgSearch.ts
src/web/htmlToMarkdown.ts
src/web/pageFetcher.ts
src/web/webResearch.ts
src/web/index.ts
```

That is the whole drop-in. In BD-ai:

```ts
import { runWebResearch } from './web';

const context = await runWebResearch('latest Android release', {
  maxResults: 5,
  fetchTopPages: 2,
  onStatus: line => setStatus(line), // "Searching web…", "Reading 2 sources…"
});
// Put context.promptBlock into the system prompt, then show
// context.sources as tappable links under the reply.
```

What it does:

- Searches DuckDuckGo without a key: `html.duckduckgo.com/html/` first, then
  `lite.duckduckgo.com/lite/`. Real destination URLs are decoded from `uddg=`.
  Ads and duplicate URLs are dropped. A `202`, a bot check, a timeout or a
  network error becomes one typed `WebSearchError`; it never retries in a loop.
- Reads the top 1-2 pages with `fetchPageAsMarkdown()`: 12 s timeout,
  1.5 MB cap, HTML-only, and only public `http://` / `https://` URLs
  (`file:`, `javascript:`, `data:`, `localhost` and LAN IPs are blocked).
- `htmlToMarkdown()` converts headings, paragraphs, lists, links, quotes,
  code and tables to clean Markdown, strips scripts/nav/headers/footers and
  caps the text at 12000 characters by default.

If BD-ai does not want the floating settings screen, it only needs
`runWebResearch()`; everything else is optional.

In this app the toggle lives in two places: the **Web search** switch and page
count in `App.tsx`, and the **Web** chip in the floating card. The host wires
it in `src/floating/hostController.ts` (`runFloatingWebResearch`) and stores the
setting with `src/floating/webSearchPrefs.ts`.

## 5. Neutral default and optional screen reader

- `src/floating/persona.ts` exports `DEFAULT_SYSTEM_PROMPT` (`You are BD
  Assistant, a helpful, concise, and reliable AI assistant.`). It is used when
  the user's persona field is empty. A custom persona is local-only:
  `exportProviderConfig()` strips it, and `buildPersonaBackup()` /
  `parsePersonaBackup()` handle a persona-only backup file.
- Optional `AccessibilityService`: `FloatingAssistantAccessibilityService`
  reads the active window only when the user taps **Read screen**, compresses
  it with `FloatingScreenCompressor`, and skips password fields. Safe actions
  (`tap`, `type_text`, `scroll`, `back`, `home`, `open_app`) run only when
  `setScreenActionsEnabled(true)` was set, and sensitive targets ask for
  confirmation in the card first. Add the service block from
  `AndroidManifest.xml`, `res/xml/accessibility_service_config.xml` and the two
  `accessibility_service_*` strings when merging. If BD-ai skips it, the
  overlay still works and `getStatus().accessibilityEnabled` stays false.
- Kotlin/JS attribution: the compressor, edge guard, notification polish and
  safe actions follow `joungminsung/OpenPhoneUse` (MIT License).
- `src/floating/providers.ts` holds the 11 presets (OpenAI, OpenRouter,
  Google Gemini, Anthropic, Groq, DeepSeek, Mistral, Cerebras, Ollama, LM
  Studio, Custom) with their protocol. `providerEndpoint.ts` normalizes pasted
  URLs/keys (`/v1/v1` never happens), builds protocol URLs and headers, parses
  all model-list JSON shapes and redacts secrets from diagnostics.
- `src/floating/providerStore.ts` stores multiple saved profiles (one encrypted
  key per profile id), an optional backup provider, cached models per profile
  and strict JSON import/export (keys stripped by default).
  `modelDiscovery.ts` provides `fetchAvailableModels()` (candidate URLs,
  OpenRouter `/models/user` first, fallback to `/models`), the debounced
  race-safe auto loader and `testProviderConnection()` (models check + key/chat
  ping).
- `hostController.ts` keeps `// BD-AI MERGE HOOK` comments in
  `createBdAiAdapter()`. Its default adapter wires `getFallbackSettings` from
  `providerStore.ts` and cycles favorites + saved profiles on the
  `cycleModel` event. When you replace `createBdAiAdapter()` with BD-ai's own
  adapter, BD-ai's `providerStore.ts` / `capabilityRouter.ts` can take over
  those two hooks; the native overlay still emits `cycleModel`.
- Card header: the `–` and `×` buttons were removed. Tap anywhere outside the
  card to collapse it; the card window is removed at once, so touches reach the
  app below. The red drag-to-Stop target and the notification Stop button still
  end the session.
- Screen reader: `onServiceConnected()` sets
  `FLAG_RETRIEVE_INTERACTIVE_WINDOWS`, and `readScreen()` walks `windows` from
  top to bottom, skipping the keyboard, our own overlay, `com.android.systemui`
  and the launcher, so **Read screen** returns the real app window.
- TTS: `FloatingAssistantTts` strips Markdown before `speak()`, so it never
  says "asterisk asterisk" or "backquote". `src/floating/ttsText.ts` holds the
  same rules for tests.
- Overlay visuals: `OverlayBubbleView` draws a crisp theme-aware `BD` badge or
  a downsampled ~128×128 px private custom image loaded by
  `FloatingAssistantAvatar`. The card header shows `BD Assistant`, the status
  label (`Ready`, `Reading screen…`, `Thinking…`, `Speaking…`), a **Read
  screen** chip and a confirmation prompt before sensitive screen actions.
  The service drives states through `setBubbleStateInternal()`. No extra
  wiring is needed in BD-ai.
- `OverlayQuickMenuView` has a **Switch provider** row that emits the same
  `cycleModel` event as the card model chip. The service's existing
  `onCycleModel()` handles both, so no BD-ai change is needed beyond copying
  `OverlayQuickMenuView.kt` and `FloatingAssistantService.kt`.

## 6. Theme

`src/floating/tokens.ts` already uses BD-ai's exact token names and values
(`text`, `textSecondary`, `textMuted`, `surface`, `background`, `primary`,
`onPrimary`, `border`, `error`). There is no `textPrimary` token. Every
TextView and chip in the Kotlin overlay sets an explicit `textColor` from
`FloatingAssistantPalette`, so Dark Mode never falls back to black text. Link
spans use `palette.primary`, which passes WCAG AA on `surface` in both themes.
Keep `FloatingAssistantPalette.kt` in sync if BD-ai palette values change.

## 7. Things to check in BD-ai after merging

- The card input is native; `onSend` arrives as an `ask` event with a fresh
  `requestId`. Reply with `sendReply(requestId, finalText)` or stream with
  `sendStreamChunk(requestId, accumulatedText)` then `sendReply`.
- If your chat path has no streaming, do not call `onChunk`; the card shows
  "Thinking…" and then the full reply. `settings.streaming` only affects the
  standalone adapter.
- `askInBdAi` must return plain text. The card renders plain text with
  clickable links.
- The card's **Mic** chip uses the native `SpeechRecognizer` and calls
  `startAsk` inside the service, which emits the normal `ask` event. No extra
  wiring is needed.
- **Play/Pause** stops speech at the current position and Play restarts from
  the beginning unless your adapter implements pause.
- The **Open App** button and the long-press **Settings** action both use the
  Android launcher intent for the package.
