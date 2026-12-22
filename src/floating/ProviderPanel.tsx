import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  Share,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { floatingBridge, isFloatingNativeAvailable } from './bridge';
import { FloatingApiError, friendlyErrorMessage } from './errors';
import { ModelPickerModal } from './ModelPickerModal';
import { CharacterStudio } from './CharacterStudio';
import { RemStatusCard } from './RemStatus';
import { mergePickerModels } from './modelFilter';
import {
  loadCapabilityOverrides,
  saveCapabilityOverrides,
  toggleCapability,
  type CapabilityOverrides,
  type ModelCapabilityId,
} from './modelCapabilities';
import {
  findModelCacheEntry,
  loadModelCache,
  saveModelCacheEntry,
  type ModelCacheEntry,
} from './modelCache';
import { buildPersonaBackup, parsePersonaBackup } from './persona';
import { useFloatingStore } from './floatingStore';
import {
  createAutoModelFetcher,
  fetchAvailableModels,
  testProviderConnection,
  type AutoModelFetcher,
} from './modelDiscovery';
import {
  formatConnectionDiagnostics,
  isLocalBaseUrl,
  normalizeBaseUrl,
  normalizeModelId,
  parseCustomHeadersJson,
  redactSecrets,
  sanitizeInline,
  sanitizeToken,
  type DiscoveredModelInfo,
} from './providerEndpoint';
import {
  addProfile,
  cacheProfileModels,
  deleteProfile,
  duplicateProfile,
  exportProviderConfig,
  getActiveProfile,
  getFallbackProfile,
  normalizeProfile,
  parseProviderConfig,
  profileSupportsKeyless,
  profileToSettings,
  setActiveProfile,
  setFallbackProfile,
  updateProfile,
  type FloatingProviderProfile,
} from './providerStore';
import {
  FLOATING_PROVIDERS,
  getProviderPreset,
  type FloatingProviderId,
} from './providers';
import {
  FLOATING_REASONING_EFFORTS,
  maskApiKey,
  MAX_FAVORITE_MODELS,
  normalizeModel,
  normalizeSettings,
  toggleFavoriteModel,
  validateSettings,
  type FloatingReasoningEffort,
} from './settings';
import {
  deleteProviderKey,
  persistProviderState,
  persistScreenActionsEnabled,
  persistSettings,
  readStorageValue,
  writeStorageValue,
} from './storage';
import { panelStyles as styles } from './ProviderPanelStyles';
import { Badge, Chip, InputField, SmallButton } from './ProviderUi';
import type { FloatingThemeColors } from './tokens';

export interface ConnectionBanner {
  title: string;
  body: string;
  tone: 'success' | 'info' | 'warning' | 'error';
}

interface ProviderPanelProps {
  colors: FloatingThemeColors;
  onBannerChange: (banner: ConnectionBanner) => void;
  onStatusMessage?: (message: string) => void;
}


/** Private on-device storage for capability overrides and the model cache. */
const capabilityStorage = {
  read: readStorageValue,
  write: writeStorageValue,
};
const modelCacheStorage = {
  read: readStorageValue,
  write: writeStorageValue,
};

type ModelsState =
  | { status: 'idle'; count: number; cachedAt: number | null }
  | { status: 'loading'; count: number; cachedAt: number | null }
  | {
      status: 'ready';
      count: number;
      endpoint: string;
      cachedAt: number | null;
    }
  | {
      status: 'error';
      count: number;
      message: string;
      attemptedUrls: string[];
    };

function firstLine(text: string, max = 70): string {
  const clean = sanitizeInline(text);
  if (clean.length <= max) {
    return clean;
  }
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}

function formatCheckedAt(value: number | null): string {
  if (!value) {
    return 'never';
  }
  try {
    return new Date(value).toLocaleTimeString();
  } catch {
    return 'saved';
  }
}

function pickDefaultModel(models: DiscoveredModelInfo[]): string {
  const free = models.find(model => model.free === true);
  return (free ?? models[0])?.id ?? '';
}

function fallbackModelInfos(providerId: FloatingProviderId): DiscoveredModelInfo[] {
  return getProviderPreset(providerId).models.map(id => ({ id }));
}

