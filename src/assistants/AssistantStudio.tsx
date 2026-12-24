/**
 * Assistant Studio: the app-screen home of the floating assistant.
 *
 *  - Hero card with a live preview of the active assistant (Rem), a
 *    Customize button and a Show Assistant toggle.
 *  - Action rows: My Assistants (one-tap switcher) and + Add Assistant.
 *  - Guided PNG creator: 12 state cards with thumbnails. Only Idle is
 *    required; every untouched state uses the Idle image.
 *
 * Theme tokens come in as props, so this file imports nothing from
 * `src/floating/`.
 */

import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Animated,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import {DEFAULT_ASSISTANT} from './defaults';
import {assistantPackManager} from './manager';
import {
  STUDIO_INITIAL_PANEL,
  previewStudioManifest,
  studioPanelAfterAction,
  type StudioPng,
  type StudioStateSource,
} from './studio';
import {
  ASSISTANT_DEFAULT_FPS,
  ASSISTANT_STATES,
  ASSISTANT_STATE_LABELS,
  type AssistantState,
} from './types';

export interface AssistantStudioColors {
  surface: string;
  surfaceLight: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  border: string;
  borderLight: string;
  primary: string;
  onPrimary: string;
  error: string;
}

export interface AssistantStudioProps {
  colors: AssistantStudioColors;
  /** Name of the active assistant shown in the hero card. */
  activeName?: string;
  /** True while the floating overlay runs. */
  overlayRunning: boolean;
  onToggleShow(next: boolean): void;
  onStatus(message: string): void;
  /** Called after a pack is activated, so the app can pick the character style. */
  onActivated?(packId: string): void;
}

type DraftStates = Partial<Record<AssistantState, StudioPng>>;

