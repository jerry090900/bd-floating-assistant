import React, { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import {
  formatContextLength,
  type DiscoveredModelInfo,
} from './providerEndpoint';
import { filterModels, isFreeModel, type ModelFilter } from './modelFilter';
import {
  capabilityChips,
  type CapabilityOverrides,
  type ModelCapabilityId,
} from './modelCapabilities';
import { Chip } from './ProviderUi';
import { panelStyles as styles } from './ProviderPanelStyles';
import type { FloatingThemeColors } from './tokens';

export interface ModelPickerModalProps {
  visible: boolean;
  models: DiscoveredModelInfo[];
  favorites: string[];
  recent: string[];
  selectedModel: string;
  usingFallbackHints: boolean;
  onSelect: (modelId: string) => void;
  /** Save or remove a favorite. Persisted by the caller. */
  onToggleFavorite?: (modelId: string) => void;
  onClose: () => void;
  colors: FloatingThemeColors;
  /** Saved manual capability overrides, per model id. */
  capabilities?: CapabilityOverrides;
  /** Tap a capability badge to flip and save it for this model. */
  onToggleCapability?: (modelId: string, capability: ModelCapabilityId) => void;
}

const FILTERS: Array<[ModelFilter, string]> = [
  ['all', 'All'],
  ['free', 'Free'],
  ['favorites', 'Favorites'],
  ['recent', 'Recent'],
];

export function ModelPickerModal({
  visible,
  models,
  favorites,
  recent,
  selectedModel,
  usingFallbackHints,
  onSelect,
  onToggleFavorite,
  onClose,
  colors,
  capabilities,
  onToggleCapability,
}: ModelPickerModalProps): React.JSX.Element {
  const [search, setSearch] = useState('');
  const [modelFilter, setModelFilter] = useState<ModelFilter>('all');

  const filteredModels = useMemo(
    () => filterModels(models, { filter: modelFilter, query: search, favorites, recent }),
    [favorites, modelFilter, models, recent, search],
  );
  const freeCount = useMemo(
    () => models.filter(model => isFreeModel(model)).length,
    [models],
  );

  const emptyMessage =
    modelFilter === 'favorites'
      ? 'No favorites yet. Tap "Favorite" on a model row to save it.'
      : modelFilter === 'free'
        ? 'No free models in this list. Some providers do not mark free models.'
        : modelFilter === 'recent'
          ? 'No recent models yet. Pick a model to add it here.'
          : 'No models match. Close this list and type the Model ID by hand.';

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}>
      <View style={[styles.modalBackdrop, { backgroundColor: colors.overlay }]}>
        <View
          style={[
            styles.modalSheet,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}>
          <Text style={[styles.modalTitle, { color: colors.text }]}>
            Choose a model ({models.length})
          </Text>
          <TextInput
            testID="model-search-input"
            value={search}
            onChangeText={setSearch}
            placeholder="Search: free, flash, claude, llama, gpt, gemini…"
            placeholderTextColor={colors.textMuted}
            selectionColor={colors.primary}
            autoCapitalize="none"
            autoCorrect={false}
            style={[
              styles.input,
              {
                color: colors.text,
                backgroundColor: colors.surfaceLight,
                borderColor: colors.border,
              },
            ]}
          />
          <View style={styles.chipWrap}>
            {FILTERS.map(([filter, label]) => (
              <Chip
                key={filter}
                testID={`model-filter-${filter}`}
                label={
                  filter === 'free'
                    ? `Free (${freeCount})`
                    : filter === 'favorites'
                      ? `Favorites (${favorites.length})`
                      : label
                }
                selected={modelFilter === filter}
                onPress={() => setModelFilter(filter)}
                colors={colors}
              />
            ))}
          </View>
          <Text style={[styles.caption, { color: colors.textMuted }]}>
            Tap Images, Reasoning or Tools to set a capability by hand. The
            choice is saved on this phone.
          </Text>
          <Text style={[styles.caption, { color: colors.textMuted }]}>
            Showing {Math.min(filteredModels.length, 400)} of{' '}
            {filteredModels.length} models
            {models.length > 0 && usingFallbackHints
              ? ' (fallback hints until models load)'
              : ''}
          </Text>
          <ScrollView
            style={styles.modalList}
            keyboardShouldPersistTaps="handled">
            {filteredModels.length === 0 ? (
              <Text style={[styles.caption, { color: colors.textMuted }]}>
                {emptyMessage}
              </Text>
            ) : (
              filteredModels.slice(0, 400).map(model => {
                const selected = selectedModel === model.id;
                const favorite = favorites.includes(model.id);
                return (
                  <Pressable
                    key={model.id}
                    testID={`model-row-${model.id}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`Use model ${model.id}`}
                    onPress={() => onSelect(model.id)}
                    style={[
                      styles.modelRow,
                      {
                        backgroundColor: selected
                          ? colors.surfaceLight
                          : colors.surface,
                        borderColor: colors.borderLight,
                      },
                    ]}>
                    <Text style={[styles.modelRowId, { color: colors.text }]}>
                      {model.id}
                    </Text>
                    {model.label ? (
                      <Text
                        style={[
                          styles.modelRowLabel,
                          { color: colors.textSecondary },
                        ]}>
                        {model.label}
                      </Text>
                    ) : null}
                    <View style={styles.modelRowBadges}>
                      {selected ? (
                        <BadgeInline label="SELECTED" colors={colors} />
                      ) : null}
                      {isFreeModel(model) ? (
                        <BadgeInline label="FREE" colors={colors} />
                      ) : null}
                      {capabilityChips(model, capabilities).map(chip => (
                        <Pressable
                          key={chip.id}
                          testID={`capability-${chip.id}-${model.id}`}
                          accessibilityRole="button"
                          accessibilityState={{ selected: chip.active }}
                          accessibilityLabel={
                            chip.active
                              ? `${chip.label} is on for ${model.id}. Tap to turn it off.`
                              : `${chip.label} is off for ${model.id}. Tap to turn it on.`
                          }
                          hitSlop={6}
                          onPress={() =>
                            onToggleCapability?.(model.id, chip.id)
                          }
                          style={[
                            styles.badge,
                            {
                              backgroundColor: chip.active
                                ? colors.primary
                                : colors.surfaceLight,
                              borderColor: chip.active
                                ? colors.primary
                                : colors.border,
                            },
                          ]}>
                          <Text
                            style={[
                              styles.badgeText,
                              {
                                color: chip.active
                                  ? colors.onPrimary
                                  : colors.textMuted,
                              },
                            ]}>
                            {chip.label}
                          </Text>
                        </Pressable>
                      ))}
                      {typeof model.contextLength === 'number' ? (
                        <BadgeInline
                          label={`${formatContextLength(model.contextLength)} ctx`}
                          colors={colors}
                        />
                      ) : null}
                      {onToggleFavorite ? (
                        <Pressable
                          testID={`favorite-model-${model.id}`}
                          accessibilityRole="button"
                          accessibilityState={{ selected: favorite }}
                          accessibilityLabel={
                            favorite
                              ? `Remove ${model.id} from favorites`
                              : `Save ${model.id} to favorites`
                          }
                          hitSlop={8}
                          onPress={() => onToggleFavorite(model.id)}
                          style={[
                            styles.badge,
                            {
                              backgroundColor: favorite
                                ? colors.primary
                                : colors.surfaceLight,
                              borderColor: colors.border,
                            },
                          ]}>
                          <Text
                            style={[
                              styles.badgeText,
                              {
                                color: favorite
                                  ? colors.onPrimary
                                  : colors.textSecondary,
                              },
                            ]}>
                            {favorite ? '★ Saved' : '☆ Favorite'}
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                  </Pressable>
                );
              })
            )}
          </ScrollView>
          <Pressable
            testID="close-model-picker"
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={onClose}
            style={[
              styles.smallButton,
              {
                backgroundColor: colors.surfaceLight,
                borderColor: colors.border,
              },
            ]}>
            <Text style={[styles.smallButtonText, { color: colors.text }]}>
              Close
            </Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

function BadgeInline({
  label,
  colors,
}: {
  label: string;
  colors: FloatingThemeColors;
}): React.JSX.Element {
  return (
    <View
      style={[
        styles.badge,
        { backgroundColor: colors.surfaceLight, borderColor: colors.border },
      ]}>
      <Text style={[styles.badgeText, { color: colors.textSecondary }]}>
        {label}
      </Text>
    </View>
  );
}
