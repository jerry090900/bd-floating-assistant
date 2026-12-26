import React, { useCallback, useEffect, useState } from 'react';
import {
  AppState,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  floatingBridge,
  isFloatingNativeAvailable,
} from './src/floating/bridge';
import { useFloatingStore } from './src/floating/floatingStore';
import { connectFloatingHost } from './src/floating/hostController';
import {
  ProviderPanel,
  type ConnectionBanner,
} from './src/floating/ProviderPanel';
import {
  persistHistory,
  persistNotes,
  persistSettings,
  readStorageValue,
  writeStorageValue,
} from './src/floating/storage';
import {
  EMPTY_MEMORY_INFO,
  formatRamBadge,
  normalizeMemoryInfo,
  usedRamPercent,
  type MemoryInfo,
} from './src/floating/memoryFormat';
import {
  SHARE_CHIPS,
  buildSharedPrompt,
  sharedPreview,
  type ShareChip,
} from './src/floating/shareText';
import {
  BUBBLE_OPACITY_OPTIONS,
  BUBBLE_SIZE_OPTIONS,
  BUBBLE_STORAGE_KEY,
  formatBubbleOpacity,
  formatBubbleSize,
  parseBubbleSettings,
} from './src/floating/bubbleSettings';
import {
  DEFAULT_OVERLAY_STYLE,
  EDGE_HANDLE_HEIGHT_OPTIONS,
  EDGE_HANDLE_OPACITY_OPTIONS,
  OVERLAY_STYLE_OPTIONS,
  OVERLAY_STYLE_STORAGE_KEY,
  formatEdgeHandleHeight,
  formatEdgeHandleOpacity,
  normalizeOverlayStyle,
  overlayStyleLabel,
  parseOverlayStyle,
  serializeOverlayStyle,
  type OverlayStyleSettings,
} from './src/floating/overlayStyle';
import { markdownToDisplayText } from './src/floating/replyFormat';
import {
  DEFAULT_WEB_SEARCH_PREFS,
  WEB_SEARCH_MODES,
  loadWebSearchPrefs,
  persistWebSearchPrefs,
  webModeLabel,
  type WebSearchPrefs,
} from './src/floating/webSearchPrefs';
import { AssistantStudio } from './src/assistants/AssistantStudio';
import {
  DebugLogsScreen,
  attachDebugLogSink,
  createNativeDebugSink,
  debugLog,
  installDebugConsole,
} from './src/debug';
import {
  DEFAULT_PERSONA_STATE,
  allPresets,
  buildPersonaStateBackup,
  findPreset,
  parsePersonaStateBackup,
  addCustomPreset,
  loadPersonaState,
  removeCustomPreset,
  savePersonaState,
  selectPreset,
  updateCustomPreset,
  type PersonaPreset,
  type PersonaState,
} from './src/personas';
import {
  FLOATING_RADIUS,
  FLOATING_SPACING,
  getFloatingColors,
  FloatingThemeColors,
} from './src/floating/tokens';
import type { FloatingThemeMode } from './src/floating/types';

interface ActionButtonProps {
  label: string;
  onPress: () => void;
  colors: FloatingThemeColors;
  variant?: 'primary' | 'secondary' | 'danger';
  disabled?: boolean;
  fullWidth?: boolean;
  testID?: string;
}

function ActionButton({
  label,
  onPress,
  colors,
  variant = 'primary',
  disabled = false,
  fullWidth = false,
  testID,
}: ActionButtonProps): React.JSX.Element {
  const backgroundColor =
    variant === 'primary'
      ? colors.primary
      : variant === 'danger'
        ? colors.error
        : colors.surfaceLight;
  const textColor =
    variant === 'secondary' ? colors.text : colors.onPrimary;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        fullWidth ? styles.buttonFullWidth : null,
        {
          backgroundColor,
          borderColor: variant === 'secondary' ? colors.border : backgroundColor,
          opacity: disabled ? 0.45 : pressed ? 0.78 : 1,
        },
      ]}>
      <Text
        style={[
          styles.buttonText,
          { color: textColor },
          fullWidth ? styles.buttonTextLarge : null,
        ]}>
        {label}
      </Text>
    </Pressable>
  );
}

function PermissionRow({
  title,
  caption,
  buttonLabel,
  onPress,
  colors,
  granted,
  testID,
}: {
  title: string;
  caption: string;
  buttonLabel: string;
  onPress: () => void;
  colors: FloatingThemeColors;
  granted: boolean;
  testID?: string;
}): React.JSX.Element {
  return (
    <View style={styles.permissionRow}>
      <View style={styles.permissionText}>
        <Text style={[styles.rowTitle, { color: colors.text }]}>{title}</Text>
        <Text style={[styles.caption, { color: colors.textMuted }]}>
          {caption}
          {granted ? ' · Granted' : ' · Not granted'}
        </Text>
      </View>
      <ActionButton
        testID={testID}
        label={buttonLabel}
        onPress={onPress}
        colors={colors}
        variant="secondary"
      />
    </View>
  );
}

/** Persona presets use the same private on-device storage as the app. */
const personaStorage = {
  read: readStorageValue,
  write: writeStorageValue,
};

