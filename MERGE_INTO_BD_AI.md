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

   New in this pass: `bubbleTap.ts` (one-tap rule: stop speech vs toggle
   card), `phoneActions.ts` (open-app / tap-text commands, step labels and
   the safe-action confirmation rule), `characterRuntime.ts` (assistant
   activity -> Rem events, local name memory) and `RemStatus.tsx` (small Rem
   status card with the local name field). `RemStatus.tsx` imports from
   `../characters/`, so copy `src/characters/` too (section 4c).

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
   `OverlayPetPillView.kt`, `FloatingAssistantModule.kt`,
   `FloatingAssistantNetworkClient.kt`, `FloatingAssistantSecureStore.kt`,
   `FloatingAssistantTts.kt`, `FloatingAssistantVoiceInput.kt`,
   `FloatingAssistantAvatar.kt`, `FloatingScreenCompressor.kt`,
   `FloatingAssistantAccessibilityService.kt`, `FloatingActionExecutor.kt`,
   `FloatingEdgeGuard.kt`, `FloatingNotifyText.kt`,
   `FloatingAssistantEvents.kt`, `FloatingAssistantPalette.kt`,
   `FloatingAssistantGeometry.kt`, `FloatingAssistantPackage.kt`,
   `FloatingAssistantNotifications.kt`, `FloatingReplyFormat.kt`,
   `OverlayCaptionView.kt`, `FloatingAssistantShared.kt`.

   Also copy the subpackage
   `android/app/src/main/java/com/bdfloating/floating/system/` →
   `android/app/src/main/java/com/jerry090900/bd/floating/system/`
   (`FloatingAssistantTileService.kt`). Change its package line to
   `package com.jerry090900.bd.floating.system` and its two app imports from
   `com.bdfloating.MainActivity` / `com.bdfloating.floating...` to
   `com.jerry090900.bd.MainActivity` / `com.jerry090900.bd.floating...`.

   Also change the `R` import in `FloatingAssistantService.kt` from
   `import com.bdfloating.R` to `import com.jerry090900.bd.R`. The BD-ai
   namespace is `com.jerry090900.bd`, so `R` resolves through
   `com.jerry090900.bd.R`; no other Kotlin file imports `R`.

3. Also copy `android/app/src/main/res/drawable/ic_floating_notification.xml`
   and `ic_launcher_floating.xml` to the same `res/drawable` folder in BD-ai.

4. No artwork to copy. The old character PNG files and the character helper
   were removed; the bubble draws a `BD` badge and a user can pick a private
   custom image at runtime: a still `.png` (`filesDir/bubble_avatar.png`) or
   an animated `.gif` (`filesDir/bubble_avatar.gif`, max 8 MB).
   `FloatingAssistantAvatar` decodes the GIF with `ImageDecoder` +
   `AnimatedImageDrawable` on Android 9+ (API 28); `OverlayBubbleView` calls
   `.start()` only while the bubble is visible and `.stop()` when it is hidden
   and in `releaseAvatar()` / `onDestroy()`, so the animation never runs in
   the background on an 8 GB phone. React Native previews need Fresco GIF
   support: this app adds `implementation("com.facebook.fresco:animated-gif:3.6.0")`
   to `android/app/build.gradle`, the exact version of `fresco` in
   `node_modules/react-native/gradle/libs.versions.toml`. BD-ai needs that
   same line only if it shows `.gif` files in a React Native `Image`.

Also copy `android/app/src/main/res/xml/network_security_config.xml` →
`android/app/src/main/res/xml/network_security_config.xml` in BD-ai. It keeps
HTTPS enforced and allows cleartext HTTP only for `localhost`, `127.0.0.1` and
`10.0.2.2`. If BD-ai already has a network security config, merge the
`<domain-config cleartextTrafficPermitted="true">` block into it instead of
overwriting.

No new npm dependencies are needed: networking uses `HttpURLConnection`,
storage uses the Android Keystore, and TTS/STT use Android system APIs. Keep
`androidx.core:core-ktx` in BD-ai (it already has it). The only added Gradle
line is `com.facebook.fresco:animated-gif:3.6.0` (same version as
`node_modules/react-native/gradle/libs.versions.toml`), for animated GIF
support in React Native `Image` previews; the Kotlin bubble uses the Android
framework directly and needs no library.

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
- Pet bubble look: `setBubbleAppearance(sizeDp, opacity)` applies the bubble
  size (44–76 dp) and opacity (0.4–1) at once; the service saves both in its
  shared preferences (`bubble_size_dp`, `bubble_opacity`).
