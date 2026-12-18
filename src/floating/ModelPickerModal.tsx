import React, { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import {
  formatContextLength,
  type DiscoveredModelInfo,
} from './providerEndpoint';
import { Chip } from './ProviderUi';
import { panelStyles as styles } from './ProviderPanelStyles';
import type { FloatingThemeColors } from './tokens';

type ModelFilter = 'all' | 'free' | 'favorites' | 'recent';

export interface ModelPickerModalProps {
  visible: boolean;
  models: DiscoveredModelInfo[];
  favorites: string[];
  recent: string[];
  selectedModel: string;
  usingFallbackHints: boolean;
  onSelect: (modelId: string) => void;
  onClose: () => void;
  colors: FloatingThemeColors;
}

export function ModelPickerModal({
  visible,
  models,
  favorites,
  recent,
  selectedModel,
  usingFallbackHints,
  onSelect,
  onClose,
  colors,
}: ModelPickerModalProps): React.JSX.Element {
  const [search, setSearch] = useState('');
  const [modelFilter, setModelFilter] = useState<ModelFilter>('all');

  const filteredModels = useMemo(() => {
    const query = search.trim().toLowerCase();
    return models.filter(model => {
      if (modelFilter === 'free' && model.free !== true) {
        return false;
      }
      if (modelFilter === 'favorites' && !favorites.includes(model.id)) {
        return false;
      }
      if (modelFilter === 'recent' && !recent.includes(model.id)) {
        return false;
      }
      if (!query) {
        return true;
      }
      return (
        model.id.toLowerCase().includes(query) ||
        (model.label ?? '').toLowerCase().includes(query)
      );
    });
  }, [favorites, modelFilter, models, recent, search]);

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
            {(
              [
                ['all', 'All'],
                ['free', 'Free'],
                ['favorites', 'Favorites'],
                ['recent', 'Recent'],
              ] as Array<[ModelFilter, string]>
            ).map(([filter, label]) => (
              <Chip
                key={filter}
                testID={`model-filter-${filter}`}
                label={label}
                selected={modelFilter === filter}
                onPress={() => setModelFilter(filter)}
                colors={colors}
              />
            ))}
          </View>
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
                No models match. Close this list and type the Model ID by hand.
              </Text>
            ) : (
              filteredModels.slice(0, 400).map(model => {
                const selected = selectedModel === model.id;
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
                      {model.free === true ? (
                        <BadgeInline label="FREE" colors={colors} />
                      ) : null}
                      {model.vision === true ? (
                        <BadgeInline label="VISION" colors={colors} />
                      ) : null}
                      {typeof model.contextLength === 'number' ? (
                        <BadgeInline
                          label={`${formatContextLength(model.contextLength)} ctx`}
                          colors={colors}
                        />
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
