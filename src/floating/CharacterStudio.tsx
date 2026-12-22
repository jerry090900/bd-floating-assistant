import React, { useEffect, useMemo, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import {
  BUILT_IN_MANIFESTS,
  CHARACTER_MODE_OPTIONS,
  CHARACTER_STATE_LABELS,
  MAX_PROMPT_CHARS,
  MOOD_TAGS,
  builtInManifest,
  type CharacterMode,
} from '../characters';
import {
  activeMode,
  activeVariants,
  applyCharacterPrompt,
  builtInModePrompt,
  composedCharacterPrompt,
  loadCharacterPreferences,
  modePromptOverride,
  removeVariant,
  resetModePrompt,
  saveModePrompt,
  saveVariant,
  selectCharacter,
  selectMode,
} from './characterSettings';
import { useFloatingStore } from './floatingStore';
import { panelStyles as styles } from './ProviderPanelStyles';
import { Chip, SmallButton } from './ProviderUi';
import type { FloatingThemeColors } from './tokens';

const CHARACTERS = ['rem', 'riya'] as const;

/**
 * Character studio: pick Rem or Riya, switch Safe / Adult mode, edit the
 * system prompt of each mode and save a private custom variant.
 *
 * The prompt of the active mode is copied into the local persona that the
 * request uses, so a switch needs no app rebuild. Nothing here leaves the
 * phone in a provider export.
 */
export function CharacterStudio({
  colors,
}: {
  colors: FloatingThemeColors;
}): React.JSX.Element {
  const character = useFloatingStore(state => state.character);
  const mode = activeMode(character);
  const characterName = builtInManifest(character.characterId)?.name ?? 'Riya';
  const builtInPrompt = builtInModePrompt(character, mode);
  const savedOverride = modePromptOverride(character);
  const variants = activeVariants(character);

  const [draft, setDraft] = useState(savedOverride || builtInPrompt);
  const [variantName, setVariantName] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    loadCharacterPreferences().catch(() => undefined);
  }, []);

  useEffect(() => {
    setDraft(savedOverride || builtInPrompt);
  }, [savedOverride, builtInPrompt, character.characterId, mode]);

  const promptPreview = useMemo(
    () =>
      composedCharacterPrompt(character)
        .replace(/\s+/g, ' ')
        .slice(0, 150),
    [character],
  );

  const run = (task: () => Promise<void>, ok: string): void => {
    setBusy(true);
    task()
      .then(() => setMessage(ok))
      .catch(() => setMessage('Could not save that. Try again.'))
      .finally(() => setBusy(false));
  };

  return (
    <View>
      <View style={styles.inlineRow}>
        <View style={styles.permissionText}>
          <Text style={[styles.rowTitle, { color: colors.text }]}>
            Character · {characterName}
          </Text>
          <Text style={[styles.caption, { color: colors.textSecondary }]}>
            Pick Rem or Riya. Each one keeps a Safe and an Adult prompt, saved
            on this phone only.
          </Text>
        </View>
      </View>
      <View style={styles.chipWrap}>
        {CHARACTERS.map(id => (
          <Chip
            key={id}
            testID={`character-${id}-chip`}
            label={BUILT_IN_MANIFESTS[id].name}
            selected={character.characterId === id}
            colors={colors}
            onPress={() => {
              run(() => selectCharacter(id), `${BUILT_IN_MANIFESTS[id].name} is active.`);
            }}
          />
        ))}
      </View>

      <View style={styles.inlineRow}>
        <View style={styles.permissionText}>
          <Text style={[styles.rowTitle, { color: colors.text }]}>
            {mode === 'adult' ? 'Adult Mode' : 'Safe Mode'}
          </Text>
          <Text style={[styles.caption, { color: colors.textMuted }]}>
            {mode === 'adult'
              ? 'Warm and flirty talk, still tasteful. No explicit content.'
              : 'Clean and friendly. This is the default.'}
          </Text>
        </View>
      </View>
      <View style={styles.chipWrap}>
        {CHARACTER_MODE_OPTIONS.map(option => (
          <Chip
            key={option}
            testID={`character-mode-${option}-chip`}
            label={option === 'safe' ? 'Safe Mode' : 'Adult Mode'}
            selected={mode === option}
            colors={colors}
            onPress={() => {
              run(
                () => selectMode(option as CharacterMode),
                `Mode saved: ${option === 'safe' ? 'Safe' : 'Adult'}.`,
              );
            }}
          />
        ))}
      </View>

      <Text style={[styles.caption, { color: colors.textMuted }]}>
        Mood tags the reply may use: {MOOD_TAGS.map(tag => `[${tag}]`).join(' ')}.
        States: {Object.values(CHARACTER_STATE_LABELS).join(', ')}.
      </Text>

      <Text style={[styles.fieldLabel, { color: colors.text }]}>
        System prompt · {mode === 'safe' ? 'Safe Mode' : 'Adult Mode'}
      </Text>
      <TextInput
        testID="character-prompt-input"
        accessibilityLabel="System prompt for this mode"
        style={[
          styles.input,
          styles.inputMultiline,
          {
            color: colors.text,
            backgroundColor: colors.surface,
            borderColor: colors.border,
          },
        ]}
        value={draft}
        onChangeText={setDraft}
        placeholder="Write the system prompt for this mode."
        placeholderTextColor={colors.textMuted}
        maxLength={MAX_PROMPT_CHARS}
        multiline
        autoCorrect={false}
      />
      <View style={styles.modelActionRow}>
        <SmallButton
          testID="save-character-prompt-button"
          label="Save prompt"
          onPress={() => {
            run(() => saveModePrompt(draft), 'Prompt saved for this mode.');
          }}
          colors={colors}
          disabled={busy}
        />
        <SmallButton
          testID="reset-character-prompt-button"
          label="Reset to built-in"
          onPress={() => {
            run(() => resetModePrompt(), 'Built-in prompt restored.');
          }}
          colors={colors}
          disabled={busy}
        />
      </View>

      <Text style={[styles.caption, { color: colors.textMuted }]}>
        Prompt sent now: {promptPreview}…
      </Text>

      <Text style={[styles.fieldLabel, { color: colors.text }]}>
        Save a custom variant
      </Text>
      <TextInput
        testID="variant-name-input"
        accessibilityLabel="Custom variant name"
        style={[
          styles.input,
          {
            color: colors.text,
            backgroundColor: colors.surface,
            borderColor: colors.border,
          },
        ]}
        value={variantName}
        onChangeText={setVariantName}
        placeholder="For example: K drama fan"
        placeholderTextColor={colors.textMuted}
        maxLength={48}
        autoCorrect={false}
      />
      <View style={styles.modelActionRow}>
        <SmallButton
          testID="save-variant-button"
          label="Save variant"
          onPress={() => {
            const name = variantName.trim();
            if (!name) {
              setMessage('Give the variant a name first.');
              return;
            }
            setBusy(true);
            saveVariant(name, draft)
              .then(saved => {
                setMessage(
                  saved ? `Saved "${name}" on this phone.` : 'Nothing to save.',
                );
                if (saved) {
                  setVariantName('');
                }
              })
              .catch(() => setMessage('Could not save the variant.'))
              .finally(() => setBusy(false));
          }}
          colors={colors}
          disabled={busy}
        />
      </View>
      {variants.length === 0 ? (
        <Text style={[styles.caption, { color: colors.textMuted }]}>
          No custom variants yet for this mode.
        </Text>
      ) : (
        variants.map(variant => (
          <View key={variant.id} style={styles.inlineRow}>
            <View style={styles.permissionText}>
              <Text style={[styles.caption, { color: colors.text }]}>
                {variant.name}
              </Text>
            </View>
            <SmallButton
              testID={`remove-variant-${variant.id}`}
              label="Remove"
              variant="danger"
              onPress={() => {
                run(() => removeVariant(variant.id), 'Variant removed.');
              }}
              colors={colors}
              disabled={busy}
            />
          </View>
        ))
      )}
      <View style={styles.modelActionRow}>
        <SmallButton
          testID="apply-character-prompt-button"
          label="Apply prompt to chat"
          onPress={() => {
            applyCharacterPrompt();
            setMessage('The chat uses this prompt now.');
          }}
          colors={colors}
        />
      </View>
      {message ? (
        <Text
          testID="character-message"
          style={[styles.caption, { color: colors.success }]}>
          {message}
        </Text>
      ) : null}
    </View>
  );
}
