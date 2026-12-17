# Merge BD Floating Assistant into BD-ai

This guide is for a phone-only workflow. There is no Gradle or Android Studio
step on your side. Copy two folders, add a few lines, and wire the adapter.

## 1. Copy the two folders

Copy these folders from this repo into `jerry090900/BD-ai`:

1. `src/floating/` -> `src/floating/`
   (Keep the whole folder: `types.ts`, `tokens.ts`, `bridge.ts`,
   `hostController.ts`, `floatingStore.ts`, `mockAdapter.ts`,
   `playbackClock.ts`, `index.ts`.)

2. `android/app/src/main/java/com/bdfloating/floating/` ->
   `android/app/src/main/java/com/jerry090900/bd/floating/`

   In every copied `.kt` file, change only the first line:

   ```kotlin
   // from
   package com.bdfloating.floating
   // to
   package com.jerry090900.bd.floating
   ```

3. Also copy `android/app/src/main/res/drawable/ic_floating_notification.xml`
   to `android/app/src/main/res/drawable/ic_floating_notification.xml` in BD-ai.

Do not copy `MainActivity.kt`, `MainApplication.kt`, `App.tsx`, or Gradle files
from this standalone app. BD-ai already has its own.

## 2. Add these lines to `android/app/src/main/AndroidManifest.xml`

Inside `<manifest>`, make sure these permissions exist (BD-ai already has most
of them; add the missing ones only):

```xml
<uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW" />
<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE_SPECIAL_USE" />
```

Inside `<application>`, add this service block:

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

## 4. Replace the mock with real BD-ai wiring

Create one new file: `src/floating/bdAiAdapter.ts`.

```ts
// src/floating/bdAiAdapter.ts
import { floatingBridge } from './bridge';
import { resolveCapability } from '../services/providers/capabilityRouter';
import { useTtsPlayerStore } from '../stores/ttsPlayerStore';
import type { FloatingHostAdapter } from './types';

export function createBdAiAdapter(options: {
  /**
   * Your existing BD-ai chat send, wrapped so it resolves with the reply text.
   * BD-ai already sends chat turns in
   * src/screens/ChatScreen/useChatGenerationActions.ts (handleSendFn).
   * Call that same path with `prompt` and resolve with the final assistant text.
   */
  askInBdAi: (prompt: string) => Promise<string>;
}): FloatingHostAdapter {
  let activeSpeakId = 0;

  return {
    async onAsk(prompt, onChunk) {
      // BD-AI MERGE HOOK — onAsk -> capabilityRouter.ts / providerStore.ts
      // Pick the configured remote or on-device provider for chat.
      const route = await resolveCapability('chat');
      console.log('[floating] chat route:', route.providerId, route.isRemote);

      // Now run the normal BD-ai chat turn and return its reply text.
      const reply = await options.askInBdAi(prompt);
      onChunk?.(reply);
      return reply;
    },

    onSpeak(text, onProgress) {
      // BD-AI MERGE HOOK — onSpeak -> kokoroTts.ts
      // Kokoro voice only: af_bella is the default; af_nicole is removed.
      // There is ZERO Android system TTS fallback.
      const store = useTtsPlayerStore.getState();
      const speakId = ++activeSpeakId;
      store.setVoice('af_bella');

      const words = text.trim().split(/\s+/).filter(Boolean).length;
      const durationSec = Math.max(3, Math.ceil(words * 0.42));
      store.start(`floating-${Date.now()}`, text);

      return new Promise<void>(resolve => {
        const emit = () => {
          const state = useTtsPlayerStore.getState();
          const elapsedSec = Math.min(
            Math.max(0, state.elapsedSec ?? 0),
            durationSec,
          );
          onProgress?.({
            elapsedSec,
            durationSec,
            playing: state.speaking,
          });
        };

        emit();
        const unsubscribe = useTtsPlayerStore.subscribe(() => {
          if (speakId !== activeSpeakId) {
            unsubscribe();
            resolve();
            return;
          }
          emit();
          const state = useTtsPlayerStore.getState();
          if (!state.speaking && !state.loading) {
            unsubscribe();
            resolve();
          }
        });
      });
    },

    onStop() {
      // BD-AI MERGE HOOK — onStop -> ttsPlayerStore.ts
      activeSpeakId++;
      useTtsPlayerStore.getState().close();
    },

    onClose() {
      activeSpeakId++;
      useTtsPlayerStore.getState().close();
    },

    onOpenMainApp() {
      // Brings the BD-ai task back to the front (same launcher intent).
      floatingBridge.openMainApp();
    },
  };
}
```

Then edit `src/floating/hostController.ts` in BD-ai. Replace the body of
`createBdAiAdapter()` (keep `createMockAdapter` import for the
`MockFloatingAdapter` type):

```ts
import { createBdAiAdapter as buildBdAiAdapter } from './bdAiAdapter';
import { MockFloatingAdapter } from './mockAdapter';

// BD-AI MERGE HOOK: pass your existing BD-ai chat send function here.
export function createBdAiAdapter(): FloatingHostAdapter {
  return buildBdAiAdapter({
    askInBdAi: async (prompt: string) => {
      // TODO: replace this one line with your chat send wrapper:
      // call your existing handleSendFn/handleSend path with `prompt` and
      // resolve with the final assistant message text.
      throw new Error('Connect askInBdAi to BD-ai chat send');
    },
  });
}
```

Where to call it in BD-ai: keep `connectFloatingHost()` running once at app
level (inside `App.tsx`, next to your other root effects). Add the permission
and theme controls from this repo's `App.tsx` as a small "Floating assistant"
settings section, or copy the whole `ControlScreen` from `App.tsx` into its own
screen and call `floatingBridge.startOverlay(themeMode)` from the visible
screen. Android 15-17 requires starting the foreground service from a visible
Activity.

## 5. Theme

`src/floating/tokens.ts` already uses BD-ai's exact token names and values
(`text`, `textSecondary`, `textMuted`, `surface`, `background`, `primary`,
`onPrimary`, `border`, `error`). There is no `textPrimary` token. Every
TextView in the Kotlin overlay sets an explicit `textColor`, so Dark Mode never
falls back to black text. The Kotlin palette lives in
`FloatingAssistantPalette.kt`; keep it in sync if BD-ai palette values change.

## 6. Things to check in BD-ai after merging

- `handleSendFn` needs the chat conversation state. The simplest wrapper is a
  function in your app root that calls the same send path as the chat input and
  resolves when the assistant message text is ready.
- `askInBdAi` must return plain text. Strip Markdown only if your overlay should
  stay plain text; the card currently shows plain text.
- `onSpeak` starts the existing BD-ai TTS store, which also controls BD-ai's own
  read-aloud pill. That is expected until you decide how the two UIs should
  coordinate.
- Play/Pause in the overlay calls `onStop()` while speaking, and calls
  `onSpeak()` to restart from the beginning. Pause-resume in the middle needs a
  small BD-ai adapter change (the current host contract has no separate pause).
- The "Open App" button uses the Android launcher intent for the package, so it
  works for both the standalone app and BD-ai.
