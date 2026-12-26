# Feature Spec: Release-Accessible In-App Debug Log Viewer & Exporter

Status: implemented on `main` (BD Floating Assistant). Isolated in `src/debug/`
for a future merge into BD-ai.

## Problem

On a phone, a release build gives no console. When Rem does not register, the
card collapses, or a model request fails, the user has nothing to read and
nothing to send.

## Behaviour

1. **Logger** (`src/debug/debugLogger.ts`)
   - Captures `console.log/warn/error` and `debugLog(tag, message)`.
   - Line format: `HH:MM:SS [TAG] message`.
   - Tags: `[BOOT] [PACK] [OVERLAY] [MODEL] [WEB] [AGENT] [ERR] [DIAG]`.
   - Redacts `Authorization` headers, `Bearer ...`, `sk-...`, `apiKey=...`,
     `token=...` before storing or exporting.
   - Keeps the newest 500 entries in memory.
   - Mirrors lines to `filesDir/floating-debug.log` with an 800 ms debounce;
     the Kotlin side rotates the file near 500 KB.

2. **Native bridge** (`FloatingDebugLog.kt`, `FloatingAssistantModule.kt`)
   - Thread-safe file sink and in-memory ring on the Kotlin side.
   - `AssistantPackManager` writes `[PACK]`, `OverlayBubbleView` writes
     `[OVERLAY]` sprite load and fallback, the service writes window layout,
     the accessibility service writes `[AGENT]`.
   - Lines reach JS while the app is open (`FloatingAssistantDebugLog` event).

3. **UI** (`src/debug/DebugLogsScreen.tsx`, reached from `App.tsx`)
   - `Debug Logs` button in the main screen, shown in release builds.
   - Tap-to-toggle chips: `All [PACK] [OVERLAY] [MODEL] [AGENT] [ERR]`.
   - Case-insensitive search box with `X / Y lines` counter.
   - `Copy filtered` (disabled at 0 matches), `Copy All`, `Share`
     (`FileProvider` authority `.assistantfiles`), `Clear` (ring + file).

## Acceptance

- `npx tsc --noEmit`, `npx eslint .`, `npx jest --runInBand` pass.
- Jest covers the 500-entry cap, redaction, chip + substring filter,
  disabled/enabled `Copy filtered`, and `Clear`.
- `src/assistants/`, `src/personas/`, `src/web/`, `src/floating/` never import
  `src/debug/`.
