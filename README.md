# BD Floating Assistant

A small standalone Android floating assistant prototype built with bare React
Native + TypeScript + Kotlin. It is designed to be copied into
`jerry090900/BD-ai` later. See [MERGE_INTO_BD_AI.md](MERGE_INTO_BD_AI.md).

## What it does (V1)

- Control screen with overlay permission, notification permission, Dark/Light
  theme preview, and Start/Stop buttons.
- System-wide draggable circular bubble (`TYPE_APPLICATION_OVERLAY`) that snaps
  to the left or right edge and stays inside status bar / gesture bar insets.
- Drag-to-dismiss `X` target at the bottom center with hover highlight and
  haptic feedback. Dropping the bubble removes all windows and stops the
  foreground service.
- Expandable prompt/reply card with a scrollable reply area, input + Send,
  Play/Pause row, `m:ss / m:ss` tabular timer, slim progress bar, "Open App",
  collapse and close buttons.
- Low-priority ongoing notification with a **Stop** action.
- Mock host adapter: simulated reply and a fake playback timer. No LLM, no
  Kokoro/ONNX weights, no microphone foreground service.

## Folder map

- `src/floating/` — bridge, host adapter contract, mock adapter, playback
  clock, Zustand store, theme tokens.
- `android/app/src/main/java/com/bdfloating/floating/` — Kotlin overlay
  service, bubble view, dismiss view, reply card, native module + package,
  palette, geometry, event names.
- `__tests__/floating/` — Jest tests for the mock adapter, playback clock and
  theme contrast.
- `.github/workflows/build-apk.yml` — cloud build of an installable arm64-v8a
  APK (debug-signed, release build with the JS bundle inside).

## Android OS safety

- `SYSTEM_ALERT_WINDOW`, `POST_NOTIFICATIONS`, `FOREGROUND_SERVICE`,
  `FOREGROUND_SERVICE_SPECIAL_USE` permissions.
- Service is `android:exported="false"`, `foregroundServiceType="specialUse"`,
  with the required `PROPERTY_SPECIAL_USE_FGS_SUBTYPE` property.
- `ServiceCompat.startForeground(...)` uses
  `FOREGROUND_SERVICE_TYPE_SPECIAL_USE` on API 34+.
- Started from the visible Activity only.
- Native libraries are packaged uncompressed (`useLegacyPackaging = false`)
  for 16 KB page devices.
- All views, listeners, animations and handlers are released in `onDestroy()`.

## Getting the APK on your phone

1. Push to `main` or open **Actions -> Build Android APK -> Run workflow**.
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
