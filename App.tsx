import React, { useCallback, useEffect, useState } from 'react';
import {
  AppState,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Switch,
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
import { persistHistory, persistNotes } from './src/floating/storage';
import {
  DEFAULT_WEB_SEARCH_PREFS,
  loadWebSearchPrefs,
  persistWebSearchPrefs,
  type WebSearchPrefs,
} from './src/floating/webSearchPrefs';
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

  const [noteInput, setNoteInput] = useState('');
  const [webSearch, setWebSearch] = useState<WebSearchPrefs>(
    DEFAULT_WEB_SEARCH_PREFS,
  );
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

  useEffect(() => {
    const host = connectFloatingHost();
    refreshStatus();
    loadWebSearchPrefs()
      .then(prefs => setWebSearch(prefs))
      .catch(() => undefined);
    const appStateSubscription = AppState.addEventListener(
      'change',
      nextState => {
        if (nextState === 'active') {
          refreshStatus();
        }
      },
    );
    return () => {
      appStateSubscription.remove();
      host.disconnect();
    };
  }, [refreshStatus]);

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
    setWebSearch(next);
    await persistWebSearchPrefs(next);
    if (isFloatingNativeAvailable()) {
      floatingBridge.setWebSearchEnabled(next.enabled);
    }
    setStatusMessage(
      next.enabled
        ? `Web search on. Reads up to ${next.maxPages} page(s) per question.`
        : 'Web search off.',
    );
  }, [setStatusMessage]);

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
            Default for new questions. Off keeps normal chats fast. On makes BD
            Assistant search DuckDuckGo and read 1-2 pages, then cite them as
            [1], [2]. You can also toggle it in the floating card.
          </Text>
          <View style={styles.permissionRow}>
            <View style={styles.permissionText}>
              <Text style={[styles.rowTitle, { color: colors.text }]}>
                Web search
              </Text>
              <Text style={[styles.caption, { color: colors.textMuted }]}>
                {webSearch.enabled ? 'On' : 'Off'} · keyless DuckDuckGo
              </Text>
            </View>
            <Switch
              testID="web-search-switch"
              accessibilityLabel="Web search"
              value={webSearch.enabled}
              onValueChange={enabled => {
                updateWebSearch({ ...webSearch, enabled }).catch(() => undefined);
              }}
              trackColor={{ false: colors.border, true: colors.primary }}
              thumbColor={webSearch.enabled ? colors.onPrimary : colors.surfaceLight}
            />
          </View>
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

        <View
          style={[
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}>
          <Text style={[styles.cardTitle, { color: colors.text }]}>
            Remembered notes
          </Text>
          <Text style={[styles.caption, { color: colors.textMuted }]}>
            Tap "Remember" in the floating card to save a reply, or add a note
            here. Notes are sent to the model as extra context.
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
            Floating bubble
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
            {replyText || 'No reply yet. Tap the bubble and ask a question.'}
          </Text>
        </View>
      </ScrollView>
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
});

export default App;
