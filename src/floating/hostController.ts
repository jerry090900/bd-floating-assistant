import {
  addFloatingEventListener,
  FLOATING_EVENTS,
  floatingBridge,
  isFloatingNativeAvailable,
  type FloatingAskEvent,
  type FloatingListModelsEvent,
  type FloatingOpenAppEvent,
  type FloatingPickModelEvent,
  type FloatingRememberEvent,
  type FloatingSpeakEvent,
  type FloatingVoiceErrorEvent,
} from './bridge';
import {
  findModelEntry,
  listAllModels,
  modelListJson,
  normalizeLocalGgufModels,
  selectModelTarget,
  type AllModelEntry,
} from './allModels';
import {
  agentPlanJson,
  agentPlanReply,
  buildPhonePlan,
  type PhonePlan,
} from './phoneAgent';
import { composeSystemPrompt } from './apiClient';
import { mathReply, parseDailyIntent, type DailyIntent } from './dailyActions';
import { friendlyErrorMessage, isAbortError } from './errors';
import { evaluateMath, normalizeMathInput } from './mathEval';
import { useFloatingStore } from './floatingStore';
import { createNativeAdapter } from './nativeAdapter';
import {
  buildModelSwitchTargets,
  getFallbackProfile,
  nextModelSwitchTarget,
  profileToSettings,
  rememberRecentModel,
  setActiveProfile,
  updateProfile,
} from './providerStore';
import {
  DEFAULT_TIMEOUT_MS,
  normalizeSettings,
  validateSettings,
} from './settings';
import {
  hydrateFloatingStore,
  persistHistory,
  persistNotes,
  persistProviderState,
  persistSettings,
} from './storage';
import {
  DEFAULT_WEB_SEARCH_PREFS,
  isWebSearchMode,
  loadWebSearchPrefs,
  nextWebMode,
  normalizeWebSearchPrefs,
  persistWebSearchPrefs,
  webModeLabel,
  type WebSearchPrefs,
} from './webSearchPrefs';
import { shouldSearchWeb } from './webAuto';
import { resolveStopOutcome } from './stopState';
import { createStreamBatcher, type StreamBatcher } from './streamThrottle';
import { runFloatingWebResearch } from './webSearch';
import type {
  FloatingAskChunkListener,
  FloatingConversationMessage,
  FloatingHostAdapter,
  FloatingPlaybackProgress,
} from './types';

/**
 * BD-AI MERGE HOOK — host adapter.
 *
 * In this standalone app the adapter streams from an OpenAI-compatible API
 * and speaks with Android system TTS. When you copy this module into BD-ai,
 * replace `createBdAiAdapter` with the BD-ai adapter (see
 * MERGE_INTO_BD_AI.md).
 */
export function createBdAiAdapter(): FloatingHostAdapter {
  // BD-AI MERGE HOOK — provider profiles + fallback live in providerStore.ts.
  return createNativeAdapter({
    getSettings: () => useFloatingStore.getState().settings,
    getFallbackSettings: () => {
      const state = useFloatingStore.getState();
      const fallback = getFallbackProfile(state.providerState);
      if (!fallback) {
        return null;
      }
      return normalizeSettings(
        profileToSettings(fallback, state.settings),
      );
    },
    onFallback: (_primary, fallback) => {
      const message = `Main provider failed. Using backup: ${fallback.model || 'backup profile'}`;
      useFloatingStore.getState().setStatusMessage(message);
      if (isFloatingNativeAvailable()) {
        floatingBridge.showStatus(message, false);
        if (fallback.model) {
          floatingBridge.setModelLabel(fallback.model);
        }
      }
    },
  });
}

export interface FloatingHostConnection {
  adapter: FloatingHostAdapter;
  disconnect(): void;
}

