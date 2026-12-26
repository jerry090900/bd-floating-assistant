import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  FLOATING_RADIUS,
  FLOATING_SPACING,
  type FloatingThemeColors,
} from '../floating/tokens';
import {
  QUICK_FILTERS,
  canCopyFiltered,
  clearDebugLog,
  debugLogger,
  filterDebugEntries,
  flushDebugLog,
  formatDebugLine,
  matchCountLabel,
  subscribeDebugLog,
  type DebugLogEntry,
  type DebugLogger,
} from './debugLogger';

/** Clipboard, share sheet and file clear, wired by the app shell. */
export interface DebugLogsActions {
  copy(text: string): Promise<boolean>;
  shareFile(): Promise<boolean>;
  clearFile(): Promise<boolean>;
}

export interface DebugLogsScreenProps {
  colors: FloatingThemeColors;
  actions: DebugLogsActions;
  onClose: () => void;
  logger?: DebugLogger;
}

function chipTestId(tag: string): string {
  return `debug-filter-${tag.replace(/[[\]]/g, '').toLowerCase()}`;
}

/**
 * Debug Logs screen. Always reachable in release builds: no `__DEV__` gate.
 * The log list is one selectable text block, so a long capture stays cheap.
 */
export function DebugLogsScreen({
  colors,
  actions,
  onClose,
  logger = debugLogger,
}: DebugLogsScreenProps): React.JSX.Element {
  const [entries, setEntries] = useState<DebugLogEntry[]>(() => logger.entries());
  const [tag, setTag] = useState<string>('All');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');

  useEffect(() => {
    setEntries(logger.entries());
    return subscribeDebugLog(next => setEntries(next));
  }, [logger]);

  const filtered = useMemo(
    () => filterDebugEntries(entries, { tag, query }),
    [entries, query, tag],
  );
  const copyEnabled = canCopyFiltered(filtered.length);

  const handleCopyFiltered = useCallback(async () => {
    if (!copyEnabled) {
      return;
    }
    const text = filtered.map(formatDebugLine).join('\n');
    const copied = await actions.copy(text);
    setStatus(
      copied ? `Copied ${filtered.length} filtered line(s).` : 'Copy failed.',
    );
  }, [actions, copyEnabled, filtered]);

  const handleCopyAll = useCallback(async () => {
    const text = entries.map(formatDebugLine).join('\n');
    const copied = await actions.copy(text);
    setStatus(
      copied ? `Copied ${entries.length} buffered line(s).` : 'Copy failed.',
    );
  }, [actions, entries]);

  const handleShare = useCallback(async () => {
    flushDebugLog();
    const shared = await actions.shareFile();
    setStatus(
      shared
        ? 'Share sheet opened with floating-debug.log.'
        : 'Could not share floating-debug.log.',
    );
  }, [actions]);

  const handleClear = useCallback(async () => {
    clearDebugLog();
    setEntries([]);
    await actions.clearFile();
    setStatus('Debug log cleared on this phone.');
  }, [actions]);

  return (
    <View style={styles.screen} testID="debug-logs-screen">
      <View style={styles.headerRow}>
        <View style={styles.headerText}>
          <Text style={[styles.title, { color: colors.text }]}>Debug Logs</Text>
          <Text style={[styles.caption, { color: colors.textMuted }]}>
            {matchCountLabel(filtered.length, entries.length)}
          </Text>
        </View>
        <Pressable
          testID="debug-logs-close"
          accessibilityRole="button"
          accessibilityLabel="Close debug logs"
          onPress={onClose}
          style={[
            styles.closeButton,
            { backgroundColor: colors.surfaceLight, borderColor: colors.border },
          ]}>
          <Text style={[styles.actionText, { color: colors.text }]}>Close</Text>
        </Pressable>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipRow}
        testID="debug-filter-chips">
        {QUICK_FILTERS.map(filterTag => {
          const selected = tag === filterTag;
          return (
            <Pressable
              key={filterTag}
              testID={chipTestId(filterTag)}
              accessibilityRole="button"
              accessibilityLabel={`Filter ${filterTag}`}
              accessibilityState={{ selected }}
              onPress={() => setTag(filterTag)}
              style={[
                styles.chip,
                {
                  backgroundColor: selected ? colors.primary : colors.surfaceLight,
                  borderColor: selected ? colors.primary : colors.border,
                },
              ]}>
              <Text
                style={[
                  styles.chipText,
                  { color: selected ? colors.onPrimary : colors.text },
                ]}>
                {filterTag}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <TextInput
        testID="debug-search-input"
        value={query}
        onChangeText={setQuery}
        placeholder="Filter logs (e.g. [PACK])"
        placeholderTextColor={colors.textMuted}
        selectionColor={colors.primary}
        autoCapitalize="none"
        autoCorrect={false}
        style={[
          styles.search,
          {
            color: colors.text,
            backgroundColor: colors.surface,
            borderColor: colors.border,
          },
        ]}
      />
      <Text
        testID="debug-match-count"
        style={[styles.counter, { color: colors.textSecondary }]}>
        {matchCountLabel(filtered.length, entries.length)}
      </Text>

      <View style={styles.actionRow}>
        <Pressable
          testID="debug-copy-filtered"
          accessibilityRole="button"
          accessibilityLabel="Copy filtered"
          accessibilityState={{ disabled: !copyEnabled }}
          disabled={!copyEnabled}
          onPress={() => {
            handleCopyFiltered().catch(() => undefined);
          }}
          style={[
            styles.action,
            {
              backgroundColor: colors.primary,
              borderColor: colors.primary,
            },
            copyEnabled ? null : styles.disabledAction,
          ]}>
          <Text style={[styles.actionText, { color: colors.onPrimary }]}>
            Copy filtered
          </Text>
        </Pressable>
        <Pressable
          testID="debug-copy-all"
          accessibilityRole="button"
          accessibilityLabel="Copy All"
          onPress={() => {
            handleCopyAll().catch(() => undefined);
          }}
          style={[
            styles.action,
            { backgroundColor: colors.surfaceLight, borderColor: colors.border },
          ]}>
          <Text style={[styles.actionText, { color: colors.text }]}>
            Copy All
          </Text>
        </Pressable>
        <Pressable
          testID="debug-share"
          accessibilityRole="button"
          accessibilityLabel="Share log file"
          onPress={() => {
            handleShare().catch(() => undefined);
          }}
          style={[
            styles.action,
            { backgroundColor: colors.surfaceLight, borderColor: colors.border },
          ]}>
          <Text style={[styles.actionText, { color: colors.text }]}>Share</Text>
        </Pressable>
        <Pressable
          testID="debug-clear"
          accessibilityRole="button"
          accessibilityLabel="Clear debug logs"
          onPress={() => {
            handleClear().catch(() => undefined);
          }}
          style={[
            styles.action,
            { backgroundColor: colors.surfaceLight, borderColor: colors.error },
          ]}>
          <Text style={[styles.actionText, { color: colors.error }]}>Clear</Text>
        </Pressable>
      </View>

      {status ? (
        <Text
          testID="debug-status"
          style={[styles.caption, { color: colors.textSecondary }]}>
          {status}
        </Text>
      ) : null}

      <View
        style={[
          styles.listBox,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}>
        {filtered.length === 0 ? (
          <Text
            testID="debug-empty-state"
            style={[styles.caption, { color: colors.textMuted }]}>
            No log lines match this filter yet.
          </Text>
        ) : (
          <ScrollView
            testID="debug-log-list"
            contentContainerStyle={styles.listContent}>
            <Text
              selectable
              style={[styles.logText, { color: colors.textSecondary }]}>
              {filtered.map(formatDebugLine).join('\n')}
            </Text>
          </ScrollView>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: FLOATING_SPACING.sm,
    marginBottom: FLOATING_SPACING.sm,
  },
  headerText: {
    flex: 1,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    lineHeight: 26,
  },
  caption: {
    fontSize: 12,
    lineHeight: 17,
    marginTop: FLOATING_SPACING.xs,
  },
  closeButton: {
    borderWidth: 1,
    borderRadius: FLOATING_RADIUS.md,
    paddingHorizontal: 14,
    minHeight: 44,
    justifyContent: 'center',
  },
  chipRow: {
    flexDirection: 'row',
    gap: FLOATING_SPACING.xs,
    paddingVertical: FLOATING_SPACING.xs,
  },
  chip: {
    borderWidth: 1,
    borderRadius: FLOATING_RADIUS.full,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 36,
    justifyContent: 'center',
  },
  chipText: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 16,
  },
  search: {
    borderWidth: 1,
    borderRadius: FLOATING_RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    lineHeight: 20,
    minHeight: 44,
    marginTop: FLOATING_SPACING.sm,
  },
  counter: {
    fontSize: 12,
    lineHeight: 17,
    marginTop: FLOATING_SPACING.xs,
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: FLOATING_SPACING.sm,
    marginTop: FLOATING_SPACING.sm,
  },
  action: {
    borderWidth: 1,
    borderRadius: FLOATING_RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
    minHeight: 44,
    justifyContent: 'center',
  },
  disabledAction: {
    opacity: 0.45,
  },
  actionText: {
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 18,
  },
  listBox: {
    flex: 1,
    borderWidth: 1,
    borderRadius: FLOATING_RADIUS.md,
    marginTop: FLOATING_SPACING.sm,
    padding: FLOATING_SPACING.sm,
  },
  listContent: {
    paddingBottom: FLOATING_SPACING.md,
  },
  logText: {
    fontFamily: 'monospace',
    fontSize: 11,
    lineHeight: 16,
  },
});