- Web search: `setWebSearchMode('off'|'auto'|'on')` keeps the card chip in
  sync (`setWebSearchEnabled(true/false)` still works and maps to on/off). The
  chip emits `FloatingAssistantToggleWebSearch` (`{ mode, enabled }`) to the
  host, which cycles Off → Auto → On and saves the choice.
- Share sheet and system surfaces: `prefillPrompt(text)` opens the card with
  the text typed in (never sends), `consumeSharedText()` returns the last
  ACTION_SEND text once, `getMemoryInfo()` returns
  `{ totalRamMb, availRamMb, lowMemory }`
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
  (`tap`, `tap_text`, `type_text`, `scroll`, `back`, `home`, `open_app`,
  `open_app_name`) run only when `setScreenActionsEnabled(true)` was set, and
  sensitive targets ask for confirmation in the card first. `open_app_name`
  launches an installed app by its visible name (exact label, then prefix,
  then substring via `PackageManager.queryIntentActivities`), `tap_text` taps
  a button by its label, and `type_text` falls back to the first editable,
  non-password field in the active window when nothing has focus. While an
  action runs, the Pet pill shows one short step (`Opening Chrome…`,
  `Tapping…`, `Typing…`) for about 2.5 s. Sending, deleting, paying, logging
  out, opening Security Settings or acting inside a money / message app
  always pauses for one confirmation tap (`needsConfirmation` in
  `src/floating/phoneActions.ts` mirrors the Kotlin rule). Add the service block from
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

## 5b. Copy `src/personas/` (optional persona presets)

`src/personas/` is standalone: pure TypeScript, no npm packages, and zero
imports from `src/floating/`. Copy the whole folder:

```
src/personas/types.ts
src/personas/presets.ts
src/personas/personaStore.ts
src/personas/index.ts
```

It ships three neutral built-ins (`default`, `concise`, `coder`) and lets the
user add, rename and delete up to 12 of their own presets. Storage is injected:

```ts
import {
  activeSystemPrompt,
  addCustomPreset,
  loadPersonaState,
  savePersonaState,
  type PersonaStorage,
} from './personas';

const storage: PersonaStorage = {
  read: key => readValue(key), // BD-ai storage
  write: (key, value) => writeValue(key, value),
};

let state = await loadPersonaState(storage);
state = addCustomPreset(state, 'My style', 'Be very brief.');
await savePersonaState(storage, state);
const systemPrompt = activeSystemPrompt(state);
```

Applying a preset only changes `settings.systemPrompt`; API keys and provider
profiles are untouched. The standalone app wires this in `App.tsx`.

## 4c. Copy `src/characters/` (Rem and custom character packs)

`src/characters/` is standalone: pure TypeScript, no npm packages, and zero
imports from `src/floating/`. Copy the whole folder:

```
src/characters/types.ts             states, modes, manifest and pack types
src/characters/stateMachine.ts      mood machine: Idle, Thinking, Speaking,
                                    Happy, Teasing, Surprised, Bored, Sleepy,
                                    Error
src/characters/rem.ts               built-in Rem manifest, lines and prompt
src/characters/presets/riya.ts      built-in Riya: Safe and Adult prompts,
                                    per-mode outfits and expressions
src/characters/presets/index.ts     built-in list, next character, modes
src/characters/promptComposer.ts    prompt + mode guard + local memory
src/characters/characterStore.ts    active character, mode, edited prompts,
                                    private custom variants
src/characters/reactionEngine.ts    [mood] tags, poke and action reactions
src/characters/animator.ts          ICharacterAnimator + procedural breathing
src/characters/behaviorHooks.ts     ICharacterBehaviorHook + hook registry
src/characters/userMemoryStore.ts   local name + preferences (on-device only)
src/characters/packImporter.ts      manifest check, .zip / .gif / .png import
src/characters/aiCharacterCreator.ts AI Character Creator manifest builder
src/characters/index.ts             public exports
```