function ControlScreen(): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const themeMode = useFloatingStore(state => state.themeMode);
  const nativeStatus = useFloatingStore(state => state.nativeStatus);
  const statusMessage = useFloatingStore(state => state.statusMessage);
  const replyText = useFloatingStore(state => state.replyText);
  const isThinking = useFloatingStore(state => state.isThinking);
  const isGenerating = useFloatingStore(state => state.isGenerating);
  const settings = useFloatingStore(state => state.settings);
  const notes = useFloatingStore(state => state.notes);
  const messages = useFloatingStore(state => state.messages);
  const hydrated = useFloatingStore(state => state.hydrated);
  const setThemeMode = useFloatingStore(state => state.setThemeMode);
  const setNativeStatus = useFloatingStore(state => state.setNativeStatus);
  const setStatusMessage = useFloatingStore(state => state.setStatusMessage);
  const colors = getFloatingColors(themeMode);

  const [debugOpen, setDebugOpen] = useState(false);
  const [noteInput, setNoteInput] = useState('');
  const [webSearch, setWebSearch] = useState<WebSearchPrefs>(
    DEFAULT_WEB_SEARCH_PREFS,
  );
  const [memory, setMemory] = useState<MemoryInfo>(EMPTY_MEMORY_INFO);
  const [personaState, setPersonaState] =
    useState<PersonaState>(DEFAULT_PERSONA_STATE);
  const [personaName, setPersonaName] = useState('');
  const [personaPrompt, setPersonaPrompt] = useState('');
  // Set while a saved persona is being edited, so Save updates it in place.
  const [editingPersonaId, setEditingPersonaId] = useState('');
  const [sharedText, setSharedText] = useState('');
  const [overlayStyle, setOverlayStyle] =
    useState<OverlayStyleSettings>(DEFAULT_OVERLAY_STYLE);
  const [banner, setBanner] = useState<ConnectionBanner>({
    title: 'API key needed',
    body: 'Pick a provider profile, paste your API key, and save. Models load automatically.',
    tone: 'warning',
  });

  const refreshStatus = useCallback(async () => {
    const status = await floatingBridge.getStatus();
    setNativeStatus(status);
    return status;
  }, [setNativeStatus]);

  // Keep the status-bar padding even when the safe-area provider reports 0.
  const topInset = Math.max(insets.top, StatusBar.currentHeight ?? 0);

  const refreshMemory = useCallback(async () => {
    const info = await floatingBridge.getMemoryInfo();
    setMemory(normalizeMemoryInfo(info));
  }, []);

  const takeSharedText = useCallback(async () => {
    const text = await floatingBridge.consumeSharedText();
    if (text) {
      setSharedText(text);
      setStatusMessage('Shared text ready. Pick a quick action.');
    }
  }, [setStatusMessage]);

  // Debug logging runs in release builds too: the log viewer is always
  // reachable, and secrets are redacted before they reach the file.
  useEffect(() => {
    attachDebugLogSink(createNativeDebugSink());
    debugLog('[BOOT]', 'BD Floating Assistant UI mounted');
    const uninstallConsole = installDebugConsole();
    return () => {
      uninstallConsole();
    };
  }, []);

  useEffect(() => {
    const host = connectFloatingHost();
    refreshStatus();
    refreshMemory();
    takeSharedText();
    loadWebSearchPrefs()
      .then(prefs => setWebSearch(prefs))
      .catch(() => undefined);
    Promise.all([
      readStorageValue(OVERLAY_STYLE_STORAGE_KEY),
      readStorageValue(BUBBLE_STORAGE_KEY),
    ])
      .then(([styleRaw, bubbleRaw]) => {
        // Older builds saved the bubble size and opacity only.
        const legacy = parseBubbleSettings(bubbleRaw);
        const saved = styleRaw
          ? parseOverlayStyle(styleRaw)
          : normalizeOverlayStyle(legacy);
        setOverlayStyle(saved);
        if (isFloatingNativeAvailable()) {
          floatingBridge.setOverlayStyle(
            saved.mode,
            saved.sizeDp,
            saved.opacity,
            saved.edgeHeightDp,
            saved.edgeOpacity,
          );
        }
      })
      .catch(() => undefined);
    loadPersonaState(personaStorage)
      .then(state => setPersonaState(state))
      .catch(() => undefined);
    const appStateSubscription = AppState.addEventListener(
      'change',
      nextState => {
        if (nextState === 'active') {
          refreshStatus();
          refreshMemory();
          takeSharedText();
        }
      },
    );
    return () => {
      appStateSubscription.remove();
      host.disconnect();
    };
  }, [refreshMemory, refreshStatus, takeSharedText]);

  const handleOverlayPermission = useCallback(() => {
    if (!isFloatingNativeAvailable()) {
      setStatusMessage('Native module not available. Rebuild the app.');
      return;
    }
    floatingBridge.openOverlaySettings();
    setStatusMessage(
      "Turn on 'Display over other apps' for BD Floating Assistant, then come back.",
    );
  }, [setStatusMessage]);

  const handleNotificationPermission = useCallback(async () => {
    if (!isFloatingNativeAvailable()) {
      setStatusMessage('Native module not available. Rebuild the app.');
      return;
    }
    try {
      const status = await refreshStatus();
      if (status.notificationsRuntimeRequired) {
        const granted = await floatingBridge.requestNotificationPermission();
        await refreshStatus();
        setStatusMessage(
          granted
            ? 'Notifications allowed. The ongoing Stop notification can show.'
            : 'Notifications are still off. The bubble can work without them.',
        );
      } else {
        setStatusMessage('Notification status refreshed.');
      }
    } catch (error) {
      setStatusMessage(
        `Could not check notifications: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }, [refreshStatus, setStatusMessage]);

  const handleAudioPermission = useCallback(async () => {
    if (!isFloatingNativeAvailable()) {
      setStatusMessage('Native module not available. Rebuild the app.');
      return;
    }
    try {
      const granted = await floatingBridge.requestAudioPermission();
      await refreshStatus();
      setStatusMessage(
        granted
          ? 'Microphone allowed. Tap Mic in the floating card to talk.'
          : 'Microphone is off. Voice input needs it.',
      );
    } catch (error) {
      setStatusMessage(
        `Could not request microphone: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }, [refreshStatus, setStatusMessage]);

  const handleStart = useCallback(async () => {
    if (!isFloatingNativeAvailable()) {
      setStatusMessage('Native module not available. Rebuild the app.');
      return;
    }
    try {
      const status = await refreshStatus();
      if (!status.overlayPermission) {
        floatingBridge.openOverlaySettings();
        setStatusMessage(
          "Allow 'Display over other apps' first, then tap Start Floating Bubble again.",
        );
        return;
      }
      await floatingBridge.startOverlay(themeMode, settings.model);
      await refreshStatus();
      setStatusMessage(
        'Floating bubble started. Tap it to chat, drag it to move, long-press for quick actions.',
      );
    } catch (error) {
      setStatusMessage(
        `Could not start the bubble: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }, [refreshStatus, setStatusMessage, settings.model, themeMode]);

  const handleStop = useCallback(async () => {
    try {
      await floatingBridge.stopOverlay();
      await refreshStatus();
      setStatusMessage('Floating bubble stopped.');
    } catch (error) {
      setStatusMessage(
        `Could not stop the bubble: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }, [refreshStatus, setStatusMessage]);

  const handleThemeMode = useCallback(
    async (nextMode: FloatingThemeMode) => {
      setThemeMode(nextMode);
      if (nativeStatus.overlayRunning) {
        try {
          await floatingBridge.setTheme(nextMode);
        } catch (error) {
          setStatusMessage(
            `Theme updated in the app, but the bubble did not update: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
          return;
        }
      }
      setStatusMessage(`Theme preview set to ${nextMode}.`);
    },
    [nativeStatus.overlayRunning, setStatusMessage, setThemeMode],
  );

  const handleAddNote = useCallback(async () => {
    const clean = noteInput.trim();
    if (!clean) {
      return;
    }
    useFloatingStore.getState().addNote(clean);
    setNoteInput('');
    await persistNotes(useFloatingStore.getState().notes);
  }, [noteInput]);

  const handleRemoveNote = useCallback(async (id: string) => {
    useFloatingStore.getState().removeNote(id);
    await persistNotes(useFloatingStore.getState().notes);
  }, []);

  const updateWebSearch = useCallback(async (next: WebSearchPrefs) => {
    const saved = await persistWebSearchPrefs(next);
    setWebSearch(saved);
    if (isFloatingNativeAvailable()) {
      floatingBridge.setWebSearchMode(saved.mode);
    }
    setStatusMessage(
      saved.mode === 'off'
        ? 'Web search off.'
        : `Web: ${webModeLabel(saved.mode)}. Reads up to ${saved.maxPages} page(s).`,
    );
  }, [setStatusMessage]);

  const applyPersona = useCallback(
    async (preset: PersonaPreset) => {
      const next = selectPreset(personaState, preset.id);
      setPersonaState(next);
      await savePersonaState(personaStorage, next);
      const nextSettings = {
        ...useFloatingStore.getState().settings,
        systemPrompt: preset.systemPrompt,
      };
      useFloatingStore.getState().setSettings(nextSettings);
      await persistSettings(useFloatingStore.getState().settings);
      setStatusMessage(`Persona: ${preset.name}.`);
    },
    [personaState, setStatusMessage],
  );

  const handleSavePersona = useCallback(async () => {
    if (!personaName.trim() || !personaPrompt.trim()) {
      setStatusMessage('Add a preset name and a prompt first.');
      return;
    }
    const applyPrompt = async (prompt: string): Promise<void> => {
      useFloatingStore.getState().setSettings({
        ...useFloatingStore.getState().settings,
        systemPrompt: prompt,
      });
      await persistSettings(useFloatingStore.getState().settings);
    };
    if (editingPersonaId) {
      const edited = updateCustomPreset(personaState, editingPersonaId, {
        name: personaName,
        systemPrompt: personaPrompt,
      });
      setPersonaState(edited);
      await savePersonaState(personaStorage, edited);
      if (edited.activeId === editingPersonaId) {
        await applyPrompt(personaPrompt.trim());
      }
      setPersonaName('');
      setPersonaPrompt('');
      setEditingPersonaId('');
      setStatusMessage('Persona updated.');
      return;
    }
    const added = addCustomPreset(personaState, personaName, personaPrompt);
    if (added.presets.length === personaState.presets.length) {
      setStatusMessage('Preset limit reached. Remove one first.');
      return;
    }
    const created = added.presets[added.presets.length - 1];
    const activated = selectPreset(added, created.id);
    setPersonaState(activated);
    await savePersonaState(personaStorage, activated);
    await applyPrompt(created.systemPrompt);
    setPersonaName('');
    setPersonaPrompt('');
    setStatusMessage('Persona saved and switched on.');
  }, [
    editingPersonaId,
    personaName,
    personaPrompt,
    personaState,
    setStatusMessage,
  ]);

  const handleRemovePersona = useCallback(
    async (id: string) => {
      const next = removeCustomPreset(personaState, id);
      setPersonaState(next);
      await savePersonaState(personaStorage, next);
      if (editingPersonaId === id) {
        setEditingPersonaId('');
        setPersonaName('');
        setPersonaPrompt('');
      }
      setStatusMessage('Persona preset removed.');
    },
    [editingPersonaId, personaState, setStatusMessage],
  );

  const handleExportPersonas = useCallback(async () => {
    if (!isFloatingNativeAvailable()) {
      setStatusMessage('Rebuild the Android app to save a persona backup.');
      return;
    }
    try {
      const saved = await floatingBridge.savePersonaBackup(
        buildPersonaStateBackup(personaState),
      );
      setStatusMessage(
        saved ? 'Persona backup saved on this phone.' : 'Backup cancelled.',
      );
    } catch {
      setStatusMessage('Could not save the persona backup.');
    }
  }, [personaState, setStatusMessage]);

  const handleImportPersonas = useCallback(async () => {
    if (!isFloatingNativeAvailable()) {
      setStatusMessage('Rebuild the Android app to open a persona backup.');
      return;
    }
    try {
      const json = await floatingBridge.openPersonaBackup();
      if (json === null) {
        return;
      }
      const restored = parsePersonaStateBackup(json);
      setPersonaState(restored);
      await savePersonaState(personaStorage, restored);
      setStatusMessage('Personas restored on this phone.');
    } catch (error) {
      setStatusMessage(
        error instanceof Error ? error.message : 'Could not read the backup.',
      );
    }
  }, [setStatusMessage]);

  const handleCopyNote = useCallback(
    async (text: string) => {
      const copied = isFloatingNativeAvailable()
        ? await floatingBridge.writeClipboard(text)
        : false;
      setStatusMessage(copied ? 'Note copied.' : 'Could not copy the note.');
    },
    [setStatusMessage],
  );

  const handleShareChip = useCallback(
    (chip: ShareChip) => {
      const prompt = buildSharedPrompt(sharedText, chip);
      if (!prompt) {
        return;
      }
      setSharedText('');
      if (isFloatingNativeAvailable()) {
        floatingBridge.prefillPrompt(prompt);
        setStatusMessage('Shared text added to the floating card. Tap Send.');
      } else {
        setStatusMessage('Native module not available. Rebuild the app.');
      }
    },
    [setStatusMessage, sharedText],
  );

  const applyOverlayStyle = useCallback(
    async (next: OverlayStyleSettings) => {
      const clean = normalizeOverlayStyle(next);
      setOverlayStyle(clean);
      await writeStorageValue(
        OVERLAY_STYLE_STORAGE_KEY,
        serializeOverlayStyle(clean),
      );
      if (isFloatingNativeAvailable()) {
        floatingBridge.setOverlayStyle(
          clean.mode,
          clean.sizeDp,
          clean.opacity,
          clean.edgeHeightDp,
          clean.edgeOpacity,
        );
      }
      setStatusMessage(`${overlayStyleLabel(clean.mode)} ready.`);
    },
    [setStatusMessage],
  );

  const handleNewChat = useCallback(async () => {
    useFloatingStore.getState().clearMessages();
    await persistHistory([]);
    floatingBridge.clearConversation();
    setStatusMessage('New chat started.');
  }, [setStatusMessage]);

  const notificationCaption = nativeStatus.notificationsRuntimeRequired
    ? 'Ongoing notification with Stop reply, New chat, Close'
    : 'Ongoing notification with quick actions';
  const bannerColor =
    banner.tone === 'error'
      ? colors.error
      : banner.tone === 'success'
        ? colors.success
        : banner.tone === 'info'
          ? colors.info
          : colors.warning;

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <StatusBar
        barStyle={themeMode === 'dark' ? 'light-content' : 'dark-content'}
        backgroundColor={colors.background}
      />
      <ScrollView
        style={styles.screen}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: topInset + FLOATING_SPACING.md,
            paddingBottom: insets.bottom + FLOATING_SPACING.lg * 2,
          },
        ]}>
        <Text style={[styles.title, { color: colors.text }]}>
          BD Floating Assistant
        </Text>
        <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
          BD Assistant, a neutral floating AI assistant with streaming replies,
          voice input and system text-to-speech.
        </Text>

        <View
          style={[
            styles.note,
            {
              backgroundColor: colors.surface,
              borderColor: bannerColor,
            },
          ]}>
          <Text
            testID="connection-banner-title"
            style={[styles.noteTitle, { color: bannerColor }]}>
            {banner.title}
          </Text>
          <Text
            testID="connection-banner-body"
            style={[styles.noteBody, { color: colors.textSecondary }]}>
            {banner.body}
          </Text>
        </View>

        <View
          style={[
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}>
          <Text style={[styles.cardTitle, { color: colors.text }]}>
            Diagnostics
          </Text>
          <Text style={[styles.caption, { color: colors.textMuted }]}>
            Open the on-device log to see why the bubble, a pack or a model
            failed. Logs stay on this phone until you share them.
          </Text>
          <View style={styles.buttonGap} />
          <ActionButton
            testID="open-debug-logs"
            label="Debug Logs"
            onPress={() => setDebugOpen(true)}
            colors={colors}
            variant="secondary"
          />
        </View>

        <AssistantStudio
          colors={colors}
          activeName={
            findPreset(personaState.activeId, personaState.presets).name
          }
          overlayRunning={nativeStatus.overlayRunning}
          onToggleShow={next => {
            (next ? handleStart() : handleStop()).catch(() => undefined);
          }}
          onStatus={setStatusMessage}
          onActivated={() => {
            applyOverlayStyle({ ...overlayStyle, mode: 'character' }).catch(
              () => undefined,
            );
          }}
        />

        <View
          style={[
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}>
          <Text style={[styles.cardTitle, { color: colors.text }]}>
            Permissions
          </Text>
          <PermissionRow
            testID="overlay-permission-button"
            title="Display over other apps"
            caption="Needed for the floating bubble"
            buttonLabel={nativeStatus.overlayPermission ? 'Open' : 'Allow'}
            onPress={handleOverlayPermission}
            colors={colors}
            granted={nativeStatus.overlayPermission}
          />
          <View style={[styles.divider, { backgroundColor: colors.border }]} />
          <PermissionRow
            testID="notification-permission-button"
            title="Notifications"
            caption={notificationCaption}
            buttonLabel={
              nativeStatus.notificationsRuntimeRequired
                ? nativeStatus.notificationPermission
                  ? 'Allowed'
                  : 'Allow'
                : 'Refresh'
            }
            onPress={handleNotificationPermission}
            colors={colors}
            granted={nativeStatus.notificationPermission}
          />
          <View style={[styles.divider, { backgroundColor: colors.border }]} />
          <PermissionRow
            testID="audio-permission-button"
            title="Microphone"
            caption="Needed for voice input (Mic button)"
            buttonLabel={nativeStatus.audioPermission ? 'Allowed' : 'Allow'}
            onPress={handleAudioPermission}
            colors={colors}
            granted={nativeStatus.audioPermission}
          />
          <View style={[styles.divider, { backgroundColor: colors.border }]} />
          <PermissionRow
            testID="accessibility-permission-button"
            title="Screen reader (optional)"
            caption="Reads the screen only when you tap Read screen"
            buttonLabel={nativeStatus.accessibilityEnabled ? 'On' : 'Open'}
            onPress={() => floatingBridge.openAccessibilitySettings()}
            colors={colors}
            granted={nativeStatus.accessibilityEnabled}
          />
        </View>

        <View
          style={[
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}>
          <Text style={[styles.cardTitle, { color: colors.text }]}>
            API settings
          </Text>
          <ProviderPanel
            colors={colors}
            onBannerChange={setBanner}
            onStatusMessage={setStatusMessage}
          />
        </View>

        <View
          style={[
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}>
          <Text style={[styles.cardTitle, { color: colors.text }]}>
            Web search
          </Text>
          <Text style={[styles.caption, { color: colors.textMuted }]}>
            Auto is the default: greeter turns like "hi" stay fast, and only
            live-fact questions (news, weather, prices, scores) search
            DuckDuckGo and read 1-2 pages. On always searches, Off never does.
            The floating card chip cycles Off/Auto/On too.
          </Text>
          <View style={styles.permissionRow}>
            <View style={styles.permissionText}>
              <Text style={[styles.rowTitle, { color: colors.text }]}>
                Web search
              </Text>
              <Text style={[styles.caption, { color: colors.textMuted }]}>
                {webModeLabel(webSearch.mode)} · keyless DuckDuckGo
              </Text>
            </View>
          </View>
          <View style={styles.themeRow}>
            {WEB_SEARCH_MODES.map(mode => (
              <Pressable
                key={mode}
                testID={`web-search-mode-${mode}`}
                accessibilityRole="button"
                accessibilityState={{ selected: webSearch.mode === mode }}
                onPress={() => {
                  updateWebSearch({ ...webSearch, mode }).catch(() => undefined);
                }}
                style={[
                  styles.themeOption,
                  {
                    backgroundColor:
                      webSearch.mode === mode ? colors.primary : colors.surfaceLight,
                    borderColor: colors.border,
                  },
                ]}>
                <Text
                  style={[
                    styles.themeOptionText,
                    {
                      color:
                        webSearch.mode === mode ? colors.onPrimary : colors.text,
                    },
                  ]}>
                  {mode === 'auto' ? 'Auto' : mode === 'on' ? 'On' : 'Off'}
                </Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.buttonGap} />
          <Text style={[styles.caption, { color: colors.textSecondary }]}>
            Pages to read per question
          </Text>
          <View style={styles.themeRow}>
            {[0, 1, 2].map(pages => (
              <Pressable
                key={pages}
                testID={`web-search-pages-${pages}`}
                accessibilityRole="button"
                accessibilityState={{ selected: webSearch.maxPages === pages }}
                onPress={() => {
                  updateWebSearch({ ...webSearch, maxPages: pages }).catch(
                    () => undefined,
                  );
                }}
                style={[
                  styles.themeOption,
                  {
                    backgroundColor:
                      webSearch.maxPages === pages
                        ? colors.primary
                        : colors.surfaceLight,
                    borderColor: colors.border,
                  },
                ]}>
                <Text
                  style={[
                    styles.themeOptionText,
                    {
                      color:
                        webSearch.maxPages === pages
                          ? colors.onPrimary
                          : colors.text,
                    },
                  ]}>
                  {pages === 0 ? 'Links only' : `${pages} page${pages === 1 ? '' : 's'}`}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        {sharedText ? (
          <View
            style={[
              styles.card,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}>
            <Text style={[styles.cardTitle, { color: colors.text }]}>
              Shared text
            </Text>
            <Text style={[styles.caption, { color: colors.textMuted }]}>
              {sharedPreview(sharedText, 140)}
            </Text>
            <View style={styles.themeRow}>
              {SHARE_CHIPS.map(chip => (
                <Pressable
                  key={chip}
                  testID={`share-chip-${chip.toLowerCase().replace(/\s+/g, '-')}`}
                  accessibilityRole="button"
                  accessibilityLabel={chip}
                  onPress={() => handleShareChip(chip)}
                  style={[
                    styles.themeOption,
                    { backgroundColor: colors.surfaceLight, borderColor: colors.border },
                  ]}>
                  <Text style={[styles.caption, { color: colors.text }]}>{chip}</Text>
                </Pressable>
              ))}
            </View>
            <View style={styles.buttonGap} />
            <ActionButton
              label="Dismiss"
              onPress={() => setSharedText('')}
              colors={colors}
              variant="secondary"
            />
          </View>
        ) : null}

        <View
          style={[
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}>
          <Text style={[styles.cardTitle, { color: colors.text }]}>
            Persona presets
          </Text>
          <Text style={[styles.caption, { color: colors.textMuted }]}>
            Pick a style for the answers. A persona only changes the system
            prompt. It stays on this phone, and it never goes into a provider
            config export.
          </Text>
          {allPresets(personaState.presets).map(preset => (
            <View
              key={preset.id}
              style={[styles.noteRow, { borderColor: colors.borderLight }]}>
              <View style={styles.permissionText}>
                <Text style={[styles.rowTitle, { color: colors.text }]}>
                  {preset.name}
                  {personaState.activeId === preset.id ? ' · active' : ''}
                </Text>
                <Text style={[styles.caption, { color: colors.textMuted }]}>
                  {preset.description}
                </Text>
              </View>
              <ActionButton
                testID={`persona-use-${preset.id}`}
                label="Use"
                onPress={() => {
                  applyPersona(preset).catch(() => undefined);
                }}
                colors={colors}
                variant="secondary"
                disabled={personaState.activeId === preset.id}
              />
              {preset.builtIn ? null : (
                <>
                  <Pressable
                    testID={`persona-edit-${preset.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={`Edit ${preset.name}`}
                    onPress={() => {
                      setEditingPersonaId(preset.id);
                      setPersonaName(preset.name);
                      setPersonaPrompt(preset.systemPrompt);
                    }}
                    style={styles.favoriteRemove}>
                    <Text style={[styles.linkText, { color: colors.primary }]}>
                      Edit
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${preset.name}`}
                    onPress={() => handleRemovePersona(preset.id)}
                    style={styles.favoriteRemove}>
                    <Text style={[styles.linkText, { color: colors.error }]}>
                      Remove
                    </Text>
                  </Pressable>
                </>
              )}
            </View>
          ))}
          <TextInput
            testID="persona-name-input"
            value={personaName}
            onChangeText={setPersonaName}
            placeholder={editingPersonaId ? 'Persona name' : 'New persona name'}
            placeholderTextColor={colors.textMuted}
            selectionColor={colors.primary}
            style={[
              styles.input,
              {
                color: colors.text,
                backgroundColor: colors.surfaceLight,
                borderColor: colors.border,
                marginTop: FLOATING_SPACING.sm,
              },
            ]}
          />
          <TextInput
            testID="persona-prompt-input"
            value={personaPrompt}
            onChangeText={setPersonaPrompt}
            placeholder="System prompt for this persona"
            placeholderTextColor={colors.textMuted}
            selectionColor={colors.primary}
            multiline
            style={[
              styles.input,
              styles.personaPromptInput,
              {
                color: colors.text,
                backgroundColor: colors.surfaceLight,
                borderColor: colors.border,
              },
            ]}
          />
          <View style={styles.buttonGap} />
          <ActionButton
            testID="persona-save-button"
            fullWidth
            label={editingPersonaId ? 'Update persona' : 'Save persona'}
            onPress={() => {
              handleSavePersona().catch(() => undefined);
            }}
            colors={colors}
            variant="secondary"
          />
          <View style={styles.personaBackupRow}>
            <ActionButton
              testID="persona-backup-save"
              label="Save persona backup"
              onPress={() => {
                handleExportPersonas().catch(() => undefined);
              }}
              colors={colors}
              variant="secondary"
            />
            <ActionButton
              testID="persona-backup-open"
              label="Restore persona backup"
              onPress={() => {
                handleImportPersonas().catch(() => undefined);
              }}
              colors={colors}
              variant="secondary"
            />
          </View>
          {editingPersonaId ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel editing this persona"
              onPress={() => {
                setEditingPersonaId('');
                setPersonaName('');
                setPersonaPrompt('');
              }}
              style={styles.favoriteRemove}>
              <Text style={[styles.linkText, { color: colors.textSecondary }]}>
                Cancel edit
              </Text>
            </Pressable>
          ) : null}
        </View>

        <View
          style={[
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}>
          <Text style={[styles.cardTitle, { color: colors.text }]}>
            Phone memory
          </Text>
          <Text testID="ram-badge" style={[styles.statusLabel, { color: colors.text }]}>
            {formatRamBadge(memory)}
          </Text>
          <Text style={[styles.caption, { color: colors.textMuted }]}>
            {memory.totalRamMb > 0
              ? `${usedRamPercent(memory)}% used now. The bubble needs very little RAM.`
              : 'Memory info is not available on this build.'}
          </Text>
          <View style={styles.buttonGap} />
          <ActionButton
            testID="ram-refresh-button"
            label="Refresh RAM"
            onPress={() => {
              refreshMemory().catch(() => undefined);
            }}
            colors={colors}
            variant="secondary"
          />
        </View>

        <View
          style={[
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}>
          <Text style={[styles.cardTitle, { color: colors.text }]}>
            Remembered notes
          </Text>
          <Text style={[styles.caption, { color: colors.textMuted }]}>
            Tap "Pin note" in the floating card to save a reply, or add a note
            here. Notes stay on this phone and are sent to the model as extra
            context.
          </Text>
          <View style={styles.noteInputRow}>
            <TextInput
              testID="note-input"
              value={noteInput}
              onChangeText={setNoteInput}
              placeholder="Remember this…"
              placeholderTextColor={colors.textMuted}
              selectionColor={colors.primary}
              style={[
                styles.input,
                styles.noteInput,
                {
                  color: colors.text,
                  backgroundColor: colors.surfaceLight,
                  borderColor: colors.border,
                },
              ]}
            />
            <ActionButton
              testID="add-note-button"
              label="Add"
              onPress={handleAddNote}
              colors={colors}
            />
          </View>
          {notes.length === 0 ? (
            <Text style={[styles.caption, { color: colors.textMuted }]}>
              No notes yet.
            </Text>
          ) : (
            notes
              .slice()
              .reverse()
              .map(note => (
                <View
                  key={note.id}
                  style={[
                    styles.noteRow,
                    { borderColor: colors.borderLight },
                  ]}>
                  <Text style={[styles.noteRowText, { color: colors.text }]}>
                    {note.text}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Copy note"
                    onPress={() => {
                      handleCopyNote(note.text).catch(() => undefined);
                    }}
                    style={styles.favoriteRemove}>
                    <Text style={[styles.linkText, { color: colors.primary }]}>
                      Copy
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Remove note"
                    onPress={() => handleRemoveNote(note.id)}
                    style={styles.favoriteRemove}>
                    <Text style={[styles.linkText, { color: colors.error }]}>
                      Remove
                    </Text>
                  </Pressable>
                </View>
              ))
          )}
        </View>

        <View
          style={[
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}>
          <Text style={[styles.cardTitle, { color: colors.text }]}>
            Conversation
          </Text>
          <Text style={[styles.caption, { color: colors.textMuted }]}>
            {messages.length === 0
              ? 'No messages saved yet.'
              : `${messages.length} of the last 20 messages are kept for context.`}
          </Text>
          <View style={styles.buttonGap} />
          <ActionButton
            testID="new-chat-button"
            fullWidth
            label="New Chat"
            onPress={handleNewChat}
            colors={colors}
            variant="secondary"
          />
        </View>

        <View
          style={[
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}>
          <Text style={[styles.cardTitle, { color: colors.text }]}>
            Theme preview
          </Text>
          <Text style={[styles.caption, { color: colors.textMuted }]}>
            The floating bubble and reply card sync with this choice.
          </Text>
          <View style={styles.themeRow}>
            <Pressable
              testID="theme-dark"
              accessibilityRole="button"
              accessibilityState={{ selected: themeMode === 'dark' }}
              onPress={() => handleThemeMode('dark')}
              style={[
                styles.themeOption,
                {
                  backgroundColor:
                    themeMode === 'dark' ? colors.primary : colors.surfaceLight,
                  borderColor: colors.border,
                },
              ]}>
              <Text
                style={[
                  styles.themeOptionText,
                  {
                    color:
                      themeMode === 'dark' ? colors.onPrimary : colors.text,
                  },
                ]}>
                Dark
              </Text>
            </Pressable>
            <Pressable
              testID="theme-light"
              accessibilityRole="button"
              accessibilityState={{ selected: themeMode === 'light' }}
              onPress={() => handleThemeMode('light')}
              style={[
                styles.themeOption,
                {
                  backgroundColor:
                    themeMode === 'light' ? colors.primary : colors.surfaceLight,
                  borderColor: colors.border,
                },
              ]}>
              <Text
                style={[
                  styles.themeOptionText,
                  {
                    color:
                      themeMode === 'light' ? colors.onPrimary : colors.text,
                  },
                ]}>
                Light
              </Text>
            </Pressable>
          </View>
          <Text style={[styles.previewText, { color: colors.text }]}>
            Primary text sample
          </Text>
          <Text style={[styles.previewMuted, { color: colors.textMuted }]}>
            Muted caption sample with WCAG AA contrast.
          </Text>
        </View>

        <View
          style={[
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}>
          <Text style={[styles.cardTitle, { color: colors.text }]}>
            Floating assistant
          </Text>
          <View style={styles.statusRow}>
            <View
              style={[
                styles.statusDot,
                {
                  backgroundColor: nativeStatus.overlayRunning
                    ? colors.success
                    : colors.textMuted,
                },
              ]}
            />
            <Text style={[styles.statusLabel, { color: colors.text }]}>
              {nativeStatus.overlayRunning
                ? 'Bubble is running'
                : 'Bubble is stopped'}
            </Text>
          </View>
          <Text style={[styles.caption, { color: colors.textMuted }]}>
            Live status: {statusMessage}
            {hydrated ? '' : ' · Loading saved settings…'}
          </Text>
          <Text style={[styles.caption, { color: colors.textMuted }]}>
            Tap to chat. Double tap for quick actions. Hold to talk. Drag it to
            either edge to snap it.
          </Text>
          <View style={styles.buttonGap} />
          <Text style={[styles.rowTitle, { color: colors.text }]}>
            Overlay style
          </Text>
          <Text style={[styles.caption, { color: colors.textMuted }]}>{
            OVERLAY_STYLE_OPTIONS.find(
              option => option.mode === overlayStyle.mode,
            )?.description ?? ''
          }</Text>
          <View style={styles.themeRow}>
            {OVERLAY_STYLE_OPTIONS.map(option => (
              <Pressable
                key={option.mode}
                testID={`overlay-style-${option.mode}`}
                accessibilityRole="button"
                accessibilityState={{
                  selected: overlayStyle.mode === option.mode,
                }}
                accessibilityLabel={`Overlay style ${option.label}`}
                onPress={() => {
                  applyOverlayStyle({ ...overlayStyle, mode: option.mode }).catch(
                    () => undefined,
                  );
                }}
                style={[
                  styles.themeOption,
                  {
                    backgroundColor:
                      overlayStyle.mode === option.mode
                        ? colors.primary
                        : colors.surfaceLight,
                    borderColor: colors.border,
                  },
                ]}>
                <Text
                  style={[
                    styles.themeOptionText,
                    {
                      color:
                        overlayStyle.mode === option.mode
                          ? colors.onPrimary
                          : colors.text,
                    },
                  ]}>
                  {option.label}
                </Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.buttonGap} />
          <Text style={[styles.rowTitle, { color: colors.text }]}>
            Bubble size
          </Text>
          <Text style={[styles.caption, { color: colors.textMuted }]}>{
            formatBubbleSize(overlayStyle.sizeDp)
          }</Text>
          <View style={styles.themeRow}>
            {BUBBLE_SIZE_OPTIONS.map(sizeDp => (
              <Pressable
                key={sizeDp}
                testID={`bubble-size-${sizeDp}`}
                accessibilityRole="button"
                accessibilityState={{ selected: overlayStyle.sizeDp === sizeDp }}
                accessibilityLabel={`Bubble size ${sizeDp} dp`}
                onPress={() => {
                  applyOverlayStyle({ ...overlayStyle, sizeDp }).catch(
                    () => undefined,
                  );
                }}
                style={[
                  styles.themeOption,
                  {
                    backgroundColor:
                      overlayStyle.sizeDp === sizeDp
                        ? colors.primary
                        : colors.surfaceLight,
                    borderColor: colors.border,
                  },
                ]}>
                <Text
                  style={[
                    styles.themeOptionText,
                    {
                      color:
                        overlayStyle.sizeDp === sizeDp
                          ? colors.onPrimary
                          : colors.text,
                    },
                  ]}>
                  {sizeDp}
                </Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.buttonGap} />
          <Text style={[styles.rowTitle, { color: colors.text }]}>
            Bubble opacity (Bubble and Character styles)
          </Text>
          <Text style={[styles.caption, { color: colors.textMuted }]}>{
            formatBubbleOpacity(overlayStyle.opacity)
          }</Text>
          <View style={styles.themeRow}>
            {BUBBLE_OPACITY_OPTIONS.map(opacity => (
              <Pressable
                key={opacity}
                testID={`bubble-opacity-${Math.round(opacity * 100)}`}
                accessibilityRole="button"
                accessibilityState={{ selected: overlayStyle.opacity === opacity }}
                accessibilityLabel={`Bubble opacity ${Math.round(
                  opacity * 100,
                )} percent`}
                onPress={() => {
                  applyOverlayStyle({ ...overlayStyle, opacity }).catch(
                    () => undefined,
                  );
                }}
                style={[
                  styles.themeOption,
                  {
                    backgroundColor:
                      overlayStyle.opacity === opacity
                        ? colors.primary
                        : colors.surfaceLight,
                    borderColor: colors.border,
                  },
                ]}>
                <Text
                  style={[
                    styles.themeOptionText,
                    {
                      color:
                        overlayStyle.opacity === opacity
                          ? colors.onPrimary
                          : colors.text,
                    },
                  ]}>
                  {Math.round(opacity * 100)}%
                </Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.buttonGap} />
          <Text style={[styles.rowTitle, { color: colors.text }]}>
            Edge handle size
          </Text>
          <Text style={[styles.caption, { color: colors.textMuted }]}>{
            formatEdgeHandleHeight(overlayStyle.edgeHeightDp)
          }</Text>
          <View style={styles.themeRow}>
            {EDGE_HANDLE_HEIGHT_OPTIONS.map(edgeHeightDp => (
              <Pressable
                key={edgeHeightDp}
                testID={`edge-height-${edgeHeightDp}`}
                accessibilityRole="button"
                accessibilityState={{
                  selected: overlayStyle.edgeHeightDp === edgeHeightDp,
                }}
                accessibilityLabel={`Edge handle size ${edgeHeightDp} dp`}
                onPress={() => {
                  applyOverlayStyle({ ...overlayStyle, edgeHeightDp }).catch(
                    () => undefined,
                  );
                }}
                style={[
                  styles.themeOption,
                  {
                    backgroundColor:
                      overlayStyle.edgeHeightDp === edgeHeightDp
                        ? colors.primary
                        : colors.surfaceLight,
                    borderColor: colors.border,
                  },
                ]}>
                <Text
                  style={[
                    styles.themeOptionText,
                    {
                      color:
                        overlayStyle.edgeHeightDp === edgeHeightDp
                          ? colors.onPrimary
                          : colors.text,
                    },
                  ]}>
                  {edgeHeightDp}
                </Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.buttonGap} />
          <Text style={[styles.rowTitle, { color: colors.text }]}>
            Edge idle opacity
          </Text>
          <Text style={[styles.caption, { color: colors.textMuted }]}>{
            formatEdgeHandleOpacity(overlayStyle.edgeOpacity)
          }</Text>
          <View style={styles.themeRow}>
            {EDGE_HANDLE_OPACITY_OPTIONS.map(edgeOpacity => (
              <Pressable
                key={edgeOpacity}
                testID={`edge-opacity-${Math.round(edgeOpacity * 100)}`}
                accessibilityRole="button"
                accessibilityState={{
                  selected: overlayStyle.edgeOpacity === edgeOpacity,
                }}
                accessibilityLabel={`Edge handle opacity ${Math.round(
                  edgeOpacity * 100,
                )} percent`}
                onPress={() => {
                  applyOverlayStyle({ ...overlayStyle, edgeOpacity }).catch(
                    () => undefined,
                  );
                }}
                style={[
                  styles.themeOption,
                  {
                    backgroundColor:
                      overlayStyle.edgeOpacity === edgeOpacity
                        ? colors.primary
                        : colors.surfaceLight,
                    borderColor: colors.border,
                  },
                ]}>
                <Text
                  style={[
                    styles.themeOptionText,
                    {
                      color:
                        overlayStyle.edgeOpacity === edgeOpacity
                          ? colors.onPrimary
                          : colors.text,
                    },
                  ]}>
                  {Math.round(edgeOpacity * 100)}%
                </Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.buttonGap} />
          <ActionButton
            testID="start-bubble-button"
            fullWidth
            label="Start Floating Bubble"
            onPress={handleStart}
            colors={colors}
            disabled={nativeStatus.overlayRunning}
          />
          <View style={styles.buttonGap} />
          <ActionButton
            testID="stop-bubble-button"
            fullWidth
            label="Stop Bubble"
            onPress={handleStop}
            colors={colors}
            variant="danger"
            disabled={!nativeStatus.overlayRunning}
          />
        </View>

        <View
          style={[
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}>
          <Text style={[styles.cardTitle, { color: colors.text }]}>
            Last reply preview
          </Text>
          <Text style={[styles.caption, { color: colors.textMuted }]}>
            {isGenerating
              ? 'Thinking…'
              : isThinking
                ? 'Reading screen…'
                : 'The floating card holds the full conversation.'}
          </Text>
          <Text style={[styles.replyPreview, { color: colors.text }]}>
            {replyText
              ? markdownToDisplayText(replyText)
              : 'No reply yet. Tap the bubble and ask a question.'}
          </Text>
        </View>
      </ScrollView>
      {debugOpen ? (
        <View
          style={[
            styles.debugOverlay,
            {
              backgroundColor: colors.background,
              paddingTop: topInset + FLOATING_SPACING.md,
              paddingBottom: insets.bottom + FLOATING_SPACING.md,
              paddingHorizontal: FLOATING_SPACING.md,
            },
          ]}>
          <DebugLogsScreen
            colors={colors}
            onClose={() => setDebugOpen(false)}
            actions={{
              copy: (text: string) => floatingBridge.writeClipboard(text),
              shareFile: () => floatingBridge.shareDebugLogFile(),
              clearFile: () => floatingBridge.clearDebugLog(),
            }}
          />
        </View>
      ) : null}
    </View>
  );
}

function App(): React.JSX.Element {
  return (
    <SafeAreaProvider>
      <ControlScreen />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  content: {
    paddingHorizontal: FLOATING_SPACING.md,
  },
  title: {
    fontSize: 26,
    fontWeight: '700',
    lineHeight: 32,
  },
  subtitle: {
    fontSize: 14,
    lineHeight: 20,
    marginTop: FLOATING_SPACING.xs,
  },
  note: {
    borderWidth: 1,
    borderRadius: FLOATING_RADIUS.md,
    padding: FLOATING_SPACING.md,
    marginTop: FLOATING_SPACING.md,
  },
  noteTitle: {
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 20,
  },
  noteBody: {
    fontSize: 13,
    lineHeight: 19,
    marginTop: FLOATING_SPACING.xs,
  },
  card: {
    borderWidth: 1,
    borderRadius: FLOATING_RADIUS.lg,
    padding: FLOATING_SPACING.md,
    marginTop: FLOATING_SPACING.md,
  },
  cardTitle: {
    fontSize: 17,
    fontWeight: '700',
    lineHeight: 23,
    marginBottom: FLOATING_SPACING.sm,
  },
  caption: {
    fontSize: 12,
    lineHeight: 17,
  },
  permissionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: FLOATING_SPACING.sm,
    paddingVertical: FLOATING_SPACING.xs,
  },
  permissionText: {
    flex: 1,
  },
  rowTitle: {
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 20,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: FLOATING_SPACING.sm,
  },
  button: {
    borderWidth: 1,
    borderRadius: FLOATING_RADIUS.md,
    paddingHorizontal: FLOATING_SPACING.md,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
  },
  buttonFullWidth: {
    alignSelf: 'stretch',
    paddingVertical: 14,
  },
  buttonText: {
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 18,
  },
  buttonTextLarge: {
    fontSize: 15,
    lineHeight: 20,
  },
  buttonGap: {
    height: FLOATING_SPACING.sm,
  },
  linkText: {
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 18,
  },
  personaBackupRow: {
    flexDirection: 'row',
    gap: FLOATING_SPACING.sm,
    marginTop: FLOATING_SPACING.sm,
  },
  favoriteRemove: {
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  noteInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: FLOATING_SPACING.sm,
    marginTop: FLOATING_SPACING.sm,
    marginBottom: FLOATING_SPACING.sm,
  },
  noteInput: {
    flex: 1,
  },
  input: {
    borderWidth: 1,
    borderRadius: FLOATING_RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    lineHeight: 20,
    minHeight: 44,
  },
  noteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: FLOATING_SPACING.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingVertical: FLOATING_SPACING.sm,
  },
  noteRowText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
  },
  themeRow: {
    flexDirection: 'row',
    gap: FLOATING_SPACING.sm,
    marginTop: FLOATING_SPACING.sm,
  },
  themeOption: {
    flex: 1,
    borderWidth: 1,
    borderRadius: FLOATING_RADIUS.md,
    paddingVertical: 10,
    alignItems: 'center',
  },
  themeOptionText: {
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 20,
  },
  previewText: {
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 20,
    marginTop: FLOATING_SPACING.md,
  },
  previewMuted: {
    fontSize: 12,
    lineHeight: 17,
    marginTop: FLOATING_SPACING.xs,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: FLOATING_SPACING.xs,
  },
  statusDot: {
    width: 10,
    height: 10,
    borderRadius: FLOATING_RADIUS.full,
    marginRight: FLOATING_SPACING.sm,
  },
  statusLabel: {
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 20,
  },
  replyPreview: {
    fontSize: 14,
    lineHeight: 20,
    marginTop: FLOATING_SPACING.sm,
  },
  debugOverlay: {
    ...StyleSheet.absoluteFillObject,
  },
  personaPromptInput: {
    minHeight: 90,
    marginTop: FLOATING_SPACING.sm,
    textAlignVertical: 'top',
  },
});

export default App;