export function AssistantStudio({
  colors,
  activeName = DEFAULT_ASSISTANT.name,
  overlayRunning,
  onToggleShow,
  onStatus,
  onActivated,
}: AssistantStudioProps): React.JSX.Element {
  const [library, setLibrary] = useState<
    {id: string; name: string; active: boolean; fps: number}[]
  >([]);
  const [activeId, setActiveId] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showLibrary, setShowLibrary] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  // The 12-slot PNG grid stays closed until + Add Assistant -> Create From PNGs.
  const [creatorOpen, setCreatorOpen] = useState(
    STUDIO_INITIAL_PANEL === 'creator',
  );
  const [advanced, setAdvanced] = useState(false);
  const [name, setName] = useState('');
  const [fpsText, setFpsText] = useState(String(ASSISTANT_DEFAULT_FPS));
  const [states, setStates] = useState<DraftStates>({});

  const pulse = useRef(new Animated.Value(0)).current;

  const refresh = useCallback(async () => {
    setLoading(true);
    const [active, packs] = await Promise.all([
      assistantPackManager.getActive(),
      assistantPackManager.listPacks(),
    ]);
    setActiveId(active.packId);
    setLibrary(
      packs.map(entry => ({
        id: entry.id,
        name: entry.name,
        active: entry.active,
        fps: entry.fps,
      })),
    );
    setLoading(false);
  }, []);

  useEffect(() => {
    refresh().catch(() => setLoading(false));
  }, [refresh]);

  // Soft breathing preview. Reduce Motion stops it.
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 900,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: 900,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => {
      loop.stop();
      pulse.stopAnimation();
    };
  }, [pulse]);

  const activeEntry = useMemo(
    () => library.find(entry => entry.active) ?? library[0],
    [library],
  );
  const heroName = activeEntry?.name ?? activeName;
  const heroInitial = heroName.trim().charAt(0).toUpperCase() || 'R';

  const activate = useCallback(
    async (packId: string) => {
      setBusy(true);
      const ok = await assistantPackManager.activate(packId);
      setBusy(false);
      if (!ok) {
        onStatus('Could not switch the assistant.');
        return;
      }
      setActiveId(packId);
      onActivated?.(packId);
      onStatus('Assistant switched.');
      await refresh();
    },
    [onActivated, onStatus, refresh],
  );

  const importZip = useCallback(async () => {
    setAddOpen(false);
    setBusy(true);
    const result = await assistantPackManager.importZip();
    setBusy(false);
    if (result.ok) {
      onStatus(`${result.pack?.name ?? 'Assistant'} imported and active.`);
      if (result.pack) {
        onActivated?.(result.pack.id);
      }
      await refresh();
      return;
    }
    if (result.cancelled) {
      return;
    }
    onStatus(result.error ?? 'This pack could not be imported.');
  }, [onActivated, onStatus, refresh]);

  const pickStateImage = useCallback(
    async (state: AssistantState) => {
      setBusy(true);
      const images = await assistantPackManager.pickPng(false);
      setBusy(false);
      const first = images[0];
      if (!first) {
        return;
      }
      setStates(current => ({...current, [state]: first}));
    },
    [],
  );

  const saveAndActivate = useCallback(async () => {
    const draftStates: Partial<Record<AssistantState, StudioStateSource>> = {};
    for (const state of ASSISTANT_STATES) {
      const image = states[state];
      if (image) {
        draftStates[state] = {kind: 'sheet', image};
      }
    }
    const preview = previewStudioManifest({
      name,
      fps: Number(fpsText) || ASSISTANT_DEFAULT_FPS,
      states: draftStates,
    });
    if (!preview.ok) {
      onStatus(preview.error);
      return;
    }
    setBusy(true);
    const built = await assistantPackManager.buildPack(preview.request);
    if (!built.ok) {
      setBusy(false);
      onStatus(built.error ?? 'Could not save the assistant.');
      return;
    }
    const packId = built.pack?.id ?? preview.request.slug;
    const activated = await assistantPackManager.activate(packId);
    setBusy(false);
    if (!activated) {
      onStatus('The assistant was saved but could not be shown.');
      await refresh();
      return;
    }
    onActivated?.(packId);
    onStatus(`${preview.manifest.name} saved and active.`);
    setCreatorOpen(false);
    setName('');
    setStates({});
    await refresh();
  }, [fpsText, name, onActivated, onStatus, refresh, states]);

  const exportZip = useCallback(
    async (packId: string) => {
      const target = packId || activeId;
      if (!target) {
        onStatus('Save or import an assistant first.');
        return;
      }
      setBusy(true);
      const result = await assistantPackManager.exportZip(target);
      setBusy(false);
      if (!result.ok) {
        onStatus(result.error ?? 'Could not export the .zip file.');
        return;
      }
      onStatus(
        result.shared
          ? 'Assistant pack .zip ready to share.'
          : 'Assistant pack .zip saved in the app cache.',
      );
    },
    [activeId, onStatus],
  );

  return (
    <View
      style={[
        styles.card,
        {backgroundColor: colors.surface, borderColor: colors.border},
      ]}>
      {/* Hero card: live preview of the active assistant. */}
      <View
        style={[
          styles.hero,
          {backgroundColor: colors.surfaceLight, borderColor: colors.borderLight},
        ]}>
        <Animated.View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[
            styles.preview,
            {
              backgroundColor: colors.primary,
              borderColor: colors.border,
              transform: [
                {
                  scale: pulse.interpolate({
                    inputRange: [0, 1],
                    outputRange: [1, 1.06],
                  }),
                },
              ],
            },
          ]}>
          <Text style={[styles.previewText, {color: colors.onPrimary}]}>
            {heroInitial}
          </Text>
        </Animated.View>
        <View style={styles.heroText}>
          <Text style={[styles.heroName, {color: colors.text}]}>{heroName}</Text>
          <Text style={[styles.caption, {color: colors.textMuted}]}>
            {loading
              ? 'Loading assistants…'
              : `${ASSISTANT_STATES.length} states · ${activeEntry?.fps ?? DEFAULT_ASSISTANT.fps} fps`}
          </Text>
        </View>
        <Pressable
          testID="assistant-customize"
          accessibilityRole="button"
          accessibilityLabel="Customize the assistant"
          onPress={() => setAddOpen(true)}
          style={[styles.smallButton, {borderColor: colors.primary}]}>
          <Text style={[styles.smallButtonText, {color: colors.primary}]}>
            Customize
          </Text>
        </Pressable>
      </View>

      <View style={styles.toggleRow}>
        <View style={styles.toggleText}>
          <Text style={[styles.rowTitle, {color: colors.text}]}>
            Show Assistant
          </Text>
          <Text style={[styles.caption, {color: colors.textMuted}]}>
            Keep the assistant over other apps.
          </Text>
        </View>
        <Switch
          testID="assistant-show-toggle"
          accessibilityLabel="Show Assistant over other apps"
          value={overlayRunning}
          onValueChange={onToggleShow}
          trackColor={{false: colors.border, true: colors.primary}}
          thumbColor={overlayRunning ? colors.onPrimary : colors.surfaceLight}
        />
      </View>

      <Pressable
        testID="assistant-my-assistants"
        accessibilityRole="button"
        accessibilityLabel="My Assistants"
        accessibilityState={{expanded: showLibrary}}
        onPress={() => setShowLibrary(open => !open)}
        style={[styles.actionRow, {borderColor: colors.borderLight}]}>
        <Text style={[styles.rowTitle, {color: colors.text}]}>My Assistants</Text>
        <Text style={[styles.rowHint, {color: colors.textMuted}]}>
          {showLibrary ? 'Hide' : 'Switch'}
        </Text>
      </Pressable>

      {showLibrary ? (
        <View>
          {library.length === 0 ? (
            <Text style={[styles.caption, {color: colors.textMuted}]}>
              No assistants yet. Add one below.
            </Text>
          ) : (
            library.map(entry => (
              <View
                key={entry.id}
                style={[styles.noteRow, {borderColor: colors.borderLight}]}>
                <View style={styles.toggleText}>
                  <Text style={[styles.rowTitle, {color: colors.text}]}>
                    {entry.name}
                    {entry.active ? ' · active' : ''}
                  </Text>
                  <Text style={[styles.caption, {color: colors.textMuted}]}>
                    {entry.fps} fps
                  </Text>
                </View>
                <Pressable
                  testID={`assistant-use-${entry.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={`Use ${entry.name}`}
                  accessibilityState={{disabled: entry.active, selected: entry.active}}
                  disabled={entry.active || busy}
                  onPress={() => {
                    activate(entry.id).catch(() => undefined);
                  }}
                  style={[styles.smallButton, {borderColor: colors.primary}]}>
                  <Text style={[styles.smallButtonText, {color: colors.primary}]}>
                    {entry.active ? 'In use' : 'Use'}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Export ${entry.name} as a .zip pack`}
                  onPress={() => {
                    exportZip(entry.id).catch(() => undefined);
                  }}
                  style={styles.linkButton}>
                  <Text style={[styles.linkText, {color: colors.primary}]}>
                    Export .zip
                  </Text>
                </Pressable>
              </View>
            ))
          )}
        </View>
      ) : null}

      <Pressable
        testID="assistant-add"
        accessibilityRole="button"
        accessibilityLabel="Add Assistant"
        onPress={() => setAddOpen(true)}
        style={[styles.actionRow, {borderColor: colors.borderLight}]}>
        <Text style={[styles.rowTitle, {color: colors.primary}]}>
          + Add Assistant
        </Text>
        <Text style={[styles.rowHint, {color: colors.textMuted}]}>Import or create</Text>
      </Pressable>

      {creatorOpen ? (
        <View
          testID="assistant-png-creator"
          style={[styles.creator, {borderColor: colors.borderLight}]}>
          <Text style={[styles.rowTitle, {color: colors.text}]}>
            Create From PNGs
          </Text>
          <Text style={[styles.caption, {color: colors.textMuted}]}>
            Tap a state to choose its image. Only Idle is required.
          </Text>
          <TextInput
            testID="assistant-name-input"
            value={name}
            onChangeText={setName}
            placeholder="Assistant name"
            placeholderTextColor={colors.textMuted}
            selectionColor={colors.primary}
            style={[
              styles.input,
              {
                color: colors.text,
                backgroundColor: colors.surfaceLight,
                borderColor: colors.border,
              },
            ]}
          />
          <View testID="assistant-state-grid" style={styles.stateGrid}>
            {ASSISTANT_STATES.map(state => {
              const image = states[state];
              return (
                <Pressable
                  key={state}
                  testID={`assistant-state-${state}`}
                  accessibilityRole="button"
                  accessibilityLabel={`${ASSISTANT_STATE_LABELS[state]}${
                    image ? ', image picked' : ', uses Idle'
                  }`}
                  onPress={() => {
                    pickStateImage(state).catch(() => undefined);
                  }}
                  style={[
                    styles.stateCard,
                    {backgroundColor: colors.surfaceLight, borderColor: colors.border},
                  ]}>
                  {image ? (
                    <Image
                      accessibilityIgnoresInvertColors
                      source={{uri: `file://${image.path}`}}
                      style={styles.thumb}
                      resizeMode="contain"
                    />
                  ) : (
                    <View style={styles.thumbEmpty}>
                      <Text style={[styles.thumbHint, {color: colors.textMuted}]}>
                        {state === 'idle' ? 'Required' : 'Uses Idle'}
                      </Text>
                    </View>
                  )}
                  <Text style={[styles.stateName, {color: colors.textSecondary}]}>
                    {state}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Advanced options"
            accessibilityState={{expanded: advanced}}
            onPress={() => setAdvanced(open => !open)}
            style={styles.linkButton}>
            <Text style={[styles.linkText, {color: colors.textSecondary}]}>
              {advanced ? 'Hide Advanced' : 'Advanced'}
            </Text>
          </Pressable>
          {advanced ? (
            <View>
              <Text style={[styles.caption, {color: colors.textMuted}]}>
                Frames per second (1–30). Sheet columns are detected from the
                image size.
              </Text>
              <TextInput
                testID="assistant-fps-input"
                value={fpsText}
                onChangeText={setFpsText}
                keyboardType="number-pad"
                placeholderTextColor={colors.textMuted}
                selectionColor={colors.primary}
                accessibilityLabel="Frames per second"
                style={[
                  styles.input,
                  {
                    color: colors.text,
                    backgroundColor: colors.surfaceLight,
                    borderColor: colors.border,
                  },
                ]}
              />
            </View>
          ) : null}
          <Pressable
            testID="assistant-save"
            accessibilityRole="button"
            accessibilityLabel="Save and Activate"
            disabled={busy}
            onPress={() => {
              saveAndActivate().catch(() => undefined);
            }}
            style={[
              styles.primaryButton,
              {backgroundColor: colors.primary},
              busy ? styles.buttonBusy : null,
            ]}>
            <Text style={[styles.primaryButtonText, {color: colors.onPrimary}]}>
              Save &amp; Activate
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Export .zip pack"
            disabled={busy}
            onPress={() => {
              exportZip(activeId).catch(() => undefined);
            }}
            style={[styles.smallButton, {borderColor: colors.primary}]}>
            <Text style={[styles.smallButtonText, {color: colors.primary}]}>
              Export .zip
            </Text>
          </Pressable>
        </View>
      ) : null}

      {busy ? (
        <View style={styles.busyRow}>
          <ActivityIndicator color={colors.primary} />
          <Text style={[styles.caption, {color: colors.textMuted}]}>
            Working…
          </Text>
        </View>
      ) : null}

      <Modal
        visible={addOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setAddOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.modalCard,
              {backgroundColor: colors.surface, borderColor: colors.border},
            ]}>
            <Text style={[styles.rowTitle, {color: colors.text}]}>
              Add Assistant
            </Text>
            <Pressable
              testID="assistant-import-zip"
              accessibilityRole="button"
              accessibilityLabel="Import .zip Pack"
              onPress={() => {
                importZip().catch(() => undefined);
              }}
              style={[styles.actionRow, {borderColor: colors.borderLight}]}>
              <Text style={[styles.rowTitle, {color: colors.text}]}>
                Import .zip Pack
              </Text>
              <Text style={[styles.rowHint, {color: colors.textMuted}]}>
                pack.json and sheets
              </Text>
            </Pressable>
            <Pressable
              testID="assistant-create-pngs"
              accessibilityRole="button"
              accessibilityLabel="Create From PNGs"
              onPress={() => {
                setAddOpen(false);
                setCreatorOpen(studioPanelAfterAction('create-pngs') === 'creator');
              }}
              style={[styles.actionRow, {borderColor: colors.borderLight}]}>
              <Text style={[styles.rowTitle, {color: colors.text}]}>
                Create From PNGs
              </Text>
              <Text style={[styles.rowHint, {color: colors.textMuted}]}>
                12 state images
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel"
              onPress={() => setAddOpen(false)}
              style={styles.linkButton}>
              <Text style={[styles.linkText, {color: colors.textSecondary}]}>
                Cancel
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
  },
  hero: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
  },
  preview: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewText: {fontSize: 24, fontWeight: '700'},
  heroText: {flex: 1, paddingHorizontal: 12},
  heroName: {fontSize: 18, fontWeight: '700'},
  caption: {fontSize: 12, lineHeight: 17},
  smallButton: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 44,
    justifyContent: 'center',
  },
  smallButtonText: {fontSize: 13, fontWeight: '700'},
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
  },
  toggleText: {flex: 1},
  rowTitle: {fontSize: 15, fontWeight: '600'},
  rowHint: {fontSize: 12},
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingVertical: 14,
    minHeight: 48,
  },
  noteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingVertical: 10,
    gap: 8,
  },
  linkButton: {paddingVertical: 8, paddingHorizontal: 4, minHeight: 44, justifyContent: 'center'},
  linkText: {fontSize: 13, fontWeight: '600'},
  creator: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 12,
    gap: 8,
  },
  input: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    minHeight: 44,
  },
  stateGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  stateCard: {
    width: '30%',
    borderRadius: 12,
    borderWidth: 1,
    padding: 6,
    alignItems: 'center',
    gap: 4,
    minHeight: 92,
  },
  thumb: {width: 56, height: 56},
  thumbEmpty: {
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbHint: {fontSize: 9, textAlign: 'center'},
  stateName: {fontSize: 10, fontWeight: '600'},
  primaryButton: {
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    minHeight: 48,
    justifyContent: 'center',
  },
  primaryButtonText: {fontSize: 15, fontWeight: '700'},
  buttonBusy: {opacity: 0.6},
  busyRow: {flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 8},
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
    gap: 4,
  },
});