Rem is a wholesome, polite English-speaking assistant in a classic
black-and-white maid outfit with sky-blue hair. Riya is a playful, teasing
Indian demon girl assistant: red demon skin, medium black horns, long black
hair with a red bindi, a heart-tipped tail and a white saree. Both packs have
one expression and one animation per mood and reference image paths only, so
no artwork is committed. A user adds their own private `.gif` / `.png` in the
app.

**Safe / Adult mode.** Every character keeps a `safe` and an `adult` prompt.
Both built-in prompts are clean and non-sexual; Adult Mode only allows light,
tasteful flirting. The toggle, the per-mode prompt editor, the custom variant
saver, the outfit resolver (`assets/characters/<id>/modes/<mode>/outfits/`)
and the expression overrides stay fully open on the device:

```ts
import {
  composeCharacterPrompt,
  loadCharacterState,
  modeFor,
  modeConfigFor,
  parseMoodReply,
  saveCustomVariant,
} from './characters';

const state = await loadCharacterState(storage);   // storage is injected
const mode = modeFor(state, state.characterId);    // 'safe' | 'adult'
const config = modeConfigFor(state.characterId, mode);
const systemPrompt = composeCharacterPrompt({
  basePrompt: config?.systemPrompt ?? '',
  mode,
  override: state.prompts[`${state.characterId}:${mode}`],
});
const { state: mood, text } = parseMoodReply(reply); // [happy] -> happy
```

```ts
import {
  CharacterStateMachine,
  AnimatorRegistry,
  createHookRegistry,
  buildCharacterManifestJson,
  importCharacterPack,
} from './characters';

const machine = new CharacterStateMachine('idle'); // now() is injectable
machine.dispatch('think');     // -> thinking
machine.dispatch('speak-start'); // -> speaking
machine.dispatch('speak-done');  // -> happy
machine.idleTick(Date.now() + 50_000); // -> bored (45 s), asleep at 2 min
```

Extension paths (no core edits needed):

- **Outfits, expressions, animations:** add files to a pack folder
  (`manifest.json`, `expressions/`, `outfits/`, `animations/`) or use
  `buildCharacterManifest()` / `buildCharacterManifestJson()` from the AI
  Character Creator, then `importCharacterPack(bytes, fileName)` for a
  `.zip`, `.gif` or `.png`. A zip with no `manifest.json` is accepted when it
  holds exactly one image; unsafe paths (`..`, absolute) are refused; the
  limit is 8 MB and 512 files. Deflated zip entries use the platform
  `DecompressionStream` or an injected `inflateRaw`.
- **Other renderers (Rive, Live2D, GIF):** implement `ICharacterAnimator`
  (`frame(context): CharacterFrame`) and call
  `animators.register(myAnimator)` then `animators.select(id)`.
- **Experimental behaviour:** implement `ICharacterBehaviorHook`
  (`onEvent(event)` -> `{ line?, expressionId?, outfitId? }`) and register it
  with `hooks.register(myHook)`. A broken hook never stops the others.
- **Local memory:** `loadUserMemory` / `saveUserMemory` use injected storage
  under `bd.characters.userMemory.v1`. The name and preferences stay on the
  phone; `sanitizeProviderExport()` strips `userMemory`, `characterMemory`
  and `memory` from anything exported, and `userMemoryPromptLine()` is only
  added to the local prompt.

In the standalone app, `src/floating/characterRuntime.ts` maps real assistant
activity (`ask`, `speechProgress`, `speechDone`, `streamError`, ...) to Rem
events and owns the 15 s idle tick; `RemStatus.tsx` shows `Rem · <state>` and
the name field; `CharacterStudio.tsx` holds the Rem / Riya switcher, the
Safe / Adult toggle, the prompt editor and the custom variants. In BD-ai, call
`runtime.setActivity('thinking' | 'speaking' | 'reply' | 'error' | 'stopped')`
from your adapter and add `userMemoryPromptLine(memory)` to the system
prompt.

## 6. Theme

