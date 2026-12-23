import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  FLOATING_RADIUS,
  FLOATING_SPACING,
  type FloatingThemeColors,
} from '../floating/tokens';
import { bondingBadge, normalizeBondingStats } from './bonding';
import {
  PET_BUBBLE_MODE_LABELS,
  PET_BUBBLE_MODES,
  PET_DEFAULT_FPS,
  PET_STATES,
  type PetBubbleMode,
  type PetState,
} from './petPackTypes';
import {
  PET_STUDIO_ROWS,
  describeStateSource,
  petPackManager,
  previewStudioManifest,
  type PetActiveState,
  type PetLibraryEntry,
  type PetStudioDraft,
  type StudioPng,
  type StudioStateSource,
} from './petPackManager';

interface PetPackStudioProps {
  colors: FloatingThemeColors;
}

function parseOptionalInt(text: string): number | null {
  const clean = text.trim();
  if (!/^\d+$/.test(clean)) {
    return null;
  }
  const value = Number(clean);
  return value > 0 ? value : null;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) {
    return '0 KB';
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * Beginner-friendly PNG-only Pet Pack Creator.
 *
 * 1. Type a pet name and optional FPS.
 * 2. For each of the 12 states pick one sprite-sheet PNG or several frame
 *    PNGs. Unpicked states fall back to idle_sheet.png.
 * 3. Build & Activate Pet writes pack.json, store.json, README.md and all 12
 *    sheets with Kotlin, stores them in the pet library and shows the pet on
 *    the bubble at once.
 * 4. Export .zip packs `pets/<id>/` into `<id>-pack.zip` and opens the share
 *    sheet.
 */
export function PetPackStudio({
  colors,
}: PetPackStudioProps): React.JSX.Element {
  const [name, setName] = useState('');
  const [fpsText, setFpsText] = useState(String(PET_DEFAULT_FPS));
  const [sources, setSources] = useState<
    Partial<Record<PetState, StudioStateSource>>
  >({});
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [messageIsError, setMessageIsError] = useState(false);
  const [active, setActive] = useState<PetActiveState>({
    mode: 'ring',
    packId: '',
    packName: '',
  });
  const [library, setLibrary] = useState<PetLibraryEntry[]>([]);
  const [bonding, setBonding] = useState('');

  const setNote = useCallback((text: string, isError = false): void => {
    setMessage(text);
    setMessageIsError(isError);
  }, []);

  const refresh = useCallback(async (): Promise<void> => {
    const [nextActive, packs] = await Promise.all([
      petPackManager.getActive(),
      petPackManager.listPacks(),
    ]);
    setActive(nextActive);
    setLibrary(packs);
    if (nextActive.packId) {
      const store = await petPackManager.getStore(nextActive.packId);
      setBonding(
        store ? bondingBadge(normalizeBondingStats(store.bonding)) : '',
      );
    } else {
      setBonding('');
    }
  }, []);

  useEffect(() => {
    refresh().catch(() => undefined);
  }, [refresh]);

  const replaceSource = useCallback(
    (state: PetState, source: StudioStateSource | null): void => {
      setSources(prev => {
        const next = {...prev};
        if (source) {
          next[state] = source;
        } else {
          delete next[state];
        }
        return next;
      });
    },
    [],
  );

  const pickSheet = useCallback(
    async (state: PetState): Promise<void> => {
      setBusy(`sheet-${state}`);
      try {
        const images = await petPackManager.pickPng(false);
        const image: StudioPng | undefined = images[0];
        if (image) {
          replaceSource(state, {kind: 'sheet', image});
          setNote(`${state}: sheet ${image.name} picked.`);
        }
      } finally {
        setBusy(null);
      }
    },
    [replaceSource, setNote],
  );

  const pickFrames = useCallback(
    async (state: PetState, append: boolean): Promise<void> => {
      setBusy(`frames-${state}`);
      try {
        const images = await petPackManager.pickPng(true);
        if (images.length === 0) {
          return;
        }
        setSources(prev => {
          const previous = prev[state];
          const kept =
            append && previous && previous.kind === 'frames'
              ? previous.images
              : [];
          const seen = new Set(kept.map(item => item.path));
          const merged = [
            ...kept,
            ...images.filter(item => !seen.has(item.path)),
          ];
          return {
            ...prev,
            [state]: {kind: 'frames', images: merged},
          };
        });
        setNote(`${state}: ${images.length} frame PNG(s) picked.`);
      } finally {
        setBusy(null);
      }
    },
    [setNote],
  );

  const setColumns = useCallback(
    (state: PetState, text: string): void => {
      const columns = parseOptionalInt(text);
      setSources(prev => {
        const current = prev[state];
        if (!current) {
          return prev;
        }
        return {
          ...prev,
          [state]:
            current.kind === 'sheet'
              ? {...current, columns, rows: null}
              : {...current, columns},
        };
      });
    },
    [],
  );

  const handleBuild = useCallback(async (): Promise<void> => {
    const draft: PetStudioDraft = {
      name,
      fps: parseOptionalInt(fpsText) ?? PET_DEFAULT_FPS,
      states: sources,
    };
    const preview = previewStudioManifest(draft);
    if (!preview.ok) {
      setNote(preview.error, true);
      return;
    }
    setBusy('build');
    try {
      const result = await petPackManager.buildPack(preview.request);
      if (!result.ok) {
        setNote(result.error ?? 'Could not build the pet pack.', true);
        return;
      }
      const packName = result.pack?.name ?? preview.manifest.name;
      setNote(
        `${packName} built as ${preview.manifest.id} and set on the bubble.`,
      );
      await refresh();
    } finally {
      setBusy(null);
    }
  }, [fpsText, name, refresh, setNote, sources]);

  const handleImport = useCallback(async (): Promise<void> => {
    setBusy('import');
    try {
      const result = await petPackManager.importZip();
      if (result.cancelled) {
        return;
      }
      if (!result.ok) {
        setNote(result.error ?? 'This pack could not be imported.', true);
        return;
      }
      const label = result.pack?.name ?? 'Pet pack';
      setNote(`${label} imported and set on the bubble.`);
      await refresh();
    } finally {
      setBusy(null);
    }
  }, [refresh, setNote]);

  const handleExport = useCallback(async (): Promise<void> => {
    if (!active.packId) {
      setNote('Build or activate a pack before exporting.', true);
      return;
    }
    setBusy('export');
    try {
      const result = await petPackManager.exportZip(active.packId);
      if (!result.ok) {
        setNote(result.error ?? 'Could not export the pack.', true);
        return;
      }
      setNote(
        result.path
          ? `Saved ${result.path}. Share sheet opened.`
          : 'Pack .zip ready. Share sheet opened.',
      );
    } finally {
      setBusy(null);
    }
  }, [active.packId, setNote]);

  const handleMode = useCallback(
    async (mode: PetBubbleMode): Promise<void> => {
      setBusy(`mode-${mode}`);
      try {
        const ok = await petPackManager.setMode(mode);
        if (!ok) {
          setNote('Rebuild the Android app to change the bubble mode.', true);
          return;
        }
        await refresh();
        setNote(`Bubble mode: ${PET_BUBBLE_MODE_LABELS[mode]}.`);
      } finally {
        setBusy(null);
      }
    },
    [refresh, setNote],
  );

  const handleActivate = useCallback(
    async (packId: string): Promise<void> => {
      setBusy(`activate-${packId}`);
      try {
        const ok = await petPackManager.activate(packId);
        if (!ok) {
          setNote('Could not activate that pack.', true);
          return;
        }
        await refresh();
        setNote('Pet pack activated on the bubble.');
      } finally {
        setBusy(null);
      }
    },
    [refresh, setNote],
  );

  const disabled = busy !== null;
  const pickedCount = PET_STATES.filter(state => sources[state]).length;

  return (
    <View>
      <Text style={[styles.caption, {color: colors.textMuted}]}>
        Import a finished .zip pack, or make a new pack from PNG images only.
        No JSON editing or zip tools needed.
      </Text>

      <View style={styles.badgeRow}>
        <Text
          testID="pet-active-pack"
          style={[styles.rowTitle, {color: colors.text}]}>
          {active.packName
            ? `Active: ${active.packName}`
            : 'Active: no pet pack yet'}
        </Text>
        {bonding ? (
          <View
            style={[
              styles.bondBadge,
              {backgroundColor: colors.surfaceLight, borderColor: colors.border},
            ]}>
            <Text
              testID="pet-bonding-badge"
              accessibilityLabel={`Bonding: ${bonding}`}
              style={[styles.bondBadgeText, {color: colors.textSecondary}]}>
              {bonding}
            </Text>
          </View>
        ) : null}
      </View>

      <Text style={[styles.rowTitle, {color: colors.text}]}>
        Bubble mode
      </Text>
      <View style={styles.chipRow}>
        {PET_BUBBLE_MODES.map(mode => {
          const selected = active.mode === mode;
          return (
            <Pressable
              key={mode}
              testID={`pet-mode-${mode}`}
              accessibilityRole="button"
              accessibilityState={{selected, disabled}}
              accessibilityLabel={`Bubble mode ${PET_BUBBLE_MODE_LABELS[mode]}`}
              disabled={disabled}
              onPress={() => {
                handleMode(mode).catch(() => undefined);
              }}
              style={[
                styles.modeChip,
                {
                  backgroundColor: selected ? colors.primary : colors.surfaceLight,
                  borderColor: colors.border,
                  opacity: disabled ? 0.5 : 1,
                },
              ]}>
              <Text
                style={[
                  styles.modeChipText,
                  {color: selected ? colors.onPrimary : colors.text},
                ]}>
                {PET_BUBBLE_MODE_LABELS[mode]}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.importRow}>
        <Pressable
          testID="pet-import-zip"
          accessibilityRole="button"
          accessibilityLabel="Import pet pack zip"
          accessibilityState={{disabled}}
          disabled={disabled}
          onPress={() => {
            handleImport().catch(() => undefined);
          }}
          style={[
            styles.actionButton,
            {
              backgroundColor: colors.surfaceLight,
              borderColor: colors.border,
              opacity: disabled ? 0.5 : 1,
            },
          ]}>
          <Text style={[styles.actionButtonText, {color: colors.text}]}>
            {busy === 'import' ? 'Importing…' : 'Import .zip pack'}
          </Text>
        </Pressable>
        <Pressable
          testID="pet-export-zip"
          accessibilityRole="button"
          accessibilityLabel="Export pet pack as zip"
          accessibilityState={{disabled}}
          disabled={disabled}
          onPress={() => {
            handleExport().catch(() => undefined);
          }}
          style={[
            styles.actionButton,
            {
              backgroundColor: colors.surfaceLight,
              borderColor: colors.border,
              opacity: disabled ? 0.5 : 1,
            },
          ]}>
          <Text style={[styles.actionButtonText, {color: colors.text}]}>
            {busy === 'export' ? 'Exporting…' : 'Export .zip'}
          </Text>
        </Pressable>
      </View>

      {library.length > 0 ? (
        <View style={styles.library}>
          <Text style={[styles.rowTitle, {color: colors.text}]}>
            Pet library
          </Text>
          {library.map(entry => (
            <View
              key={entry.id}
              style={[styles.libraryRow, {borderColor: colors.borderLight}]}>
              <View style={styles.libraryText}>
                <Text style={[styles.rowTitle, {color: colors.text}]}>
                  {entry.name}
                  {entry.id === active.packId ? ' · active' : ''}
                </Text>
                <Text style={[styles.caption, {color: colors.textMuted}]}>
                  {entry.id} · {entry.fps} FPS · {entry.sheetCount || 12}{' '}
                  sheets · {formatBytes(entry.sizeBytes)}
                </Text>
              </View>
              <Pressable
                testID={`pet-activate-${entry.id}`}
                accessibilityRole="button"
                accessibilityLabel={`Activate ${entry.name}`}
                accessibilityState={{
                  disabled: disabled || entry.id === active.packId,
                }}
                disabled={disabled || entry.id === active.packId}
                onPress={() => {
                  handleActivate(entry.id).catch(() => undefined);
                }}
                style={[
                  styles.smallButton,
                  {
                    backgroundColor: colors.surfaceLight,
                    borderColor: colors.border,
                    opacity:
                      disabled || entry.id === active.packId ? 0.5 : 1,
                  },
                ]}>
                <Text style={[styles.smallButtonText, {color: colors.text}]}>
                  Use
                </Text>
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}

      <Text style={[styles.rowTitle, {color: colors.text, marginTop: 12}]}>
        New pack from PNGs
      </Text>
      <Text style={[styles.label, {color: colors.textSecondary}]}>
        Pet name
      </Text>
      <TextInput
        testID="pet-name-input"
        value={name}
        onChangeText={setName}
        placeholder="For example DeviG"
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
      <Text style={[styles.label, {color: colors.textSecondary}]}>
        FPS (default {PET_DEFAULT_FPS})
      </Text>
      <TextInput
        testID="pet-fps-input"
        value={fpsText}
        onChangeText={setFpsText}
        keyboardType="number-pad"
        placeholder={String(PET_DEFAULT_FPS)}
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

      <Text style={[styles.caption, {color: colors.textMuted, marginTop: 8}]}>
        {pickedCount} of 12 states picked. Idle is required; the other states
        fall back to idle_sheet.png.
      </Text>

      {PET_STUDIO_ROWS.map(row => {
        const source = sources[row.state];
        const rowBusy =
          busy === `sheet-${row.state}` || busy === `frames-${row.state}`;
        return (
          <View
            key={row.state}
            style={[styles.stateRow, {borderColor: colors.borderLight}]}>
            <Text style={[styles.rowTitle, {color: colors.text}]}>
              {row.state}
              {row.state === 'idle' ? ' (required)' : ''}
            </Text>
            <Text style={[styles.caption, {color: colors.textMuted}]}>
              {row.label}
            </Text>
            <Text style={[styles.caption, {color: colors.textSecondary}]}>
              {describeStateSource(source)}
            </Text>
            <View style={styles.stateActions}>
              <Pressable
                testID={`pet-sheet-${row.state}`}
                accessibilityRole="button"
                accessibilityLabel={`Pick sheet PNG for ${row.state}`}
                accessibilityState={{disabled}}
                disabled={disabled}
                onPress={() => {
                  pickSheet(row.state).catch(() => undefined);
                }}
                style={[
                  styles.smallButton,
                  {
                    backgroundColor: colors.surfaceLight,
                    borderColor: colors.border,
                    opacity: disabled ? 0.5 : 1,
                  },
                ]}>
                <Text style={[styles.smallButtonText, {color: colors.text}]}>
                  {rowBusy ? '…' : 'Sheet PNG'}
                </Text>
              </Pressable>
              <Pressable
                testID={`pet-frames-${row.state}`}
                accessibilityRole="button"
                accessibilityLabel={`Pick frame PNGs for ${row.state}`}
                accessibilityState={{disabled}}
                disabled={disabled}
                onPress={() => {
                  pickFrames(row.state, false).catch(() => undefined);
                }}
                style={[
                  styles.smallButton,
                  {
                    backgroundColor: colors.surfaceLight,
                    borderColor: colors.border,
                    opacity: disabled ? 0.5 : 1,
                  },
                ]}>
                <Text style={[styles.smallButtonText, {color: colors.text}]}>
                  Frames
                </Text>
              </Pressable>
              {source && source.kind === 'frames' ? (
                <Pressable
                  testID={`pet-add-frames-${row.state}`}
                  accessibilityRole="button"
                  accessibilityLabel={`Add more frame PNGs for ${row.state}`}
                  accessibilityState={{disabled}}
                  disabled={disabled}
                  onPress={() => {
                    pickFrames(row.state, true).catch(() => undefined);
                  }}
                  style={[
                    styles.smallButton,
                    {
                      backgroundColor: colors.surfaceLight,
                      borderColor: colors.border,
                      opacity: disabled ? 0.5 : 1,
                    },
                  ]}>
                  <Text style={[styles.smallButtonText, {color: colors.text}]}>
                    + Frames
                  </Text>
                </Pressable>
              ) : null}
              {source ? (
                <Pressable
                  testID={`pet-clear-${row.state}`}
                  accessibilityRole="button"
                  accessibilityLabel={`Clear ${row.state} source`}
                  accessibilityState={{disabled}}
                  disabled={disabled}
                  onPress={() => replaceSource(row.state, null)}
                  style={[
                    styles.smallButton,
                    {
                      backgroundColor: colors.surfaceLight,
                      borderColor: colors.border,
                      opacity: disabled ? 0.5 : 1,
                    },
                  ]}>
                  <Text style={[styles.smallButtonText, {color: colors.error}]}>
                    Clear
                  </Text>
                </Pressable>
              ) : null}
            </View>
            {source ? (
              <View style={styles.columnsRow}>
                <Text style={[styles.caption, {color: colors.textSecondary}]}>
                  Columns (optional)
                </Text>
                <TextInput
                  testID={`pet-columns-${row.state}`}
                  value={source.columns ? String(source.columns) : ''}
                  onChangeText={text => setColumns(row.state, text)}
                  keyboardType="number-pad"
                  placeholder="Auto"
                  placeholderTextColor={colors.textMuted}
                  selectionColor={colors.primary}
                  style={[
                    styles.columnsInput,
                    {
                      color: colors.text,
                      backgroundColor: colors.surfaceLight,
                      borderColor: colors.border,
                    },
                  ]}
                />
              </View>
            ) : null}
          </View>
        );
      })}

      <Pressable
        testID="pet-build-button"
        accessibilityRole="button"
        accessibilityLabel="Build and activate pet"
        accessibilityState={{disabled: disabled || !name.trim()}}
        disabled={disabled || !name.trim()}
        onPress={() => {
          handleBuild().catch(() => undefined);
        }}
        style={[
          styles.buildButton,
          {
            backgroundColor: colors.primary,
            borderColor: colors.primary,
            opacity: disabled || !name.trim() ? 0.5 : 1,
          },
        ]}>
        <Text style={[styles.buildButtonText, {color: colors.onPrimary}]}>
          {busy === 'build' ? 'Building…' : 'Build & Activate Pet'}
        </Text>
      </Pressable>

      {message ? (
        <Text
          testID="pet-studio-message"
          accessibilityLiveRegion="polite"
          style={[
            styles.message,
            {color: messageIsError ? colors.error : colors.success},
          ]}>
          {message}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  caption: {
    fontSize: 12,
    lineHeight: 17,
  },
  rowTitle: {
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 20,
  },
  badgeRow: {
    marginTop: FLOATING_SPACING.sm,
    gap: FLOATING_SPACING.xs,
  },
  bondBadge: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: FLOATING_RADIUS.full,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  bondBadgeText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: FLOATING_SPACING.sm,
    marginTop: FLOATING_SPACING.sm,
  },
  modeChip: {
    borderWidth: 1,
    borderRadius: FLOATING_RADIUS.md,
    paddingHorizontal: 10,
    paddingVertical: 10,
    minHeight: 44,
    justifyContent: 'center',
  },
  modeChipText: {
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 16,
  },
  importRow: {
    flexDirection: 'row',
    gap: FLOATING_SPACING.sm,
    marginTop: FLOATING_SPACING.sm,
  },
  actionButton: {
    flex: 1,
    borderWidth: 1,
    borderRadius: FLOATING_RADIUS.md,
    paddingHorizontal: FLOATING_SPACING.sm,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
  },
  actionButtonText: {
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 18,
  },
  library: {
    marginTop: FLOATING_SPACING.md,
  },
  libraryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: FLOATING_SPACING.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingVertical: FLOATING_SPACING.sm,
  },
  libraryText: {
    flex: 1,
  },
  label: {
    fontSize: 12,
    lineHeight: 17,
    marginTop: FLOATING_SPACING.sm,
    marginBottom: 4,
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
  stateRow: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingVertical: FLOATING_SPACING.sm,
    gap: 2,
  },
  stateActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: FLOATING_SPACING.xs,
    marginTop: FLOATING_SPACING.xs,
  },
  smallButton: {
    borderWidth: 1,
    borderRadius: FLOATING_RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    minHeight: 36,
    justifyContent: 'center',
  },
  smallButtonText: {
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 16,
  },
  columnsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: FLOATING_SPACING.sm,
    marginTop: FLOATING_SPACING.xs,
  },
  columnsInput: {
    borderWidth: 1,
    borderRadius: FLOATING_RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 13,
    lineHeight: 18,
    minWidth: 72,
    minHeight: 36,
  },
  buildButton: {
    borderWidth: 1,
    borderRadius: FLOATING_RADIUS.md,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    marginTop: FLOATING_SPACING.md,
  },
  buildButtonText: {
    fontSize: 15,
    fontWeight: '700',
    lineHeight: 20,
  },
  message: {
    fontSize: 12,
    lineHeight: 17,
    marginTop: FLOATING_SPACING.sm,
  },
});
