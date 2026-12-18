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
import { testConnection } from './src/floating/apiClient';
import {
  floatingBridge,
  isFloatingNativeAvailable,
} from './src/floating/bridge';
import { FloatingApiError, friendlyErrorMessage } from './src/floating/errors';
import { useFloatingStore } from './src/floating/floatingStore';
import { connectFloatingHost } from './src/floating/hostController';
import {
  FLOATING_PROVIDERS,
  findProviderByBaseUrl,
  getProviderPreset,
  providerNameForBaseUrl,
  type FloatingProviderId,
} from './src/floating/providers';
import {
  maskApiKey,
  MAX_FAVORITE_MODELS,
  normalizeSettings,
  toggleFavoriteModel,
  validateSettings,
} from './src/floating/settings';
import {
  persistHistory,
  persistNotes,
  persistSettings,
} from './src/floating/storage';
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

function Field({
  label,
  value,
  onChangeText,
  colors,
  placeholder,
  secureTextEntry,
  keyboardType,
  multiline,
  testID,
}: {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  colors: FloatingThemeColors;
  placeholder?: string;
  secureTextEntry?: boolean;
  keyboardType?: 'default' | 'url';
  multiline?: boolean;
  testID?: string;
}): React.JSX.Element {
  return (
    <View style={styles.field}>
      <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
        {label}
      </Text>
      <TextInput
        testID={testID}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.textMuted}
        selectionColor={colors.primary}
        secureTextEntry={secureTextEntry}
        keyboardType={keyboardType ?? 'default'}
        autoCapitalize="none"
        autoCorrect={false}
        multiline={multiline}
        textAlignVertical={multiline ? 'top' : 'center'}
        style={[
          styles.input,
          multiline ? styles.inputMultiline : null,
          {
            color: colors.text,
            backgroundColor: colors.surfaceLight,
            borderColor: colors.border,
          },
        ]}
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

  const [baseUrl, setBaseUrl] = useState(settings.baseUrl);
  const [apiKey, setApiKey] = useState(settings.apiKey);
  const [model, setModel] = useState(settings.model);
  const [systemPrompt, setSystemPrompt] = useState(settings.systemPrompt);
  const [streaming, setStreaming] = useState(settings.streaming);
  const [showKey, setShowKey] = useState(false);
  const [settingsMessage, setSettingsMessage] = useState('');
  const [settingsError, setSettingsError] = useState(false);
  const [testing, setTesting] = useState(false);
  const [noteInput, setNoteInput] = useState('');
  const [providerId, setProviderId] = useState<FloatingProviderId>(() =>
    findProviderByBaseUrl(settings.baseUrl),
  );
  const [connectionStatus, setConnectionStatus] = useState<
    'idle' | 'testing' | 'connected' | 'invalid'
  >('idle');

  useEffect(() => {
    setBaseUrl(settings.baseUrl);
    setApiKey(settings.apiKey);
    setModel(settings.model);
    setSystemPrompt(settings.systemPrompt);
    setStreaming(settings.streaming);
    setProviderId(findProviderByBaseUrl(settings.baseUrl));
  }, [settings]);

  const refreshStatus = useCallback(async () => {
    const status = await floatingBridge.getStatus();
    setNativeStatus(status);
    return status;
  }, [setNativeStatus]);

  useEffect(() => {
    const host = connectFloatingHost();
    refreshStatus();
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

  const buildFormSettings = useCallback(
    () =>
      normalizeSettings({
        baseUrl,
        apiKey,
        model,
        favoriteModels: useFloatingStore.getState().settings.favoriteModels,
        systemPrompt,
        streaming,
      }),
    [apiKey, baseUrl, model, streaming, systemPrompt],
  );

  const handleSaveSettings = useCallback(async () => {
    const next = buildFormSettings();
    const validation = validateSettings(next);
    if (validation) {
      setConnectionStatus('idle');
      setSettingsError(true);
      setSettingsMessage(validation.message);
      return;
    }
    useFloatingStore.getState().setSettings(next);
    await persistSettings(next);
    if (isFloatingNativeAvailable()) {
      floatingBridge.setModelLabel(next.model);
    }
    setSettingsError(false);
    setSettingsMessage(`Saved. Active model: ${next.model}`);
    setStatusMessage('Settings saved.');
  }, [buildFormSettings, setStatusMessage]);

  const handleTestConnection = useCallback(async () => {
    const next = buildFormSettings();
    setTesting(true);
    setConnectionStatus('testing');
    setSettingsMessage('Testing connection…');
    setSettingsError(false);
    try {
      const reply = await testConnection(next);
      setConnectionStatus('connected');
      setSettingsMessage(`Connected. Model replied: "${reply}"`);
    } catch (error) {
      const isAuth =
        error instanceof FloatingApiError && error.code === 'auth';
      setConnectionStatus(isAuth ? 'invalid' : 'idle');
      setSettingsError(true);
      setSettingsMessage(friendlyErrorMessage(error));
    } finally {
      setTesting(false);
    }
  }, [buildFormSettings]);

  const handleSelectProvider = useCallback((nextId: FloatingProviderId) => {
    setProviderId(nextId);
    setConnectionStatus('idle');
    setSettingsMessage('');
    if (nextId === 'custom') {
      return;
    }
    const preset = getProviderPreset(nextId);
    setBaseUrl(preset.baseUrl);
    setModel(current =>
      preset.models.includes(current) ? current : preset.models[0] ?? current,
    );
  }, []);

  const handleSelectModel = useCallback((nextModel: string) => {
    setModel(nextModel);
    setConnectionStatus('idle');
    setSettingsMessage('');
  }, []);

  const handleAddFavorite = useCallback(async () => {
    const currentModel = model.trim();
    if (!currentModel) {
      return;
    }
    const base = normalizeSettings({
      ...useFloatingStore.getState().settings,
      model: currentModel,
    });
    if (
      !base.favoriteModels.includes(currentModel) &&
      base.favoriteModels.length >= MAX_FAVORITE_MODELS
    ) {
      setSettingsError(true);
      setSettingsMessage(
        `You can save up to ${MAX_FAVORITE_MODELS} favorite models. Remove one first.`,
      );
      return;
    }
    const next = toggleFavoriteModel(base, currentModel);
    useFloatingStore.getState().setSettings(next);
    await persistSettings(next);
    setSettingsError(false);
    setSettingsMessage(
      next.favoriteModels.includes(currentModel)
        ? `Saved ${currentModel} to favorites.`
        : `Removed ${currentModel} from favorites.`,
    );
  }, [model]);

  const handleUseFavorite = useCallback(async (favorite: string) => {
    const current = useFloatingStore.getState().settings;
    const next = normalizeSettings({ ...current, model: favorite });
    useFloatingStore.getState().setSettings(next);
    await persistSettings(next);
    if (isFloatingNativeAvailable()) {
      floatingBridge.setModelLabel(favorite);
    }
    setModel(favorite);
    setSettingsError(false);
    setSettingsMessage(`Active model: ${favorite}`);
  }, []);

  const handleRemoveFavorite = useCallback(async (favorite: string) => {
    const next = toggleFavoriteModel(
      useFloatingStore.getState().settings,
      favorite,
    );
    useFloatingStore.getState().setSettings(next);
    await persistSettings(next);
    setSettingsMessage(`Removed ${favorite} from favorites.`);
  }, []);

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

  const handleNewChat = useCallback(async () => {
    useFloatingStore.getState().clearMessages();
    await persistHistory([]);
    floatingBridge.clearConversation();
    setStatusMessage('New chat started.');
  }, [setStatusMessage]);

  const notificationCaption = nativeStatus.notificationsRuntimeRequired
    ? 'Ongoing notification with Stop reply, New chat, Close'
    : 'Ongoing notification with quick actions';
  const selectedProvider = getProviderPreset(providerId);
  const formValidation = validateSettings(
    normalizeSettings({ baseUrl, apiKey, model }),
  );
  const formReady = formValidation === null;
  const bannerTitle =
    connectionStatus === 'testing'
      ? 'Testing…'
      : connectionStatus === 'connected'
        ? 'Connected'
        : connectionStatus === 'invalid'
          ? 'Invalid key'
          : formReady
            ? 'API ready'
            : 'API key needed';
  const bannerColor =
    connectionStatus === 'testing'
      ? colors.info
      : connectionStatus === 'connected'
        ? colors.success
        : connectionStatus === 'invalid'
          ? colors.error
          : formReady
            ? colors.success
            : colors.warning;
  const providerLabel = providerNameForBaseUrl(baseUrl);
  const bannerBody =
    connectionStatus === 'testing'
      ? `Sending a tiny test message to ${providerLabel}…`
      : connectionStatus === 'connected'
        ? `Connected to ${providerLabel}. Active model: ${settings.model}`
        : connectionStatus === 'invalid'
          ? `The provider rejected the API key. Check the key for ${providerLabel}.`
          : formReady
            ? `Model: ${settings.model} · ${settings.baseUrl} · Key: ${maskApiKey(
                settings.apiKey,
              )}`
            : formValidation?.message ||
              'Pick a provider preset below, add your API key, then save.';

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
            paddingTop: insets.top + FLOATING_SPACING.md,
            paddingBottom: insets.bottom + FLOATING_SPACING.lg * 2,
          },
        ]}>
        <Text style={[styles.title, { color: colors.text }]}>
          BD Floating Assistant
        </Text>
        <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
          DeviG, your floating AI assistant with streaming replies, voice input
          and system text-to-speech.
        </Text>

        <View
          style={[
            styles.note,
            {
              backgroundColor: colors.surface,
              borderColor: bannerColor,
            },
          ]}>
          <Text style={[styles.noteTitle, { color: bannerColor }]}>
            {bannerTitle}
          </Text>
          <Text style={[styles.noteBody, { color: colors.textSecondary }]}>
            {bannerBody}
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
              nativeStatus.notificationsRuntimeRequired ? 'Allow' : 'Refresh'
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
        </View>

        <View
          style={[
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}>
          <Text style={[styles.cardTitle, { color: colors.text }]}>
            API settings
          </Text>
          <Text style={[styles.caption, { color: colors.textMuted }]}>
            Pick a provider preset below, or use Custom for any
            OpenAI-compatible endpoint or local server. Keys are stored
            encrypted on this phone.
          </Text>
          <Text
            style={[
              styles.fieldLabel,
              styles.sectionLabel,
              { color: colors.textSecondary },
            ]}>
            Provider
          </Text>
          <View style={styles.chipWrap}>
            {FLOATING_PROVIDERS.map(provider => {
              const selected = providerId === provider.id;
              return (
                <Pressable
                  key={provider.id}
                  testID={`provider-${provider.id}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={`Use ${provider.name} preset`}
                  onPress={() => handleSelectProvider(provider.id)}
                  style={[
                    styles.presetChip,
                    {
                      backgroundColor: selected
                        ? colors.primary
                        : colors.surfaceLight,
                      borderColor: selected ? colors.primary : colors.border,
                    },
                  ]}>
                  <Text
                    style={[
                      styles.presetChipText,
                      { color: selected ? colors.onPrimary : colors.text },
                    ]}>
                    {provider.name}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={[styles.caption, { color: colors.textMuted }]}>
            {selectedProvider.keyHint}
          </Text>
          <Field
            testID="settings-base-url"
            label="Base URL"
            value={baseUrl}
            onChangeText={text => {
              setBaseUrl(text);
              setConnectionStatus('idle');
              setProviderId(findProviderByBaseUrl(text));
            }}
            placeholder={selectedProvider.baseUrl || 'https://api.example.com/v1'}
            keyboardType="url"
            colors={colors}
          />
          <Field
            testID="settings-api-key"
            label="API key"
            value={apiKey}
            onChangeText={text => {
              setApiKey(text);
              setConnectionStatus('idle');
            }}
            placeholder="sk-…"
            secureTextEntry={!showKey}
            colors={colors}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={showKey ? 'Hide API key' : 'Show API key'}
            onPress={() => setShowKey(previous => !previous)}
            style={styles.showKeyButton}>
            <Text style={[styles.linkText, { color: colors.primary }]}>
              {showKey ? 'Hide key' : 'Show key'}
            </Text>
          </Pressable>
          <Field
            testID="settings-model"
            label="Model"
            value={model}
            onChangeText={text => {
              setModel(text);
              setConnectionStatus('idle');
            }}
            placeholder={selectedProvider.models[0] ?? 'gpt-4o-mini'}
            colors={colors}
          />
          {selectedProvider.models.length > 0 ? (
            <>
              <Text
                style={[
                  styles.fieldLabel,
                  styles.modelChipsLabel,
                  { color: colors.textSecondary },
                ]}>
                Recommended models
              </Text>
              <View style={styles.chipWrap}>
                {selectedProvider.models.map(item => {
                  const selected = model.trim() === item;
                  return (
                    <Pressable
                      key={item}
                      testID={`model-chip-${item}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      accessibilityLabel={`Use model ${item}`}
                      onPress={() => handleSelectModel(item)}
                      style={[
                        styles.modelChip,
                        {
                          backgroundColor: selected
                            ? colors.primary
                            : colors.surfaceLight,
                          borderColor: selected ? colors.primary : colors.border,
                        },
                      ]}>
                      <Text
                        style={[
                          styles.modelChipText,
                          { color: selected ? colors.onPrimary : colors.text },
                        ]}>
                        {item}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </>
          ) : null}

          <View style={styles.favoriteHeader}>
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
              Favorite models ({settings.favoriteModels.length}/
              {MAX_FAVORITE_MODELS})
            </Text>
            <ActionButton
              testID="save-favorite-button"
              label="Save current model"
              onPress={handleAddFavorite}
              colors={colors}
              variant="secondary"
            />
          </View>
          {settings.favoriteModels.length === 0 ? (
            <Text style={[styles.caption, { color: colors.textMuted }]}>
              Save up to 3 models. Tap the model chip in the floating card or
              long-press the bubble to switch fast.
            </Text>
          ) : (
            settings.favoriteModels.map(favorite => (
              <View key={favorite} style={styles.favoriteRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Use model ${favorite}`}
                  onPress={() => handleUseFavorite(favorite)}
                  style={[
                    styles.favoriteChip,
                    {
                      backgroundColor:
                        favorite === settings.model
                          ? colors.primary
                          : colors.surfaceLight,
                      borderColor: colors.border,
                    },
                  ]}>
                  <Text
                    style={[
                      styles.favoriteChipText,
                      {
                        color:
                          favorite === settings.model
                            ? colors.onPrimary
                            : colors.text,
                      },
                    ]}>
                    {favorite}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remove favorite ${favorite}`}
                  onPress={() => handleRemoveFavorite(favorite)}
                  style={styles.favoriteRemove}>
                  <Text style={[styles.linkText, { color: colors.error }]}>
                    Remove
                  </Text>
                </Pressable>
              </View>
            ))
          )}

          <Field
            testID="settings-persona"
            label="System prompt / persona (optional)"
            value={systemPrompt}
            onChangeText={setSystemPrompt}
            placeholder="Leave empty to use DeviG's default personality."
            multiline
            colors={colors}
          />
          <Text style={[styles.caption, { color: colors.textMuted }]}>
            Leave empty to use the default DeviG persona: teasing, playful,
            helpful and English only.
          </Text>

          <View style={styles.switchRow}>
            <View style={styles.permissionText}>
              <Text style={[styles.rowTitle, { color: colors.text }]}>
                Stream replies
              </Text>
              <Text style={[styles.caption, { color: colors.textMuted }]}>
                Show words as the model writes them
              </Text>
            </View>
            <Switch
              testID="settings-streaming-switch"
              accessibilityLabel="Stream replies"
              value={streaming}
              onValueChange={setStreaming}
              trackColor={{ false: colors.border, true: colors.primary }}
              thumbColor={streaming ? colors.onPrimary : colors.surfaceLight}
            />
          </View>

          {settingsMessage ? (
            <Text
              style={[
                styles.settingsMessage,
                { color: settingsError ? colors.error : colors.success },
              ]}>
              {settingsMessage}
            </Text>
          ) : null}

          <ActionButton
            testID="save-settings-button"
            fullWidth
            label="Save settings"
            onPress={handleSaveSettings}
            colors={colors}
          />
          <View style={styles.buttonGap} />
          <ActionButton
            testID="test-connection-button"
            fullWidth
            label={testing ? 'Testing…' : 'Test connection'}
            onPress={handleTestConnection}
            colors={colors}
            variant="secondary"
            disabled={testing}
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
              ? 'Generating a reply…'
              : isThinking
                ? 'Thinking…'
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
  field: {
    marginTop: FLOATING_SPACING.sm,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
    marginBottom: FLOATING_SPACING.xs,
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
  inputMultiline: {
    minHeight: 84,
  },
  showKeyButton: {
    alignSelf: 'flex-start',
    paddingVertical: 6,
  },
  linkText: {
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 18,
  },
  sectionLabel: {
    marginTop: FLOATING_SPACING.md,
    marginBottom: 0,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: FLOATING_SPACING.sm,
    marginTop: FLOATING_SPACING.xs,
    marginBottom: FLOATING_SPACING.xs,
  },
  presetChip: {
    borderWidth: 1,
    borderRadius: FLOATING_RADIUS.full,
    paddingHorizontal: 14,
    paddingVertical: 8,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  presetChipText: {
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 18,
  },
  modelChipsLabel: {
    marginTop: FLOATING_SPACING.sm,
    marginBottom: 0,
  },
  modelChip: {
    borderWidth: 1,
    borderRadius: FLOATING_RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modelChipText: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 17,
  },
  favoriteHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: FLOATING_SPACING.sm,
    marginTop: FLOATING_SPACING.md,
    marginBottom: FLOATING_SPACING.xs,
  },
  favoriteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: FLOATING_SPACING.sm,
    marginTop: FLOATING_SPACING.xs,
  },
  favoriteChip: {
    flex: 1,
    borderWidth: 1,
    borderRadius: FLOATING_RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  favoriteChipText: {
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 18,
  },
  favoriteRemove: {
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: FLOATING_SPACING.sm,
    marginTop: FLOATING_SPACING.md,
  },
  settingsMessage: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
    marginTop: FLOATING_SPACING.sm,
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