`src/floating/tokens.ts` already uses BD-ai's exact token names and values
(`text`, `textSecondary`, `textMuted`, `surface`, `background`, `primary`,
`onPrimary`, `border`, `error`). There is no `textPrimary` token. Every
TextView and chip in the Kotlin overlay sets an explicit `textColor` from
`FloatingAssistantPalette`, so Dark Mode never falls back to black text. Link
spans use `palette.primary`, which passes WCAG AA on `surface` in both themes.
Keep `FloatingAssistantPalette.kt` in sync if BD-ai palette values change.

## 6b. Permanent keystore signing (no more uninstalling)

The release build uses a permanent keystore when these four GitHub Actions
secrets exist. Without them it falls back to the debug key, so the build never
breaks.

| Secret | Value |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | the whole `bd-app.keystore` file, base64 encoded |
| `ANDROID_KEYSTORE_PASSWORD` | the store password |
| `ANDROID_KEY_ALIAS` | `bdapp` |
| `ANDROID_KEY_PASSWORD` | the key password |

How to make the key:

1. Run the **Generate permanent keystore (run once)** workflow from the
   Actions tab (manual `workflow_dispatch` only).
2. Download the `bd-signing-key-once` artifact within one day. It holds
   `keystore-base64.txt` and `credentials.txt`.
3. Add the four secrets in Settings → Secrets and variables → Actions.
4. Delete the artifact. Keep a private copy of the keystore: without it, a
   future build cannot update the installed app.

The workflow never prints a secret value. `build-apk.yml` decodes the key into
`$RUNNER_TEMP/bd-app.keystore`, passes the four environment variables to
Gradle, and deletes the temp file in an `if: always()` step.

`android/app/build.gradle` reads `ANDROID_KEYSTORE_FILE`,
`ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`.
`*.keystore`, `*.jks` and `keystore.properties` are gitignored (except
`debug.keystore`).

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
- The **Open App** button and the quick-menu **Settings** action both use the
  Android launcher intent for the package.

## 8. Bubble gestures, notifications and system surfaces

- **AntiGem "Pet" bubble:** there is no drag-to-`×` close target. Dragging only
  moves the bubble and snaps it to the left or right edge; Hide and Stop live
  in the quick menu and the notification. When the bubble is minimized and the
  assistant is busy (or has a reply), `OverlayPetPillView` shows a small
  `#CC111318` pill with white `#FFFFFF` text right beside the bubble on the
  inward side: `Thinking…`, `Searching web…`, `Speaking…` or a 1–2 line
  preview of the newest reply. It is touch-through and hides about 5 s after
  speech ends. Position and text rules live in `src/floating/petPill.ts`.
- **Rem character, not a circle:** `OverlayBubbleView` has no circular
  background, no border ring and no letter badge. `RemCharacterRenderer.kt`
  draws a chibi maid (sky-blue bob with the long bang, pink X hairpin and
  ribbon, white frilled headband, one big blue eye, black dress, white
  apron) straight on the Canvas at 72 : 100 width to height. She is 84 dp
  tall by default (64–120 dp from the size slider). Her idle bob, blink,
  speaking mouth, thinking tilt and sparkles come from one `ValueAnimator`
  on a `LAYER_TYPE_HARDWARE` layer. The animator pauses when the bubble is
  hidden, detached, or the screen is off (`ACTION_SCREEN_OFF`).
- **Bubble size and opacity:** the app screen has **Bubble size**
  (64/72/84/96/120 dp, default 84) and **Bubble opacity** (40/60/80/100 %,
  default 100 %). Both are saved under `bd.floating.bubble.v1` and pushed
  immediately with `setBubbleAppearance(sizeDp, opacity)`; the service
  re-snaps the bubble to its edge with the new size.
- **One tap stops speech:** while Rem is speaking (`Speaking…` in the pill
  or TTS active), one tap on the bubble calls `FloatingAssistantTts.stop()`,
  clears the speech pill, sets the bubble state back to `idle` and returns
  Rem to Idle. The expanded card does not open. While TTS is silent, one tap
  still opens or closes the card. The rule lives in
  `src/floating/bubbleTap.ts` (`bubbleTapAction`) and is mirrored in
  `FloatingAssistantService.onBubbleTap()`. **Double tap** opens
  `OverlayQuickMenuView` (with **Hide bubble**). **Press and hold** reads the
  screen with the accessibility service and starts live speech recognition.