function canSpeak(adapter: FloatingHostAdapter): boolean {
  const candidate = adapter as FloatingHostAdapter & {
    isSpeaking?: () => boolean;
  };
  return (
    typeof candidate.isSpeaking === 'function' && candidate.isSpeaking()
  );
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Answer a whole local command before any network call: a math expression,
 * a timer, an alarm, a reminder, a YouTube search, directions or a message
 * draft. Returns null for normal chat.
 */
/**
 * BD-AI MERGE HOOK — local `.gguf` models.
 *
 * BD-ai returns its downloaded models here, for example
 * `[{ id: 'qwen3-4b', name: 'Qwen3 4B', path: '/data/.../qwen3-4b.gguf' }]`.
 * They then appear in the floating card picker beside every remote model.
 * This standalone app has no on-device runner, so the list is empty.
 */
export function getLocalGgufModels(): unknown[] {
  return [];
}

export interface LocalAnswer {
  reply: string;
  intent?: DailyIntent;
  /** A bounded multi-step phone plan, run by the overlay. */
  plan?: PhonePlan;
}

/**
 * Answer a whole local command before any network call: a math expression,
 * a timer, an alarm, a reminder, a YouTube search, directions, a message
 * draft or a compound phone plan. Returns null for normal chat.
 */
export function resolveLocalAnswer(prompt: string): LocalAnswer | null {
  const intent = parseDailyIntent(prompt);
  if (intent) {
    return { reply: intent.reply, intent };
  }
  const plan = buildPhonePlan(prompt);
  if (plan) {
    return { reply: agentPlanReply(plan), plan };
  }
  const result = evaluateMath(prompt);
  if (result) {
    return { reply: mathReply(normalizeMathInput(prompt), result) };
  }
  return null;
}

function buildRememberNote(prompt: string, reply: string): string {
  const cleanPrompt = prompt.replace(/\s+/g, ' ').trim().slice(0, 160);
  const cleanReply = reply.replace(/\s+/g, ' ').trim().slice(0, 420);
  if (cleanPrompt && cleanReply) {
    return `Q: ${cleanPrompt} — A: ${cleanReply}`;
  }
  return cleanReply || cleanPrompt;
}

/** Connect the native overlay events to the host adapter. */
export function connectFloatingHost(
  adapter: FloatingHostAdapter = createBdAiAdapter(),
): FloatingHostConnection {
  const store = useFloatingStore;
  const subscriptions: Array<{ remove(): void }> = [];
  let speakingRequestId: string | null = null;
  let activeAskId: string | null = null;
  let speaking = false;
  // Web search mode is Auto until the saved setting says otherwise.
  let webPrefs: WebSearchPrefs = { ...DEFAULT_WEB_SEARCH_PREFS };
  let webAbort: AbortController | null = null;
  // Latest streamed text, so Stop can keep the partial answer.
  let lastAccumulated = '';
  // One stream batcher at a time, so Stop and New chat can cancel it.
  let activeBatcher: StreamBatcher | null = null;

  const setBubbleState = (
    state: 'idle' | 'thinking' | 'speaking' | 'searching',
  ): void => {
    store.getState().setBubbleState(state);
    if (isFloatingNativeAvailable()) {
      floatingBridge.setBubbleState(state);
    }
  };

  const showStatus = (message: string, isError = false): void => {
    if (isFloatingNativeAvailable()) {
      floatingBridge.showStatus(message, isError);
    }
  };

  const startSpeaking = (requestId: string, text: string): void => {
    const trimmed = text.trim();
    if (!trimmed) {
      return;
    }
    speaking = true;
    speakingRequestId = requestId;
    setBubbleState('speaking');
    Promise.resolve()
      .then(() =>
        adapter.onSpeak(trimmed, (progress: FloatingPlaybackProgress) => {
          if (speakingRequestId !== requestId) {
            return;
          }
          store.getState().setPlayback(progress);
          floatingBridge.sendPlayback(requestId, progress);
        }),
      )
      .then(() => {
        if (speakingRequestId === requestId) {
          speaking = false;
          speakingRequestId = null;
          floatingBridge.sendPlaybackStopped(requestId);
          const playback = store.getState().playback;
          store.getState().setPlayback({ ...playback, playing: false });
          if (store.getState().bubbleState === 'speaking') {
            setBubbleState('idle');
          }
          store.getState().setStatusMessage('Speech finished.');
        }
      })
      .catch(error => {
        if (speakingRequestId === requestId) {
          speaking = false;
          speakingRequestId = null;
          floatingBridge.sendPlaybackStopped(requestId);
          if (store.getState().bubbleState === 'speaking') {
            setBubbleState('idle');
          }
        }
        const message = friendlyErrorMessage(error);
        store.getState().setStatusMessage(`Speech failed: ${message}`);
        showStatus(`Speech failed: ${message}`, true);
      });
  };

  const stopSpeaking = (): void => {
    const requestId = speakingRequestId ?? activeAskId ?? '';
    const wasSpeaking = speaking || canSpeak(adapter);
    if (wasSpeaking) {
      if (typeof adapter.onStopSpeak === 'function') {
        adapter.onStopSpeak();
      } else {
        adapter.onStop();
      }
    }
    speaking = false;
    speakingRequestId = null;
    const playback = store.getState().playback;
    store.getState().setPlayback({ ...playback, playing: false });
    if (store.getState().bubbleState === 'speaking') {
      setBubbleState('idle');
    }
    if (wasSpeaking) {
      floatingBridge.sendPlaybackStopped(requestId);
    }
  };

  // Load saved settings, notes and history once.
  hydrateFloatingStore().then(() => {
    if (isFloatingNativeAvailable()) {
      floatingBridge.setModelLabel(store.getState().settings.model);
    }
  });

  loadWebSearchPrefs()
    .then(prefs => {
      webPrefs = prefs;
      if (isFloatingNativeAvailable()) {
        floatingBridge.setWebSearchMode(prefs.mode);
      }
    })
    .catch(() => undefined);

  // The Web chip cycles Off -> Auto -> On and asks the host to save it.
  subscriptions.push(
    addFloatingEventListener<{ enabled?: boolean; mode?: string }>(
      FLOATING_EVENTS.toggleWebSearch,
      event => {
        const requested = event?.mode;
        const mode = isWebSearchMode(requested)
          ? requested
          : typeof event?.enabled === 'boolean'
            ? event.enabled
              ? 'on'
              : 'off'
            : nextWebMode(webPrefs.mode);
        const next = normalizeWebSearchPrefs({ ...webPrefs, mode });
        webPrefs = next;
        persistWebSearchPrefs(next).catch(() => undefined);
        const label = `Web: ${webModeLabel(next.mode)}.`;
        if (isFloatingNativeAvailable()) {
          floatingBridge.setWebSearchMode(next.mode);
          floatingBridge.showStatus(label, false);
        }
        store.getState().setStatusMessage(label);
      },
    ),
  );

  subscriptions.push(
    addFloatingEventListener<FloatingAskEvent>(
      FLOATING_EVENTS.ask,
      event => {
        const requestId = event?.requestId ?? '';
        const prompt = (event?.prompt ?? '').trim();
        if (!prompt) {
          return;
        }
        if (activeAskId && activeAskId !== requestId) {
          adapter.onStopAsk?.();
        }
        stopSpeaking();

        // Math and daily commands never reach the model: no tokens, no
        // internet, instant answer.
        const local = resolveLocalAnswer(prompt);
        if (local) {
          activeAskId = requestId;
          store.getState().beginAsk(prompt);
          setBubbleState('thinking');
          if (local.intent && isFloatingNativeAvailable()) {
            floatingBridge.performDailyAction(
              local.intent.kind,
              JSON.stringify(local.intent.args),
            );
          }
          if (local.plan && isFloatingNativeAvailable()) {
            floatingBridge.performPhonePlan(agentPlanJson(local.plan));
          }
          store.getState().completeAsk(local.reply);
          setBubbleState('idle');
          store.getState().setStatusMessage(
            local.intent
              ? 'Done on this phone.'
              : local.plan
                ? 'Phone actions running. Tap Stop to cancel.'
                : 'Answered on this phone.',
          );
          persistHistory(store.getState().messages).catch(() => undefined);
          if (isFloatingNativeAvailable()) {
            floatingBridge.sendReply(requestId, local.reply);
          }
          activeAskId = null;
          return;
        }

        const state = store.getState();
        const history = state.messages.map(message => ({
          role: message.role,
          content: message.content,
        }));
        const settings = normalizeSettings(state.settings);
        const systemPrompt = composeSystemPrompt(
          settings.systemPrompt,
          state.notes,
          event?.screenContext ?? '',
        );
        const validation = validateSettings(settings);

        activeAskId = requestId;
        store.getState().beginAsk(prompt);
        setBubbleState('thinking');

        if (validation) {
          activeAskId = null;
          store.getState().failAsk(validation.message);
          setBubbleState('idle');
          store.getState().setStatusMessage(validation.message);
          if (isFloatingNativeAvailable()) {
            floatingBridge.sendAskFailed(requestId, validation.message);
          }
          return;
        }

        let accumulated = '';
        let sourceFooter = '';
        lastAccumulated = '';
        // Batch tokens to ~76 ms, so neither the store nor the bridge is
        // flooded on every character.
        activeBatcher?.cancel();
        const streamBatcher = createStreamBatcher(text => {
          if (activeAskId !== requestId) {
            return;
          }
          store.getState().appendStreamChunk(text);
          if (isFloatingNativeAvailable()) {
            floatingBridge.sendStreamChunk(requestId, text);
          }
        });
        activeBatcher = streamBatcher;
        const onChunk: FloatingAskChunkListener = chunk => {
          if (activeAskId !== requestId || !chunk) {
            return;
          }
          accumulated += chunk;
          lastAccumulated = accumulated;
          streamBatcher.push(accumulated);
        };

        const askWithWeb = async (): Promise<string> => {
          let groundedPrompt = systemPrompt;
          // Auto skips greetings and searches only live-fact questions.
          if (shouldSearchWeb(prompt, webPrefs.mode) && activeAskId === requestId) {
            setBubbleState('searching');
            showStatus('Searching web…');
            try {
              webAbort?.abort();
              webAbort =
                typeof AbortController === 'undefined'
                  ? null
                  : new AbortController();
              const research = await runFloatingWebResearch(prompt, {
                maxPages: webPrefs.maxPages,
                signal: webAbort?.signal,
                onStatus: status => {
                  if (activeAskId === requestId) {
                    showStatus(status);
                  }
                },
              });
              if (activeAskId !== requestId) {
                return '';
              }
              sourceFooter = research.footer;
              groundedPrompt = `${systemPrompt}\n\n${research.context.promptBlock}`;
              showStatus('Thinking…');
              store.getState().setStatusMessage(
                `${research.context.status}. Asking the model…`,
              );
            } catch (error) {
              if (activeAskId !== requestId) {
                return '';
              }
              const message = friendlyErrorMessage(error);
              showStatus(`Web search failed: ${message}. Answering without it.`, true);
              store.getState().setStatusMessage(`Web search failed: ${message}`);
            }
            if (activeAskId === requestId) {
              setBubbleState('thinking');
            }
          }
          const reply = await adapter.onAsk(prompt, onChunk, {
            history,
            systemPrompt: groundedPrompt,
          });
          return sourceFooter ? `${reply}${sourceFooter}` : reply;
        };

        Promise.resolve()
          .then(() => askWithWeb())
          .then(reply => {
            if (activeAskId !== requestId) {
              return;
            }
            activeAskId = null;
            streamBatcher.cancel();
            if (activeBatcher === streamBatcher) {
              activeBatcher = null;
            }
            const finalReply = (
              reply && reply.trim().length > 0 ? reply : accumulated
            ).trim();
            if (!finalReply) {
              const message =
                'The model returned an empty reply. Try again or check the model name.';
              store.getState().failAsk(message);
              setBubbleState('idle');
              store.getState().setStatusMessage(message);
              persistHistory(store.getState().messages).catch(() => undefined);
              if (isFloatingNativeAvailable()) {
                floatingBridge.sendAskFailed(requestId, message);
              }
              return;
            }
            store.getState().completeAsk(finalReply);
            setBubbleState('idle');
            store.getState().setStatusMessage('Reply ready.');
            persistHistory(store.getState().messages).catch(() => undefined);
            if (isFloatingNativeAvailable()) {
              floatingBridge.sendReply(requestId, finalReply);
            }
          })
          .catch(error => {
            if (activeAskId !== requestId) {
              return;
            }
            activeAskId = null;
            streamBatcher.cancel();
            if (activeBatcher === streamBatcher) {
              activeBatcher = null;
            }
            if (isAbortError(error) && accumulated.trim()) {
              const partial = accumulated.trim();
              store.getState().completeAsk(partial);
              setBubbleState('idle');
              store.getState().setStatusMessage('Stopped.');
              persistHistory(store.getState().messages).catch(() => undefined);
              if (isFloatingNativeAvailable()) {
                floatingBridge.sendReply(requestId, partial);
              }
              return;
            }
            const aborted = isAbortError(error);
            const message = aborted ? 'Stopped.' : friendlyErrorMessage(error);
            store.getState().failAsk(message);
            setBubbleState('idle');
            store.getState().setStatusMessage(
              aborted ? 'Stopped.' : `Could not answer: ${message}`,
            );
            persistHistory(store.getState().messages).catch(() => undefined);
            if (isFloatingNativeAvailable()) {
              floatingBridge.sendAskFailed(requestId, message);
            }
          });
      },
    ),
  );

  subscriptions.push(
    addFloatingEventListener<FloatingSpeakEvent>(
      FLOATING_EVENTS.toggleSpeak,
      event => {
        const requestId = event?.requestId ?? '';
        if (speaking || canSpeak(adapter)) {
          stopSpeaking();
          return;
        }
        startSpeaking(requestId, event?.text ?? '');
      },
    ),
  );

  subscriptions.push(
    addFloatingEventListener<FloatingSpeakEvent>(
      FLOATING_EVENTS.speak,
      event => {
        const requestId = event?.requestId ?? '';
        if (speaking || canSpeak(adapter)) {
          stopSpeaking();
        }
        startSpeaking(requestId, event?.text ?? '');
      },
    ),
  );

  subscriptions.push(
    addFloatingEventListener<Record<string, never>>(
      FLOATING_EVENTS.stop,
      () => {
        stopSpeaking();
        try {
          webAbort?.abort();
        } catch {
          // Ignore abort failures.
        }
        webAbort = null;
        activeBatcher?.cancel();
        activeBatcher = null;
        const stoppedId = activeAskId;
        if (!stoppedId) {
          return;
        }
        activeAskId = null;
        if (typeof adapter.onStopAsk === 'function') {
          adapter.onStopAsk();
        } else {
          adapter.onStop();
        }
        // Always resolve at once: the card never stays on "Stopping…".
        const outcome = resolveStopOutcome(lastAccumulated);
        lastAccumulated = '';
        setBubbleState('idle');
        store.getState().setStatusMessage(outcome.message);
        if (outcome.kind === 'partial') {
          store.getState().completeAsk(outcome.reply);
          persistHistory(store.getState().messages).catch(() => undefined);
          if (isFloatingNativeAvailable()) {
            floatingBridge.sendReply(stoppedId, outcome.reply);
          }
          return;
        }
        store.getState().failAsk(outcome.message);
        if (isFloatingNativeAvailable()) {
          floatingBridge.sendAskFailed(stoppedId, outcome.message);
        }
      },
    ),
  );

  const clearConversationEverywhere = (message: string): void => {
    activeBatcher?.cancel();
    activeBatcher = null;
    if (activeAskId) {
      activeAskId = null;
      if (typeof adapter.onStopAsk === 'function') {
        adapter.onStopAsk();
      } else {
        adapter.onStop();
      }
    }
    stopSpeaking();
    store.getState().resetConversation();
    setBubbleState('idle');
    persistHistory([]).catch(() => undefined);
    store.getState().setStatusMessage(message);
  };

  subscriptions.push(
    addFloatingEventListener<Record<string, never>>(
      FLOATING_EVENTS.newChat,
      () => {
        clearConversationEverywhere('New chat started.');
      },
    ),
  );

  subscriptions.push(
    addFloatingEventListener<Record<string, never>>(
      FLOATING_EVENTS.close,
      () => {
        if (activeAskId) {
          activeAskId = null;
        }
        adapter.onStop();
        speaking = false;
        speakingRequestId = null;
        store.getState().resetConversation();
        persistHistory([]).catch(() => undefined);
        store.getState().setStatusMessage('Floating assistant stopped.');
        adapter.onClose();
      },
    ),
  );

  subscriptions.push(
    addFloatingEventListener<FloatingOpenAppEvent>(
      FLOATING_EVENTS.openApp,
      event => {
        // The overlay sends its finished chat pairs, so the main app shows
        // the same conversation and the user can continue it there.
        const pairs = Array.isArray(event?.transcript) ? event.transcript : [];
        if (pairs.length > 0) {
          const now = Date.now();
          const messages: FloatingConversationMessage[] = [];
          pairs.forEach((pair, index) => {
            const prompt =
              typeof pair?.prompt === 'string' ? pair.prompt : '';
            const reply = typeof pair?.reply === 'string' ? pair.reply : '';
            if (prompt) {
              messages.push({
                id: `h-u-${index}-${now}`,
                role: 'user',
                content: prompt,
                createdAt: now + index * 2,
              });
            }
            if (reply) {
              messages.push({
                id: `h-a-${index}-${now}`,
                role: 'assistant',
                content: reply,
                createdAt: now + index * 2 + 1,
              });
            }
          });
          if (messages.length > 0) {
            store.getState().setMessages(messages);
            persistHistory(store.getState().messages).catch(() => undefined);
          }
        }
        adapter.onOpenMainApp();
      },
    ),
  );

  subscriptions.push(
    addFloatingEventListener<Record<string, never>>(
      FLOATING_EVENTS.paste,
      () => {
        (async () => {
          let text = '';
          try {
            text = (await floatingBridge.readClipboard()) ?? '';
          } catch {
            text = '';
          }
          const clean = text.trim().slice(0, 4000);
          if (!clean) {
            const message = 'Clipboard is empty or blocked by Android.';
            store.getState().setStatusMessage(message);
            showStatus(message, true);
            return;
          }
          if (isFloatingNativeAvailable()) {
            floatingBridge.submitPrompt(clean);
          }
        })().catch(() => undefined);
      },
    ),
  );

  subscriptions.push(
    addFloatingEventListener<Record<string, never>>(
      FLOATING_EVENTS.cycleModel,
      () => {
        const state = store.getState();
        const providerState = state.providerState;
        const targets = buildModelSwitchTargets(
          providerState,
          state.settings.favoriteModels,
        );
        if (targets.length === 0) {
          showStatus('No models saved. Add one in the app.', false);
          return;
        }
        const activeProfileId = providerState.activeProfileId;
        const target = nextModelSwitchTarget(
          targets,
          activeProfileId,
          state.settings.model,
        );
        if (!target) {
          return;
        }
        let nextProviderState = providerState;
        if (target.profileId !== activeProfileId) {
          nextProviderState = rememberRecentModel(
            providerState,
            target.profileId,
            target.model,
          );
          nextProviderState = updateProfile(
            nextProviderState,
            target.profileId,
            { model: target.model },
          );
          nextProviderState = setActiveProfile(
            nextProviderState,
            target.profileId,
          );
        } else {
          nextProviderState = updateProfile(providerState, activeProfileId, {
            model: target.model,
          });
          nextProviderState = rememberRecentModel(
            nextProviderState,
            activeProfileId,
            target.model,
          );
        }
        const profile = nextProviderState.profiles.find(
          item => item.id === nextProviderState.activeProfileId,
        );
        if (!profile) {
          return;
        }
        const updatedSettings = normalizeSettings({
          ...profileToSettings(profile, state.settings),
          timeoutMs: profile.timeoutMs || DEFAULT_TIMEOUT_MS,
        });
        store.getState().setProviderState(nextProviderState);
        store.getState().setSettings(updatedSettings);
        persistProviderState(nextProviderState).catch(() => undefined);
        persistSettings(updatedSettings).catch(() => undefined);
        if (isFloatingNativeAvailable()) {
          floatingBridge.setModelLabel(target.label);
          floatingBridge.showStatus(`Switched: ${target.label}`, false);
        }
        store.getState().setStatusMessage(`Switched: ${target.label}`);
      },
    ),
  );

  // The card header asked for every model: all providers plus `.gguf`.
  subscriptions.push(
    addFloatingEventListener<FloatingListModelsEvent>(
      FLOATING_EVENTS.listModels,
      event => {
        const requestId = event?.requestId ?? '';
        const state = store.getState();
        const entries = listAllModels(
          state.providerState.profiles,
          normalizeLocalGgufModels(getLocalGgufModels()),
        );
        if (isFloatingNativeAvailable()) {
          floatingBridge.showModelChooser(requestId, modelListJson(entries));
        }
      },
    ),
  );

  // One model tapped in the card list.
  subscriptions.push(
    addFloatingEventListener<FloatingPickModelEvent>(
      FLOATING_EVENTS.pickModel,
      event => {
        const state = store.getState();
        const entries: AllModelEntry[] = listAllModels(
          state.providerState.profiles,
          normalizeLocalGgufModels(getLocalGgufModels()),
        );
        const entry = findModelEntry(entries, event?.id ?? '');
        if (!entry) {
          showStatus('That model is no longer saved.', true);
          return;
        }
        if (entry.source === 'local') {
          showStatus('Local .gguf models run inside BD-ai.', false);
          return;
        }
        const target = selectModelTarget(entries, entry.id);
        if (!target) {
          return;
        }
        let nextState = rememberRecentModel(
          state.providerState,
          target.profileId,
          target.model,
        );
        nextState = updateProfile(nextState, target.profileId, {
          model: target.model,
        });
        nextState = setActiveProfile(nextState, target.profileId);
        const profile = nextState.profiles.find(
          item => item.id === nextState.activeProfileId,
        );
        if (!profile) {
          return;
        }
        const updatedSettings = normalizeSettings({
          ...profileToSettings(profile, state.settings),
          timeoutMs: profile.timeoutMs || DEFAULT_TIMEOUT_MS,
        });
        store.getState().setProviderState(nextState);
        store.getState().setSettings(updatedSettings);
        persistProviderState(nextState).catch(() => undefined);
        persistSettings(updatedSettings).catch(() => undefined);
        if (isFloatingNativeAvailable()) {
          floatingBridge.setModelLabel(entry.label);
          floatingBridge.showStatus(`Switched: ${entry.label}`, false);
        }
        store.getState().setStatusMessage(`Switched: ${entry.label}`);
      },
    ),
  );

  subscriptions.push(
    addFloatingEventListener<FloatingRememberEvent>(
      FLOATING_EVENTS.remember,
      event => {
        const note = buildRememberNote(
          event?.prompt ?? '',
          event?.reply ?? '',
        );
        if (!note) {
          showStatus('Nothing to remember yet.', true);
          return;
        }
        store.getState().addNote(note);
        persistNotes(store.getState().notes).catch(() => undefined);
        showStatus('Saved to notes.', false);
        store.getState().setStatusMessage('Saved to notes.');
      },
    ),
  );

  subscriptions.push(
    addFloatingEventListener<FloatingVoiceErrorEvent>(
      FLOATING_EVENTS.voiceError,
      event => {
        const message = event?.message?.trim();
        if (message) {
          store.getState().setStatusMessage(`Voice input: ${message}`);
        }
      },
    ),
  );

  return {
    adapter,
    disconnect(): void {
      subscriptions.forEach(subscription => subscription.remove());
      adapter.onStop();
    },
  };
}

// Keep makeId referenced for future host-side message ids in custom adapters.
export const createFloatingRequestId = (): string => makeId('floating');