export function ProviderPanel({
  colors,
  onBannerChange,
  onStatusMessage,
}: ProviderPanelProps): React.JSX.Element {
  const providerState = useFloatingStore(state => state.providerState);
  const setProviderState = useFloatingStore(state => state.setProviderState);
  const setSettings = useFloatingStore(state => state.setSettings);
  const storeSettings = useFloatingStore(state => state.settings);
  const hydrated = useFloatingStore(state => state.hydrated);
  const nativeStatus = useFloatingStore(state => state.nativeStatus);
  const screenActionsEnabled = useFloatingStore(
    state => state.screenActionsEnabled,
  );
  const setScreenActionsEnabled = useFloatingStore(
    state => state.setScreenActionsEnabled,
  );
  const setNativeStatus = useFloatingStore(state => state.setNativeStatus);

  const activeProfile = getActiveProfile(providerState);
  const activeId = activeProfile.id;
  const fallbackProfile = getFallbackProfile(providerState);

  const [draft, setDraft] = useState<FloatingProviderProfile>(activeProfile);
  const [dirty, setDirty] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [headersText, setHeadersText] = useState('');
  const [headersError, setHeadersError] = useState('');
  const [modelsState, setModelsState] = useState<ModelsState>({
    status: 'idle',
    count: activeProfile.cachedModels.length,
    cachedAt: activeProfile.lastCheckedAt,
  });
  const [connectionError, setConnectionError] = useState('');
  const [connectionStatus, setConnectionStatus] = useState<
    'idle' | 'testing' | 'connected' | 'invalid'
  >('idle');
  const [testing, setTesting] = useState(false);
  const [testMessage, setTestMessage] = useState('');
  const [testError, setTestError] = useState(false);
  const [testModelsOk, setTestModelsOk] = useState<boolean | null>(null);
  const [testKeyOk, setTestKeyOk] = useState<boolean | null>(null);
  const [errorDetails, setErrorDetails] = useState('');
  const [pickerVisible, setPickerVisible] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [formMessage, setFormMessage] = useState('');
  const [formMessageError, setFormMessageError] = useState(false);
  const [includeKeys, setIncludeKeys] = useState(false);
  const [exportText, setExportText] = useState('');
  const [importText, setImportText] = useState('');
  const [configMessage, setConfigMessage] = useState('');
  const [configError, setConfigError] = useState(false);
  const [personaMessage, setPersonaMessage] = useState('');
  const [personaError, setPersonaError] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  // Raw persona text while typing. Never trimmed per keystroke, so the
  // space bar works. It is trimmed only when it is saved.
  const [personaDraft, setPersonaDraft] = useState(storeSettings.systemPrompt);
  const personaFocusedRef = useRef(false);
  // Manual Images / Reasoning / Tools choices, saved per model id.
  const [capabilityOverrides, setCapabilityOverrides] =
    useState<CapabilityOverrides>({});
  const [modelCacheEntries, setModelCacheEntries] = useState<ModelCacheEntry[]>(
    [],
  );

  const draftRef = useRef(draft);
  draftRef.current = draft;
  const fetcherRef = useRef<AutoModelFetcher | null>(null);
  const skipDebounceRef = useRef(false);
  const lastLoadedKeyRef = useRef('');

  // Load saved capability choices and the last model list once.
  useEffect(() => {
    let alive = true;
    Promise.all([
      loadCapabilityOverrides(capabilityStorage),
      loadModelCache(modelCacheStorage),
    ])
      .then(([overrides, entries]) => {
        if (!alive) {
          return;
        }
        setCapabilityOverrides(overrides);
        setModelCacheEntries(entries);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  // A saved model list keeps "N models loaded" after a restart.
  useEffect(() => {
    if (!hydrated) {
      return;
    }
    const profile = getActiveProfile(
      useFloatingStore.getState().providerState,
    );
    const entry = findModelCacheEntry(
      modelCacheEntries,
      profile.baseUrl,
      profile.protocol,
    );
    if (!entry || entry.models.length === 0) {
      return;
    }
    setModelsState(previous =>
      previous.count > 0
        ? previous
        : {
            status: 'ready',
            count: entry.models.length,
            endpoint: '(saved)',
            cachedAt: entry.checkedAt || null,
          },
    );
  }, [modelCacheEntries, activeId, hydrated]);

  // Load the active profile into the form when it changes or after hydrate.
  useEffect(() => {
    const state = useFloatingStore.getState().providerState;
    const next = getActiveProfile(state);
    const loadKey = `${hydrated ? 'ready' : 'loading'}:${next.id}`;
    if (lastLoadedKeyRef.current === loadKey) {
      return;
    }
    lastLoadedKeyRef.current = loadKey;
    setDraft(next);
    setDirty(false);
    setHeadersText(
      Object.keys(next.customHeaders).length > 0
        ? JSON.stringify(next.customHeaders)
        : '',
    );
    setHeadersError('');
    setModelsState({
      status: next.cachedModels.length > 0 ? 'ready' : 'idle',
      count: next.cachedModels.length,
      cachedAt: next.lastCheckedAt,
      ...(next.cachedModels.length > 0 ? { endpoint: '(cached)' } : {}),
    } as ModelsState);
    setConnectionError('');
    setConnectionStatus('idle');
    setTestMessage('');
    setTestError(false);
    setTestModelsOk(null);
    setTestKeyOk(null);
    setErrorDetails('');
  }, [activeId, hydrated]);

  // Keep the persona box in sync with the store when the user is not typing.
  useEffect(() => {
    if (!personaFocusedRef.current) {
      setPersonaDraft(storeSettings.systemPrompt);
    }
  }, [storeSettings.systemPrompt, activeId]);

  const savePersona = useCallback(async (raw: string): Promise<void> => {
    const next = normalizeSettings({
      ...useFloatingStore.getState().settings,
      systemPrompt: raw,
    });
    setSettings(next);
    setPersonaDraft(next.systemPrompt);
    await persistSettings(next);
  }, [setSettings]);

  const patchDraft = useCallback(
    (patch: Partial<FloatingProviderProfile>): void => {
      setDraft(previous => ({ ...previous, ...patch }));
      setDirty(true);
      setFormMessage('');
    },
    [],
  );

  const handleModelsLoaded = useCallback(
    (
      profileId: string,
      models: DiscoveredModelInfo[],
      endpoint: string,
      attemptedUrls: string[],
      checkedAt: number = Date.now(),
    ): void => {
      const state = useFloatingStore.getState();
      let next = cacheProfileModels(
        state.providerState,
        profileId,
        models,
        checkedAt,
      );
      const profile = next.profiles.find(item => item.id === profileId);
      if (profile) {
        // Keep the count even when the profile write is slow or fails.
        saveModelCacheEntry(modelCacheStorage, {
          baseUrl: profile.baseUrl,
          protocol: profile.protocol,
          models,
          checkedAt,
        })
          .then(entries => setModelCacheEntries(entries))
          .catch(() => undefined);
      }
      let autoModel = '';
      if (profile && !normalizeModel(profile.model) && models.length > 0) {
        autoModel = pickDefaultModel(models);
        next = updateProfile(next, profileId, { model: autoModel });
      }
      setProviderState(next);
      persistProviderState(next).catch(() => undefined);
      if (autoModel) {
        setDraft(previous =>
          previous.id === profileId && !normalizeModel(previous.model)
            ? { ...previous, model: autoModel }
            : previous,
        );
        if (profileId === next.activeProfileId) {
          const updatedProfile = next.profiles.find(
            item => item.id === profileId,
          );
          if (updatedProfile) {
            const runtime = normalizeSettings(
              profileToSettings(updatedProfile, useFloatingStore.getState().settings),
            );
            setSettings(runtime);
            persistSettings(runtime).catch(() => undefined);
            if (isFloatingNativeAvailable()) {
              floatingBridge.setModelLabel(runtime.model);
            }
          }
        }
      }
      setModelsState({
        status: 'ready',
        count: models.length,
        endpoint,
        cachedAt: checkedAt,
      });
      setConnectionError('');
      onBannerChange({
        title: `Connected · ${models.length} models`,
        body: `Loaded from ${endpoint} · ${formatCheckedAt(checkedAt)}`,
        tone: 'success',
      });
      if (attemptedUrls.length > 1) {
        onStatusMessage?.(
          `Models loaded from ${endpoint} (${attemptedUrls.length} URLs tried).`,
        );
      }
    },
    [onBannerChange, onStatusMessage, setProviderState, setSettings],
  );

  // Debounced automatic model loading when Base URL + key are valid.
  useEffect(() => {
    if (!hydrated) {
      return;
    }
    const baseUrl = normalizeBaseUrl(draft.baseUrl);
    const apiKey = sanitizeToken(draft.apiKey);
    const keyMissing =
      !apiKey && !isLocalBaseUrl(baseUrl) && draft.protocol !== 'ollama';
    if (!baseUrl || keyMissing) {
      setModelsState(previous =>
        previous.status === 'loading'
          ? {
              status: 'idle',
              count: previous.count,
              cachedAt: previous.cachedAt,
            }
          : previous,
      );
      return;
    }
    const profileId = draft.id;
    const skip = skipDebounceRef.current;
    skipDebounceRef.current = false;
    const customHeaders = draftRef.current.customHeaders;
    const timeoutMs = draftRef.current.timeoutMs;
    const fetcher = createAutoModelFetcher({
      debounceMs: skip ? 0 : 700,
      fetchModels: fetchAvailableModels,
      onLoading(loading) {
        if (loading) {
          setModelsState(previous => ({
            status: 'loading',
            count: previous.count,
            cachedAt: 'cachedAt' in previous ? previous.cachedAt : null,
          }));
        }
      },
      onModels(result) {
        handleModelsLoaded(
          profileId,
          result.models,
          result.endpoint,
          result.attempts,
        );
      },
      onError(error) {
        const message = friendlyErrorMessage(error);
        setModelsState({
          status: 'error',
          count: 0,
          message,
          attemptedUrls: error.attemptedUrls ?? (error.url ? [error.url] : []),
        });
        setConnectionError(message);
        setErrorDetails(
          formatConnectionDiagnostics({
            errorMessage: message,
            protocol: draftRef.current.protocol,
            baseUrl: draftRef.current.baseUrl,
            apiKey: draftRef.current.apiKey,
            model: draftRef.current.model,
            status: error.status,
            detail: error.detail,
            attemptedUrls:
              error.attemptedUrls ?? (error.url ? [error.url] : []),
            providerName: draftRef.current.name,
          }),
        );
      },
    });
    fetcherRef.current = fetcher;
    fetcher.schedule({
      baseUrl,
      apiKey,
      protocol: draft.protocol,
      customHeaders,
      timeoutMs,
    });
    return () => {
      fetcher.cancel();
      if (fetcherRef.current === fetcher) {
        fetcherRef.current = null;
      }
    };
    // headersText/timeout changes should not retrigger auto-fetch on each key.
  }, [
    draft.baseUrl,
    draft.apiKey,
    draft.protocol,
    draft.id,
    refreshNonce,
    hydrated,
    handleModelsLoaded,
  ]);

  // Dynamic top banner that mirrors the active profile state.
  useEffect(() => {
    const state = useFloatingStore.getState();
    const profile = getActiveProfile(state.providerState);
    const keyMissing =
      !profile.apiKey && !profileSupportsKeyless(profile);
    const cachedCount = profile.cachedModels.length;
    if (testing) {
      onBannerChange({
        title: 'Loading models…',
        body: `Testing ${profile.name} (models check + key ping)…`,
        tone: 'info',
      });
      return;
    }
    if (modelsState.status === 'error') {
      onBannerChange({
        title: `Error: ${firstLine(modelsState.message)}`,
        body: modelsState.message,
        tone: 'error',
      });
      return;
    }
    if (connectionError) {
      onBannerChange({
        title: `Error: ${firstLine(connectionError)}`,
        body: connectionError,
        tone: 'error',
      });
      return;
    }
    if (modelsState.status === 'loading') {
      onBannerChange({
        title: 'Loading models…',
        body: `Fetching models from ${profile.name} (${profile.baseUrl}).`,
        tone: 'info',
      });
      return;
    }
    if (keyMissing) {
      onBannerChange({
        title: 'API key needed',
        body: 'Paste an API key, or pick a local Ollama / LM Studio profile. Keys are stored encrypted on this phone.',
        tone: 'warning',
      });
      return;
    }
    if (modelsState.status === 'ready' && modelsState.count > 0) {
      onBannerChange({
        title: `Connected · ${modelsState.count} models`,
        body: `${profile.name} · Model: ${profile.model || 'pick one'} · Key: ${maskApiKey(profile.apiKey)}`,
        tone: 'success',
      });
      return;
    }
    if (cachedCount > 0) {
      onBannerChange({
        title: `Connected · ${cachedCount} models`,
        body: `${profile.name} · Model: ${profile.model || 'pick one'} · Cached ${formatCheckedAt(profile.lastCheckedAt)}`,
        tone: 'success',
      });
      return;
    }
    onBannerChange({
      title: 'Loading models…',
      body: `Waiting for models from ${profile.name}…`,
      tone: 'info',
    });
  }, [
    modelsState,
    connectionError,
    testing,
    providerState,
    onBannerChange,
  ]);

  const refreshNativeStatus = useCallback(async (): Promise<void> => {
    setNativeStatus(await floatingBridge.getStatus());
  }, [setNativeStatus]);

  const handleExportPersona = useCallback(async (): Promise<void> => {
    if (!isFloatingNativeAvailable()) {
      setPersonaError(true);
      setPersonaMessage('Rebuild the Android app to save a persona backup.');
      return;
    }
    try {
      const saved = await floatingBridge.savePersonaBackup(
        buildPersonaBackup(useFloatingStore.getState().settings.systemPrompt),
      );
      setPersonaError(!saved);
      setPersonaMessage(
        saved ? 'Persona backup saved.' : 'Could not save the persona backup.',
      );
    } catch (error) {
      setPersonaError(true);
      setPersonaMessage(friendlyErrorMessage(error));
    }
  }, []);

  const handleImportPersona = useCallback(async (): Promise<void> => {
    if (!isFloatingNativeAvailable()) {
      setPersonaError(true);
      setPersonaMessage('Rebuild the Android app to open a persona backup.');
      return;
    }
    try {
      const json = await floatingBridge.openPersonaBackup();
      if (json === null) {
        return;
      }
      const persona = parsePersonaBackup(json);
      const next = normalizeSettings({
        ...useFloatingStore.getState().settings,
        systemPrompt: persona,
      });
      setSettings(next);
      setPersonaDraft(next.systemPrompt);
      await persistSettings(next);
      setPersonaError(false);
      setPersonaMessage(
        persona
          ? 'Persona restored on this phone.'
          : 'Persona cleared. The neutral BD Assistant default is used.',
      );
    } catch (error) {
      setPersonaError(true);
      setPersonaMessage(friendlyErrorMessage(error));
    }
  }, [setSettings]);

  const handlePickAvatar = useCallback(async (): Promise<void> => {
    if (!isFloatingNativeAvailable()) {
      setPersonaError(true);
      setPersonaMessage('Rebuild the Android app to pick a bubble image.');
      return;
    }
    setAvatarBusy(true);
    try {
      const picked = await floatingBridge.pickBubbleImage();
      await refreshNativeStatus();
      setPersonaError(!picked);
      setPersonaMessage(
        picked
          ? 'Custom image saved on this phone. It shows uncropped in Rem\'s place.'
          : 'No image picked. Rem stays on screen.',
      );
    } finally {
      setAvatarBusy(false);
    }
  }, [refreshNativeStatus]);

  const handleResetAvatar = useCallback(async (): Promise<void> => {
    setAvatarBusy(true);
    try {
      await floatingBridge.resetBubbleImage();
      await refreshNativeStatus();
      setPersonaError(false);
      setPersonaMessage('Reset to the built-in character.');
    } finally {
      setAvatarBusy(false);
    }
  }, [refreshNativeStatus]);

  const syncRuntimeSettings = useCallback(
    async (profile: FloatingProviderProfile): Promise<void> => {
      const runtime = normalizeSettings(
        profileToSettings(profile, useFloatingStore.getState().settings),
      );
      setSettings(runtime);
      await persistSettings(runtime);
      if (isFloatingNativeAvailable()) {
        floatingBridge.setModelLabel(profile.model);
      }
    },
    [setSettings],
  );

  const handleUseProfile = useCallback(
    async (id: string): Promise<void> => {
      const state = useFloatingStore.getState().providerState;
      const next = setActiveProfile(state, id);
      const profile = getActiveProfile(next);
      setProviderState(next);
      await persistProviderState(next);
      await syncRuntimeSettings(profile);
      setDraft(profile);
      setDirty(false);
      setHeadersText(
        Object.keys(profile.customHeaders).length > 0
          ? JSON.stringify(profile.customHeaders)
          : '',
      );
      setHeadersError('');
      setModelsState({
        status: profile.cachedModels.length > 0 ? 'ready' : 'idle',
        count: profile.cachedModels.length,
        cachedAt: profile.lastCheckedAt,
        ...(profile.cachedModels.length > 0 ? { endpoint: '(cached)' } : {}),
      } as ModelsState);
      setConnectionError('');
      setErrorDetails('');
      setFormMessage(`Active provider: ${profile.name}`);
      setFormMessageError(false);
      setStatusMessageSafe(onStatusMessage, `Active provider: ${profile.name}`);
    },
    [onStatusMessage, setProviderState, syncRuntimeSettings],
  );

  const handleNewProfile = useCallback(async (): Promise<void> => {
    const state = useFloatingStore.getState().providerState;
    let next = addProfile(state, {
      presetId: 'custom',
      protocol: 'openai-compatible',
      name: `Profile ${state.profiles.length + 1}`,
      baseUrl: '',
      model: '',
    });
    const created = next.profiles[next.profiles.length - 1];
    next = setActiveProfile(next, created.id);
    setProviderState(next);
    await persistProviderState(next);
    setDraft(created);
    setDirty(false);
    setHeadersText('');
    setHeadersError('');
    setModelsState({ status: 'idle', count: 0, cachedAt: null });
    setConnectionError('');
    setErrorDetails('');
    setFormMessage('New profile added. Fill the Base URL, then save.');
    setFormMessageError(false);
  }, [setProviderState]);

  const handleDuplicateProfile = useCallback(async (): Promise<void> => {
    const state = useFloatingStore.getState().providerState;
    const next = duplicateProfile(state, activeId);
    if (next === state) {
      return;
    }
    setProviderState(next);
    await persistProviderState(next);
    setFormMessage(`Duplicated ${draft.name}. Switch to the copy to edit it.`);
    setFormMessageError(false);
  }, [activeId, draft.name, setProviderState]);

  const handleDeleteProfile = useCallback(async (): Promise<void> => {
    const state = useFloatingStore.getState().providerState;
    if (state.profiles.length <= 1) {
      setFormMessage('Keep at least one provider profile.');
      setFormMessageError(true);
      return;
    }
    const next = deleteProfile(state, activeId);
    setProviderState(next);
    await persistProviderState(next);
    await deleteProviderKey(activeId);
    const active = getActiveProfile(next);
    await syncRuntimeSettings(active);
    setDraft(active);
    setDirty(false);
    setHeadersText('');
    setErrorDetails('');
    setFormMessage(`Deleted profile. Active provider: ${active.name}`);
    setFormMessageError(false);
  }, [activeId, setProviderState, syncRuntimeSettings]);

  const handleToggleFallback = useCallback(async (): Promise<void> => {
    const state = useFloatingStore.getState().providerState;
    const isFallback = state.fallbackProfileId === activeId;
    const next = setFallbackProfile(state, isFallback ? null : activeId);
    setProviderState(next);
    await persistProviderState(next);
    setFormMessage(
      isFallback
        ? 'Backup provider removed.'
        : `Backup provider set: ${activeProfile.name}. It takes over on network error, timeout, 429 or 5xx.`,
    );
    setFormMessageError(false);
  }, [activeId, activeProfile.name, setProviderState]);

  const handleSelectPreset = useCallback(
    (presetId: FloatingProviderId): void => {
      const preset = getProviderPreset(presetId);
      const currentName = draft.name;
      const isGenericName =
        !currentName ||
        currentName === 'New profile' ||
        FLOATING_PROVIDERS.some(item => item.name === currentName);
      patchDraft({
        presetId,
        protocol: preset.protocol,
        baseUrl: presetId === 'custom' ? draft.baseUrl : preset.baseUrl,
        name:
          presetId === 'custom'
            ? isGenericName
              ? 'Custom provider'
              : currentName
            : isGenericName
              ? preset.name
              : currentName,
        model: preset.models[0] ?? draft.model,
      });
      setConnectionStatus('idle');
      setConnectionError('');
      setErrorDetails('');
      setTestMessage('');
      setTestModelsOk(null);
      setTestKeyOk(null);
    },
    [draft.baseUrl, draft.model, draft.name, patchDraft],
  );

  const handleSelectModel = useCallback(
    (modelId: string): void => {
      const clean = sanitizeToken(modelId);
      if (!clean) {
        return;
      }
      const recentModels = [
        clean,
        ...draft.recentModels.filter(item => item !== clean),
      ].slice(0, 8);
      patchDraft({ model: clean, recentModels });
      setPickerVisible(false);
      setConnectionStatus('idle');
      setConnectionError('');
      setTestMessage('');
    },
    [draft.recentModels, patchDraft],
  );

  const handleSaveProfile = useCallback(async (): Promise<void> => {
    const parsedHeaders = parseCustomHeadersJson(headersText);
    if (parsedHeaders.error) {
      setHeadersError(parsedHeaders.error);
      setFormMessageError(true);
      setFormMessage(parsedHeaders.error);
      return;
    }
    setHeadersError('');
    const sanitized = normalizeProfile({
      ...draft,
      customHeaders: parsedHeaders.headers,
      name: sanitizeInline(draft.name) || 'Provider',
    });
    if (!sanitized.baseUrl) {
      setFormMessageError(true);
      setFormMessage('Add a Base URL first.');
      return;
    }
    if (!sanitized.model) {
      setFormMessageError(true);
      setFormMessage('Pick a model from the list or type a Model ID.');
      return;
    }
    const state = useFloatingStore.getState().providerState;
    const next = updateProfile(state, sanitized.id, sanitized);
    setProviderState(next);
    await persistProviderState(next);
    setDraft(sanitized);
    setDirty(false);
    if (sanitized.id === next.activeProfileId) {
      await syncRuntimeSettings(sanitized);
    }
    setConnectionError('');
    setFormMessageError(false);
    setFormMessage(`Saved profile: ${sanitized.name} · Model: ${sanitized.model}`);
    setStatusMessageSafe(onStatusMessage, 'Provider profile saved.');
  }, [
    draft,
    headersText,
    onStatusMessage,
    setProviderState,
    syncRuntimeSettings,
  ]);

  const handleTestConnection = useCallback(async (): Promise<void> => {
    const parsedHeaders = parseCustomHeadersJson(headersText);
    if (parsedHeaders.error) {
      setHeadersError(parsedHeaders.error);
      setFormMessageError(true);
      setFormMessage(parsedHeaders.error);
      return;
    }
    const sanitized = normalizeProfile({
      ...draft,
      customHeaders: parsedHeaders.headers,
    });
    const validation = validateSettings(
      normalizeSettings(profileToSettings(sanitized)),
    );
    if (validation) {
      setFormMessageError(true);
      setFormMessage(validation.message);
      return;
    }
    setTesting(true);
    setConnectionStatus('testing');
    setTestMessage('Checking models endpoint…');
    setTestError(false);
    setTestModelsOk(null);
    setTestKeyOk(null);
    setErrorDetails('');
    try {
      const result = await testProviderConnection({
        baseUrl: sanitized.baseUrl,
        apiKey: sanitized.apiKey,
        model: sanitized.model,
        protocol: sanitized.protocol,
        customHeaders: sanitized.customHeaders,
        // Keep Test connection short: 12 s total instead of a 25 s hang.
        timeoutMs: Math.min(sanitized.timeoutMs, 12000),
      });
      handleModelsLoaded(
        sanitized.id,
        result.models,
        result.modelsEndpoint,
        result.attemptedUrls,
      );
      setTestModelsOk(true);
      if (result.keyCheck === 'ok') {
        setTestKeyOk(true);
        setConnectionStatus('connected');
        setConnectionError('');
        setFormMessageError(false);
        setTestMessage(
          `Connected · ${result.models.length} models loaded in ${Math.round(
            (result.elapsedMs ?? 0) / 1000,
          )} s. Key check passed (reply: "${result.chatReply ?? 'OK'}").`,
        );
        setTestError(false);
      } else {
        setTestKeyOk(false);
        setConnectionStatus('idle');
        const message = `Models check passed (${result.models.length}), but key/chat check failed: ${result.chatError ?? 'unknown error'}`;
        setConnectionError(message);
        setTestMessage(message);
        setTestError(true);
        setErrorDetails(
          formatConnectionDiagnostics({
            errorMessage: result.chatError ?? message,
            protocol: sanitized.protocol,
            baseUrl: sanitized.baseUrl,
            apiKey: sanitized.apiKey,
            model: sanitized.model,
            status: result.chatStatus,
            attemptedUrls: [result.modelsEndpoint],
            providerName: sanitized.name,
          }),
        );
      }
      setFormMessage(
        `Test finished · Models: ${result.models.length} · Key check: ${
          result.keyCheck === 'ok' ? 'passed' : 'failed'
        }`,
      );
    } catch (error) {
      const apiError =
        error instanceof FloatingApiError
          ? error
          : new FloatingApiError('unknown', friendlyErrorMessage(error));
      const message = friendlyErrorMessage(apiError);
      setConnectionStatus(apiError.code === 'auth' ? 'invalid' : 'idle');
      setConnectionError(message);
      setTestMessage(message);
      setTestError(true);
      setTestModelsOk(false);
      setTestKeyOk(false);
      setModelsState(previous =>
        previous.status === 'loading'
          ? {
              status: 'idle',
              count: previous.count,
              cachedAt: previous.cachedAt,
            }
          : previous,
      );
      setFormMessageError(true);
      setFormMessage(message);
      setErrorDetails(
        formatConnectionDiagnostics({
          errorMessage: message,
          protocol: sanitized.protocol,
          baseUrl: sanitized.baseUrl,
          apiKey: sanitized.apiKey,
          model: sanitized.model,
          status: apiError.status,
          detail: apiError.detail,
          attemptedUrls:
            apiError.attemptedUrls ?? (apiError.url ? [apiError.url] : []),
          providerName: sanitized.name,
        }),
      );
    } finally {
      setTesting(false);
    }
  }, [
    draft,
    handleModelsLoaded,
    headersText,
    setTestError,
  ]);

  const handleCopyErrorDetails = useCallback(async (): Promise<void> => {
    if (!errorDetails) {
      return;
    }
    if (isFloatingNativeAvailable()) {
      const ok = await floatingBridge.writeClipboard(errorDetails);
      if (ok) {
        setFormMessage('Copied error details (API key removed).');
        setFormMessageError(false);
        return;
      }
    }
    try {
      await Share.share({ message: errorDetails });
    } catch {
      setFormMessage('Could not copy. Select the error text below by hand.');
      setFormMessageError(true);
    }
  }, [errorDetails]);

  const handleRefreshModels = useCallback((): void => {
    skipDebounceRef.current = true;
    setConnectionError('');
    setTestMessage('');
    setRefreshNonce(value => value + 1);
  }, []);

  const handleCancelModels = useCallback((): void => {
    fetcherRef.current?.cancel();
    setModelsState(previous => ({
      status: 'idle',
      count: previous.count,
      cachedAt: 'cachedAt' in previous ? previous.cachedAt : null,
    }));
    setFormMessage('Model loading cancelled.');
    setFormMessageError(false);
  }, []);

  const handleUseFallback = useCallback((): void => {
    if (fallbackProfile) {
      handleUseProfile(fallbackProfile.id).catch(() => undefined);
    }
  }, [fallbackProfile, handleUseProfile]);

  const handleAddFavorite = useCallback(async (): Promise<void> => {
    const currentModel = normalizeModel(draft.model);
    if (!currentModel) {
      setFormMessageError(true);
      setFormMessage('Pick a model first.');
      return;
    }
    if (
      !storeSettings.favoriteModels.includes(currentModel) &&
      storeSettings.favoriteModels.length >= MAX_FAVORITE_MODELS
    ) {
      setFormMessageError(true);
      setFormMessage(
        `You can save up to ${MAX_FAVORITE_MODELS} favorite models. Remove one first.`,
      );
      return;
    }
    const next = toggleFavoriteModel(
      { ...storeSettings, model: currentModel },
      currentModel,
    );
    setSettings(next);
    await persistSettings(next);
    setFormMessageError(false);
    setFormMessage(
      next.favoriteModels.includes(currentModel)
        ? `Saved ${currentModel} to favorites.`
        : `Removed ${currentModel} from favorites.`,
    );
  }, [draft.model, setSettings, storeSettings]);

  const handleRemoveFavorite = useCallback(
    async (favorite: string): Promise<void> => {
      const next = toggleFavoriteModel(
        useFloatingStore.getState().settings,
        favorite,
      );
      setSettings(next);
      await persistSettings(next);
      setFormMessage(`Removed ${favorite} from favorites.`);
      setFormMessageError(false);
    },
    [setSettings],
  );

  const handleExport = useCallback((): void => {
    const text = exportProviderConfig(
      useFloatingStore.getState().providerState,
      includeKeys,
    );
    setExportText(text);
    setConfigError(false);
    setConfigMessage(
      includeKeys
        ? 'Exported with API keys. Keep this text private.'
        : 'Exported without API keys. Share or copy the JSON below.',
    );
  }, [includeKeys]);

  const handleShareExport = useCallback(async (): Promise<void> => {
    const text =
      exportText ||
      exportProviderConfig(
        useFloatingStore.getState().providerState,
        includeKeys,
      );
    if (!exportText) {
      setExportText(text);
    }
    try {
      await Share.share({ message: text });
    } catch {
      setConfigError(true);
      setConfigMessage('Could not open the share sheet. Copy the JSON by hand.');
    }
  }, [exportText, includeKeys]);

  const handleImport = useCallback(async (): Promise<void> => {
    try {
      const baseState = useFloatingStore.getState().providerState;
      const result = parseProviderConfig(importText, baseState);
      let nextState = result.state;
      const firstImported =
        nextState.profiles[
          nextState.profiles.length - result.importedCount
        ] ?? null;
      if (firstImported) {
        nextState = setActiveProfile(nextState, firstImported.id);
      }
      setProviderState(nextState);
      await persistProviderState(nextState);
      const active = getActiveProfile(nextState);
      await syncRuntimeSettings(active);
      setDraft(active);
      setDirty(false);
      setHeadersText(
        Object.keys(active.customHeaders).length > 0
          ? JSON.stringify(active.customHeaders)
          : '',
      );
      setImportText('');
      setConfigError(false);
      setConfigMessage(
        `Imported ${result.importedCount} profile(s). ${
          result.includesApiKeys
            ? 'API keys were included and stored encrypted.'
            : 'No API keys were included.'
        } Active: ${active.name}`,
      );
      setFormMessage(`Imported ${result.importedCount} profile(s).`);
      setFormMessageError(false);
      setRefreshNonce(value => value + 1);
    } catch (error) {
      setConfigError(true);
      setConfigMessage(
        error instanceof Error ? error.message : 'Import failed.',
      );
    }
  }, [importText, setProviderState, syncRuntimeSettings]);

  // Show every model the app already knows about, so the list is never empty
  // before "Refresh models" is tapped.
  const pickerModels = useMemo(() => {
    const cached = providerState.profiles.flatMap(profile => profile.cachedModels);
    return mergePickerModels(
      [...activeProfile.cachedModels, ...cached],
      fallbackModelInfos(draft.presetId),
    );
  }, [activeProfile.cachedModels, draft.presetId, providerState.profiles]);

  const handleToggleFavorite = useCallback(
    async (modelId: string): Promise<void> => {
      const clean = normalizeModel(modelId);
      if (!clean) {
        return;
      }
      const current = useFloatingStore.getState().settings.favoriteModels;
      if (
        !current.includes(clean) &&
        current.length >= MAX_FAVORITE_MODELS
      ) {
        setFormMessageError(true);
        setFormMessage(
          `You can save up to ${MAX_FAVORITE_MODELS} favorite models. Remove one first.`,
        );
        return;
      }
      const next = toggleFavoriteModel(
        useFloatingStore.getState().settings,
        clean,
      );
      setSettings(next);
      await persistSettings(next);
      setFormMessageError(false);
      setFormMessage(
        next.favoriteModels.includes(clean)
          ? `Saved ${clean} to favorites.`
          : `Removed ${clean} from favorites.`,
      );
    },
    [setSettings],
  );


  const handleToggleCapability = useCallback(
    (modelId: string, capability: ModelCapabilityId): void => {
      const model =
        pickerModels.find(item => item.id === modelId) ?? { id: modelId };
      const next = toggleCapability(capabilityOverrides, model, capability);
      setCapabilityOverrides(next);
      saveCapabilityOverrides(next, capabilityStorage).catch(() => undefined);
      const resolved = next[modelId]?.[capability];
      setFormMessage(
        `${capability} set to ${resolved ? 'on' : 'off'} for ${modelId}.`,
      );
      setFormMessageError(false);
    },
    [capabilityOverrides, pickerModels],
  );

  const modelsLoading = modelsState.status === 'loading';
  const activeKeyMissing =
    !activeProfile.apiKey && !profileSupportsKeyless(activeProfile);
  const draftKeyOptional =
    isLocalBaseUrl(normalizeBaseUrl(draft.baseUrl)) ||
    draft.protocol === 'ollama';
  const selectedPreset = getProviderPreset(draft.presetId);
  const cachedCount = activeProfile.cachedModels.length;

  return (
    <View>
      <Text style={[styles.sectionTitle, { color: colors.text }]}>
        Provider profiles
      </Text>
      <Text style={[styles.caption, { color: colors.textMuted }]}>
        Save multiple providers. The active provider answers questions. A backup
        provider takes over on network error, timeout, 429 or 5xx. Keys stay
        encrypted on this phone, keyed by profile.
      </Text>

      {providerState.profiles.map(profile => {
        const selected = profile.id === activeId;
        const isFallback = providerState.fallbackProfileId === profile.id;
        return (
          <View
            key={profile.id}
            style={[
              styles.profileCard,
              {
                backgroundColor: selected ? colors.surfaceLight : colors.surface,
                borderColor: selected ? colors.primary : colors.border,
              },
            ]}>
            <Pressable
              testID={`profile-${profile.id}`}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityLabel={`Use profile ${profile.name}`}
              onPress={() => {
                if (!selected) {
                  handleUseProfile(profile.id).catch(() => undefined);
                }
              }}>
              <View style={styles.profileHeader}>
                <Text style={[styles.profileName, { color: colors.text }]}>
                  {profile.name}
                </Text>
                {selected ? (
                  <Badge label="ACTIVE" colors={colors} />
                ) : null}
                {isFallback ? <Badge label="BACKUP" colors={colors} /> : null}
              </View>
              <Text
                style={[styles.profileLine, { color: colors.textSecondary }]}
                numberOfLines={1}>
                {profile.model || 'No model yet'} ·{' '}
                {profile.baseUrl || 'No Base URL'}
              </Text>
              <Text style={[styles.profileLine, { color: colors.textMuted }]}>
                {profile.protocol} · Key: {maskApiKey(profile.apiKey)} ·{' '}
                {profile.cachedModels.length > 0
                  ? `${profile.cachedModels.length} cached models`
                  : 'no cached models'}
              </Text>
            </Pressable>
            {selected ? (
              <View style={styles.profileActions}>
                <SmallButton
                  testID="profile-new"
                  label="+ New"
                  onPress={() => {
                    handleNewProfile().catch(() => undefined);
                  }}
                  colors={colors}
                />
                <SmallButton
                  testID="profile-duplicate"
                  label="Duplicate"
                  onPress={() => {
                    handleDuplicateProfile().catch(() => undefined);
                  }}
                  colors={colors}
                />
                <SmallButton
                  testID="profile-fallback"
                  label={isFallback ? 'Remove backup' : 'Set as backup'}
                  onPress={() => {
                    handleToggleFallback().catch(() => undefined);
                  }}
                  colors={colors}
                />
                <SmallButton
                  testID="profile-delete"
                  label="Delete"
                  variant="danger"
                  disabled={providerState.profiles.length <= 1}
                  onPress={() => {
                    handleDeleteProfile().catch(() => undefined);
                  }}
                  colors={colors}
                />
              </View>
            ) : null}
          </View>
        );
      })}

      {fallbackProfile ? (
        <View
          style={[
            styles.inlineRow,
            { borderColor: colors.borderLight },
          ]}>
          <Text style={[styles.caption, { color: colors.textSecondary }]}>
            Backup: {fallbackProfile.name} · {fallbackProfile.model || 'no model'}
          </Text>
          <SmallButton
            label="Use backup"
            onPress={handleUseFallback}
            colors={colors}
          />
        </View>
      ) : null}

      <Text
        style={[
          styles.fieldLabel,
          styles.sectionLabel,
          { color: colors.textSecondary },
        ]}>
        Editing: {draft.name}
        {dirty ? ' (unsaved changes)' : ''}
      </Text>

      <InputField
        testID="profile-name"
        label="Profile name"
        value={draft.name}
        onChangeText={text => patchDraft({ name: text })}
        placeholder="My provider"
        colors={colors}
      />

      <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
        Preset
      </Text>
      <View style={styles.chipWrap}>
        {FLOATING_PROVIDERS.map(provider => (
          <Chip
            key={provider.id}
            testID={`provider-${provider.id}`}
            label={provider.name}
            selected={draft.presetId === provider.id}
            onPress={() => handleSelectPreset(provider.id)}
            colors={colors}
          />
        ))}
      </View>
      <Text style={[styles.caption, { color: colors.textMuted }]}>
        {selectedPreset.keyHint}
      </Text>

      <View style={styles.chipWrap}>
        {(['openai-compatible', 'anthropic', 'ollama'] as const).map(
          protocol => (
            <Chip
              key={protocol}
              testID={`protocol-${protocol}`}
              label={
                protocol === 'openai-compatible'
                  ? 'OpenAI-compatible'
                  : protocol === 'anthropic'
                    ? 'Anthropic'
                    : 'Ollama'
              }
              selected={draft.protocol === protocol}
              onPress={() => patchDraft({ protocol })}
              colors={colors}
            />
          ),
        )}
      </View>

      <InputField
        testID="settings-base-url"
        label="Base URL"
        value={draft.baseUrl}
        onChangeText={text => {
          patchDraft({ baseUrl: text });
          setConnectionStatus('idle');
          setConnectionError('');
          setTestMessage('');
        }}
        placeholder={selectedPreset.baseUrl || 'https://api.example.com/v1'}
        keyboardType="url"
        colors={colors}
      />

      <InputField
        testID="settings-api-key"
        label={draftKeyOptional ? 'API key (optional for local)' : 'API key'}
        value={draft.apiKey}
        onChangeText={text => {
          patchDraft({ apiKey: text });
          setConnectionStatus('idle');
        }}
        placeholder={draftKeyOptional ? 'Leave empty for local' : 'sk-…'}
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

      <InputField
        testID="settings-model"
        label="Model ID (manual fallback)"
        value={draft.model}
        onChangeText={text => {
          patchDraft({ model: text });
          setConnectionStatus('idle');
        }}
        placeholder={
          selectedPreset.models[0] ?? 'Type a model ID, or pick from the list'
        }
        colors={colors}
      />

      <View style={styles.modelActionRow}>
        <SmallButton
          testID="open-model-picker"
          label={`Choose model${
            cachedCount > 0 ? ` (${cachedCount})` : ''
          }`}
          onPress={() => setPickerVisible(true)}
          colors={colors}
        />
        <SmallButton
          testID="refresh-models-button"
          label={modelsLoading ? 'Loading…' : 'Refresh models'}
          onPress={handleRefreshModels}
          colors={colors}
          disabled={modelsLoading || activeKeyMissing}
        />
        {modelsLoading ? (
          <SmallButton
            testID="cancel-models-button"
            label="Cancel"
            onPress={handleCancelModels}
            colors={colors}
            variant="secondary"
          />
        ) : null}
      </View>

      <Text style={[styles.caption, { color: colors.textMuted }]}>
        {modelsState.status === 'loading'
          ? 'Loading models…'
          : modelsState.status === 'error'
            ? `Error: ${modelsState.message}${
                modelsState.attemptedUrls.length > 0
                  ? ` · Tried: ${redactSecrets(
                      modelsState.attemptedUrls.join(', '),
                      draft.apiKey,
                    )}`
                  : ''
              }`
            : modelsState.status === 'ready'
              ? `Connected · ${modelsState.count} models · Checked ${formatCheckedAt(
                  modelsState.cachedAt,
                )}${modelsState.endpoint ? ` · ${redactSecrets(modelsState.endpoint, draft.apiKey)}` : ''}`
              : cachedCount > 0
                ? `Cached: ${cachedCount} models · ${formatCheckedAt(
                    activeProfile.lastCheckedAt,
                  )}`
                : 'Models load automatically after you enter a Base URL and API key (or a keyless local URL).'}
      </Text>

      {selectedPreset.models.length > 0 ? (
        <>
          <Text
            style={[
              styles.fieldLabel,
              styles.sectionLabel,
              { color: colors.textSecondary },
            ]}>
            Fallback model hints (live list replaces these)
          </Text>
          <View style={styles.chipWrap}>
            {selectedPreset.models.map(item => {
              const selected = normalizeModelId(draft.model, draft.protocol) === item;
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
          Favorite models ({storeSettings.favoriteModels.length}/
          {MAX_FAVORITE_MODELS})
        </Text>
        <SmallButton
          testID="save-favorite-button"
          label="Save current model"
          onPress={() => {
            handleAddFavorite().catch(() => undefined);
          }}
          colors={colors}
        />
      </View>
      {storeSettings.favoriteModels.length === 0 ? (
        <Text style={[styles.caption, { color: colors.textMuted }]}>
          Save up to 3 models. Tap the model chip in the floating card or use
          long-press → Switch provider to cycle saved profiles.
        </Text>
      ) : (
        storeSettings.favoriteModels.map(favorite => (
          <View key={favorite} style={styles.favoriteRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Use model ${favorite}`}
              onPress={() => handleSelectModel(favorite)}
              style={[
                styles.favoriteChip,
                {
                  backgroundColor:
                    normalizeModel(draft.model) === favorite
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
                      normalizeModel(draft.model) === favorite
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
              onPress={() => {
                handleRemoveFavorite(favorite).catch(() => undefined);
              }}
              style={styles.favoriteRemove}>
              <Text style={[styles.linkText, { color: colors.error }]}>
                Remove
              </Text>
            </Pressable>
          </View>
        ))
      )}

      <Text
        style={[
          styles.fieldLabel,
          styles.sectionLabel,
          { color: colors.textSecondary },
        ]}>
        Reasoning effort (optional)
      </Text>
      <View style={styles.chipWrap}>
        {FLOATING_REASONING_EFFORTS.map(effort => (
          <Chip
            key={effort}
            testID={`reasoning-${effort}`}
            label={effort === 'default' ? 'Default' : effort}
            selected={draft.reasoningEffort === effort}
            onPress={() =>
              patchDraft({ reasoningEffort: effort as FloatingReasoningEffort })
            }
            colors={colors}
          />
        ))}
      </View>
      <Text style={[styles.caption, { color: colors.textMuted }]}>
        Default sends no reasoning field, so providers that do not support it
        never return 400.
      </Text>

      <InputField
        testID="settings-timeout"
        label="Timeout (milliseconds)"
        value={String(draft.timeoutMs)}
        onChangeText={text =>
          patchDraft({
            timeoutMs: Number(text.replace(/[^0-9]/g, '')) || 0,
          })
        }
        keyboardType="numeric"
        placeholder="25000"
        colors={colors}
      />

      <InputField
        testID="settings-custom-headers"
        label='Custom headers (JSON, optional, e.g. {"HTTP-Referer":"https://app"})'
        value={headersText}
        onChangeText={text => {
          setHeadersText(text);
          const parsed = parseCustomHeadersJson(text);
          setHeadersError(parsed.error ?? '');
        }}
        placeholder='{"HTTP-Referer":"https://myapp.example"}'
        multiline
        colors={colors}
      />
      {headersError ? (
        <Text style={[styles.caption, { color: colors.error }]}>
          {headersError}
        </Text>
      ) : null}

      {formMessage ? (
        <Text
          style={[
            styles.settingsMessage,
            { color: formMessageError ? colors.error : colors.success },
          ]}>
          {formMessage}
        </Text>
      ) : null}

      <Pressable
        testID="save-settings-button"
        accessibilityRole="button"
        accessibilityLabel="Save profile"
        onPress={() => {
          handleSaveProfile().catch(() => undefined);
        }}
        style={({ pressed }) => [
          styles.primaryButton,
          {
            backgroundColor: colors.primary,
            opacity: pressed ? 0.78 : 1,
          },
        ]}>
        <Text style={[styles.primaryButtonText, { color: colors.onPrimary }]}>
          Save profile
        </Text>
      </Pressable>

      <Pressable
        testID="test-connection-button"
        accessibilityRole="button"
        accessibilityLabel="Test connection"
        disabled={testing}
        onPress={() => {
          handleTestConnection().catch(() => undefined);
        }}
        style={({ pressed }) => [
          styles.secondaryButton,
          {
            backgroundColor: colors.surfaceLight,
            borderColor: colors.border,
            opacity: testing ? 0.45 : pressed ? 0.78 : 1,
          },
        ]}>
        <Text style={[styles.primaryButtonText, { color: colors.text }]}>
          {testing ? 'Testing…' : 'Test connection'}
        </Text>
      </Pressable>

      <View style={styles.resultChips}>
        <Badge
          label={
            testing
              ? 'Models: checking…'
              : testModelsOk === false
                ? 'Models: failed'
                : cachedCount || pickerModels.length
                  ? `Models: Connected · ${cachedCount || pickerModels.length} models loaded`
                  : 'Models: not tested'
          }
          colors={colors}
        />
        <Badge
          label={
            testing
              ? 'Key check: waiting…'
              : testKeyOk === true
                ? 'Key check: OK'
                : testKeyOk === false
                  ? 'Key check: failed'
                  : 'Key check: not tested'
          }
          colors={colors}
        />
        {connectionStatus === 'invalid' ? (
          <Badge label="Invalid key" colors={colors} />
        ) : null}
        {connectionStatus === 'connected' ? (
          <Badge label="Connected" colors={colors} />
        ) : null}
      </View>

      {testMessage ? (
        <Text
          style={[
            styles.settingsMessage,
            { color: testError ? colors.error : colors.success },
          ]}>
          {testMessage}
        </Text>
      ) : null}

      {errorDetails ? (
        <View style={styles.errorBox}>
          <SmallButton
            testID="copy-error-details"
            label="Copy error details (API key removed)"
            onPress={() => {
              handleCopyErrorDetails().catch(() => undefined);
            }}
            colors={colors}
          />
          <Text
            selectable
            style={[styles.errorDetails, { color: colors.textSecondary }]}>
            {errorDetails}
          </Text>
        </View>
      ) : null}

      <Text
        style={[
          styles.fieldLabel,
          styles.sectionLabel,
          { color: colors.textSecondary },
        ]}>
        JSON config import / export
      </Text>
      <View style={styles.inlineRow}>
        <Text style={[styles.caption, { color: colors.textSecondary }]}>
          Include API keys in export
        </Text>
        <Switch
          testID="export-include-keys"
          accessibilityLabel="Include API keys in export"
          value={includeKeys}
          onValueChange={setIncludeKeys}
          trackColor={{ false: colors.border, true: colors.primary }}
          thumbColor={includeKeys ? colors.onPrimary : colors.surfaceLight}
        />
      </View>
      <View style={styles.modelActionRow}>
        <SmallButton
          testID="export-json-button"
          label="Export JSON"
          onPress={handleExport}
          colors={colors}
        />
        <SmallButton
          testID="share-json-button"
          label="Share JSON"
          onPress={() => {
            handleShareExport().catch(() => undefined);
          }}
          colors={colors}
        />
      </View>
      {exportText ? (
        <TextInput
          testID="export-json-output"
          multiline
          value={exportText}
          style={[
            styles.codeBox,
            {
              color: colors.text,
              backgroundColor: colors.surfaceLight,
              borderColor: colors.border,
            },
          ]}
        />
      ) : null}
      <TextInput
        testID="import-json-input"
        multiline
        value={importText}
        onChangeText={setImportText}
        placeholder="Paste exported provider JSON here…"
        placeholderTextColor={colors.textMuted}
        selectionColor={colors.primary}
        autoCapitalize="none"
        autoCorrect={false}
        style={[
          styles.codeBox,
          {
            color: colors.text,
            backgroundColor: colors.surfaceLight,
            borderColor: colors.border,
          },
        ]}
      />
      <SmallButton
        testID="import-json-button"
        label="Import JSON"
        onPress={() => {
          handleImport().catch(() => undefined);
        }}
        colors={colors}
        variant="primary"
      />
      {configMessage ? (
        <Text
          style={[
            styles.settingsMessage,
            { color: configError ? colors.error : colors.success },
          ]}>
          {configMessage}
        </Text>
      ) : null}

      <Text
        style={[
          styles.fieldLabel,
          styles.sectionLabel,
          { color: colors.textSecondary },
        ]}>
        Persona, bubble and phone actions
      </Text>
      <InputField
        testID="settings-persona"
        label="Custom system prompt / persona (optional)"
        value={personaDraft}
        onChangeText={text => {
          // Keep every character, including spaces, while typing.
          setPersonaDraft(text);
        }}
        onFocus={() => {
          personaFocusedRef.current = true;
        }}
        onBlur={() => {
          personaFocusedRef.current = false;
          savePersona(personaDraft).catch(() => undefined);
        }}
        placeholder="Leave empty to use the neutral BD Assistant default."
        multiline
        colors={colors}
      />
      <Text style={[styles.caption, { color: colors.textMuted }]}>
        Leave empty to use the neutral default: {'"'}You are BD Assistant, a
        helpful, concise, and reliable AI assistant.{'"'} A custom persona stays
        on this phone. It is never added to a provider config export.
      </Text>
      <View style={styles.modelActionRow}>
        <SmallButton
          testID="export-persona-button"
          label="Export persona backup"
          onPress={() => {
            handleExportPersona().catch(() => undefined);
          }}
          colors={colors}
        />
        <SmallButton
          testID="import-persona-button"
          label="Import persona backup"
          onPress={() => {
            handleImportPersona().catch(() => undefined);
          }}
          colors={colors}
        />
      </View>
      {personaMessage ? (
        <Text
          testID="persona-message"
          style={[
            styles.settingsMessage,
            { color: personaError ? colors.error : colors.success },
          ]}>
          {personaMessage}
        </Text>
      ) : null}

      <View style={styles.inlineRow}>
        <View style={styles.permissionText}>
          <Text style={[styles.rowTitle, { color: colors.text }]}>
            Bubble image
          </Text>
          <Text style={[styles.caption, { color: colors.textMuted }]}>
            {nativeStatus.customBubbleImage
              ? 'Custom image on this phone. It shows uncropped, with a GIF playing when it has one.'
              : 'Built-in character (Rem or Riya). Pick a .gif or .png to show your own image instead.'}
          </Text>
        </View>
      </View>
      <View style={styles.modelActionRow}>
        <SmallButton
          testID="choose-bubble-image-button"
          label="Choose bubble image (.gif / .png)"
          onPress={() => {
            handlePickAvatar().catch(() => undefined);
          }}
          colors={colors}
          disabled={avatarBusy}
        />
        <SmallButton
          testID="reset-bubble-image-button"
          label="Reset to built-in character"
          onPress={() => {
            handleResetAvatar().catch(() => undefined);
          }}
          colors={colors}
          disabled={avatarBusy || !nativeStatus.customBubbleImage}
        />
      </View>
      <CharacterStudio colors={colors} />
      <RemStatusCard colors={colors} />

      <View style={styles.inlineRow}>
        <View style={styles.permissionText}>
          <Text style={[styles.rowTitle, { color: colors.text }]}>
            Screen reader (optional)
          </Text>
          <Text style={[styles.caption, { color: colors.textMuted }]}>
            {nativeStatus.accessibilityEnabled
              ? 'On. The Read screen chip can read the current app.'
              : 'Off. Turn on "OpenPhoneUse" in Android Settings → Accessibility to read the screen.'}
          </Text>
        </View>
        <Switch
          testID="accessibility-dummy-switch"
          accessibilityLabel="Screen reader status"
          value={nativeStatus.accessibilityEnabled}
          onValueChange={() => floatingBridge.openAccessibilitySettings()}
          trackColor={{ false: colors.border, true: colors.primary }}
          thumbColor={
            nativeStatus.accessibilityEnabled ? colors.onPrimary : colors.surfaceLight
          }
        />
      </View>
      <View style={styles.modelActionRow}>
        <SmallButton
          testID="open-accessibility-settings-button"
          label="Open accessibility settings"
          onPress={() => floatingBridge.openAccessibilitySettings()}
          colors={colors}
        />
      </View>
      <Text style={[styles.caption, { color: colors.textMuted }]}>
        Setup hint: Android Settings → Accessibility → "BD Assistant screen
        reader (Optional)" → Allow. Password fields are skipped, protected
        screens are never read, and nothing is stored or sent on its own.
      </Text>

      <View style={styles.inlineRow}>
        <View style={styles.permissionText}>
          <Text style={[styles.rowTitle, { color: colors.text }]}>
            Safe phone actions
          </Text>
          <Text style={[styles.caption, { color: colors.textMuted }]}>
            Off by default. Lets BD Assistant tap, type, scroll, go Back / Home
            or open an app only when you ask. Sensitive actions ask for
            confirmation in the card first.
          </Text>
        </View>
        <Switch
          testID="screen-actions-switch"
          accessibilityLabel="Safe phone actions"
          value={screenActionsEnabled}
          onValueChange={enabled => {
            setScreenActionsEnabled(enabled);
            floatingBridge.setScreenActionsEnabled(enabled);
            persistScreenActionsEnabled(enabled).catch(() => undefined);
          }}
          trackColor={{ false: colors.border, true: colors.primary }}
          thumbColor={screenActionsEnabled ? colors.onPrimary : colors.surfaceLight}
        />
      </View>
      <View style={styles.inlineRow}>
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
          value={storeSettings.streaming}
          onValueChange={streaming => {
            const next = normalizeSettings({
              ...useFloatingStore.getState().settings,
              streaming,
            });
            setSettings(next);
            persistSettings(next).catch(() => undefined);
          }}
          trackColor={{ false: colors.border, true: colors.primary }}
          thumbColor={
            storeSettings.streaming ? colors.onPrimary : colors.surfaceLight
          }
        />
      </View>

      <ModelPickerModal
        visible={pickerVisible}
        onClose={() => setPickerVisible(false)}
        models={pickerModels}
        favorites={storeSettings.favoriteModels}
        recent={draft.recentModels}
        selectedModel={normalizeModelId(draft.model, draft.protocol)}
        usingFallbackHints={
          activeProfile.cachedModels.length === 0 && pickerModels.length > 0
        }
        onSelect={handleSelectModel}
        onToggleFavorite={favorite => {
          handleToggleFavorite(favorite).catch(() => undefined);
        }}
        capabilities={capabilityOverrides}
        onToggleCapability={handleToggleCapability}
        colors={colors}
      />
    </View>
  );
}

function setStatusMessageSafe(
  handler: ((message: string) => void) | undefined,
  message: string,
): void {
  if (handler) {
    handler(message);
  } else {
    useFloatingStore.getState().setStatusMessage(message);
  }
}