- **Custom `.gif` / `.png` avatar:** **Choose bubble image (.gif / .png)**
  accepts both. A GIF is kept as `filesDir/bubble_avatar.gif` (8 MB max) and
  played by `AnimatedImageDrawable` on Android 9+ only while the bubble is
  visible. A still image keeps its whole picture, aspect ratio and alpha,
  scaled to 256 px on the long side (no square crop), in
  `filesDir/bubble_avatar.png`. The bubble draws it uncropped and centred,
  and the two files replace each other. **Reset to Rem character** deletes
  both and Rem returns. React Native previews can show `.gif` because
  `android/app/build.gradle` adds `com.facebook.fresco:animated-gif:3.6.0`,
  matching the Fresco version of `react-native` 0.83.1.
- While holding, `OverlayCaptionView` shows a `#CC111318` pill under the status
  bar with white `#FFFFFF` live words (`Listening… <words>`).
- **Windowless voice (hold to talk):** on release the pill disappears, the card
  stays closed, the bubble stays minimized, the Pet pill shows `Thinking…` and
  the spoken prompt plus screen text is sent to the active provider. When the
  reply arrives it is spoken aloud with `FloatingAssistantTts`; tapping the
  bubble later opens the card to read or copy links. No reply ever forces the
  card open.
- **Minimized reply:** if the user sends a prompt in the card and taps outside
  to minimize while it is still thinking, the card stays minimized when the
  reply arrives and the answer is spoken aloud. The rule (speak only while the
  card is closed) is mirrored in `src/floating/petPill.ts`
  (`shouldSpeakMinimizedReply`).
- **Hide bubble** removes only the bubble window. The foreground service and
  its notification stay. The ongoing notification then reads `Bubble hidden.
  Tap Show bubble to restore.` with **Show bubble** and **Stop** actions only
  (the notification throttle key includes the hidden state, so it always
  posts). Tapping the notification body restores the bubble at once without
  opening the app. Content rules live in `src/floating/overlayNotification.ts`.
- Notification channel and IDs live in `FloatingAssistantNotifications.kt`:
  channel `bd_floating_assistant_overlay`, IDs **4100–4199** (overlay uses
  `4100`). This never collides with BD-ai's `4820` keep-alive service.
  `Service.onTimeout(startId, fgsType)` tears the overlays down and calls
  `stopSelf()`, so Android 15+ never leaves a ghost bubble.
- Quick Settings tile: `.floating.system.FloatingAssistantTileService` in
  `AndroidManifest.xml` with `BIND_QUICK_SETTINGS_TILE` and the
  `android.service.quicksettings.action.QS_TILE` intent filter. When the bubble
  runs, a tap stops it; when it is stopped, the tile calls
  `startActivityAndCollapse(PendingIntent)` with `FLAG_IMMUTABLE` (API 34+) and
  `unlockAndRun` when locked. Change `MainActivity` in the tile to BD-ai's
  activity when merging.
- Share sheet: `MainActivity` has an `ACTION_SEND` (`text/plain`) intent filter
  and `launchMode="singleTask"`. `onCreate` and `onNewIntent` both call
  `FloatingAssistantShared.set(text)` and then clear `intent.action`, so a
  rotation or resume never replays the share. The app shows the text with four
  quick chips (Summarize, Explain, Key points, Search web); a chip calls
  `prefillPrompt()` and never sends silently. Add
  `FLAG_GRANT_READ_URI_PERMISSION` if you forward `EXTRA_STREAM` yourself.
## 9. Speed pass, keyboard fix, persistence and local app launch

- **Streaming stays smooth:** `src/floating/streamThrottle.ts` batches token
  updates to one paint per 76 ms before they touch the store or the bridge;
  the service coalesces `showStreamChunk` the same way and never re-renders
  the full transcript per character.
- **App index:** `FloatingAppIndex.kt` keeps launchable labels and packages
  in RAM from service start, refreshes only on package add/remove/change, and
  serves `open_app_name` in a few string compares. `Read screen` now skips
  invisible nodes and is bounded to depth 30 / 1200 nodes.
- **TTS is warmed:** the service creates `FloatingAssistantTts` in
  `onCreate()`, so the first reply does not wait for engine init.
- **Debounced storage:** `persistSettings`, `persistNotes`, `persistHistory`
  and `persistProviderState` write 300 ms after the last change, newest value
  per key. `flushStorageWrites()` writes everything at once.
- **Keyboard flicker:** the card is anchored at
  `Gravity.TOP or Gravity.CENTER_HORIZONTAL` with
  `y = statusBarHeight + 12 dp` and is **never** moved for the IME. A
  `ViewCompat.setOnApplyWindowInsetsListener` reads
  `WindowInsetsCompat.Type.ime()` and only shrinks the reply `ScrollView`
  when the height changes by more than 8 px. The old layout-change →
  `updateViewLayout` loop is gone, so the card cannot flash or drop behind
  Gboard.
- **Chat persistence:** finished pairs are saved in private preferences
  (`chat_transcript`, last 20 pairs). Collapsing the card, or Android
  restarting the service, shows the same chat and the reply, never the empty
  welcome text. A minimized `Thinking…` ask keeps its prompt locally.
- **Instant Stop:** `Stop` leaves `Thinking…` immediately (state `idle`,
  button back to `Send`) and still keeps any streamed text; a 2.5 s watchdog
  commits the partial answer if the host never answers.
- **Local `open <app>`:** with safe phone actions on, `open YouTube`,
  `launch Chrome` and `open YouTube app` are matched in
  `FloatingAssistantService.tryLocalAppLaunch()` before the model call and
  launch from the app index with `Opening YouTube…` in the pill. Sensitive
  apps still ask for one tap.
- **Notification actions:** the ongoing notification always has explicit
  `Show bubble` and `Stop` actions (plus `Stop reply` and `New chat` while
  the bubble is shown), all with `PendingIntent.FLAG_IMMUTABLE`.
- Card replies are cleaned with `FloatingReplyFormat` (no raw `**`, `###` or
  backticks; headings without a space and bold across lines are handled too)
  and source chips are compact: `Sources (2): [1] example.com ·
  [2] example.org`, where each chip is tappable. `src/web/webResearch.ts`
  builds that one-line footer. The reply view scrolls to the first line of the
  newest answer instead of the end. The app screen's **Last reply preview**
  runs `markdownToDisplayText` as well.
- Keyboard: the card listens for IME insets, re-runs the shift after every
  layout pass (heights are only real then), falls back to
  `getWindowVisibleDisplayFrame` when an overlay reports no insets, shrinks the
  reply viewport to at most 132 dp and moves the card above the keyboard, so
  the input box, **Send** and the whole action bar stay tappable.
- **Model capability badges:** `Choose a model` shows compact **Images**,
  **Reasoning** and **Tools** pills next to **FREE** and `128k ctx`. Detection
  lives in `src/floating/modelCapabilities.ts`: `/models` metadata
  (`supported_parameters` with `tools`/`tool_choice` or
  `reasoning`/`include_reasoning`, `capabilities`, `input_modalities` /
  `architecture.input_modalities` with `image`) plus model-ID hints. Tap a
  badge to override it; overrides are saved on the phone under
  `bd.floating.capabilities.v1` and win over detection.
- **Model count:** the loaded list is saved twice (profile cache and
  `bd.floating.models.v1` via `src/floating/modelCache.ts`), so
  `Models: Connected · N models loaded` survives restarts and profile writes.
- **Test connection:** models check ≤ 10 s, chat/key ping ≤ 8 s (12 s total),
  keyless profiles skip the key ping, a 400/415/422/500 gets one retry with a
  minimal probe body (`shouldRetryMinimalProbe`), and `api/v1` gateways also
  try the version-free `/models` candidate.
- Stop is immediate: the host resolves the turn at once (`stopState.ts` keeps a
  partial answer, otherwise fails with `Stopped.`), and the service has a 2.5 s
  safety reset, so the header never stays on `Stopping…`.
- Web search chip now cycles `Web: Off` → `Web: Auto` → `Web: On`. Auto is the
  default: greetings and short chat turns skip the search, live-fact questions
  (news, weather, prices, scores, current info) search. The rule lives in
  `src/floating/webAuto.ts`.
