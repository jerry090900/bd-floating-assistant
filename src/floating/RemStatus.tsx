import React, { useEffect, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { CHARACTER_STATE_LABELS, type CharacterState } from '../characters';
import {
  createRemRuntime,
  watchAssistantActivity,
  type RemRuntime,
} from './characterRuntime';
import { panelStyles as styles } from './ProviderPanelStyles';
import { SmallButton } from './ProviderUi';
import type { FloatingThemeColors } from './tokens';

/**
 * Rem lives in the phone: this card shows her state, a short line and the
 * local name memory. Her memory never leaves the phone.
 */
export function RemStatusCard({
  colors,
}: {
  colors: FloatingThemeColors;
}): React.JSX.Element {
  const runtimeRef = useRef<RemRuntime | null>(null);
  const [state, setState] = useState<CharacterState>('idle');
  const [nameDraft, setNameDraft] = useState('');
  const [line, setLine] = useState('');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    const runtime = createRemRuntime();
    runtimeRef.current = runtime;
    const unsubscribe = runtime.machine.subscribe((next, previous) => {
      if (alive) {
        setState(next);
        setLine(runtime.line());
        // A tap is playful; wake up quietly otherwise.
        if (previous === 'thinking' && next === 'idle') {
          setLine('Stopped. I am still here.');
        }
      }
    });
    runtime
      .whenReady()
      .then(memory => {
        if (alive) {
          setNameDraft(memory.name);
        }
      })
      .catch(() => undefined);
    const watch = watchAssistantActivity(runtime);
    return () => {
      alive = false;
      unsubscribe();
      watch.remove();
      runtime.dispose();
      runtimeRef.current = null;
    };
  }, []);

  const saveName = (): void => {
    const runtime = runtimeRef.current;
    if (!runtime) {
      setMessage('Rem is not ready yet. Try again.');
      return;
    }
    setSaving(true);
    runtime
      .rememberName(nameDraft)
      .then(memory => {
        setNameDraft(memory.name);
        setMessage(
          memory.name
            ? `Saved. Rem will call you ${memory.name}.`
            : 'Name removed.',
        );
      })
      .catch(() => setMessage('Could not save the name.'))
      .finally(() => setSaving(false));
  };

  return (
    <View>
      <View style={styles.inlineRow}>
        <View style={styles.permissionText}>
          <Text style={[styles.rowTitle, { color: colors.text }]}>
            Rem · {CHARACTER_STATE_LABELS[state]}
          </Text>
          <Text style={[styles.caption, { color: colors.textSecondary }]}>
            {line || 'Your polite phone assistant in a maid outfit.'}
          </Text>
        </View>
      </View>
      <View style={styles.inlineRow}>
        <View style={styles.permissionText}>
          <Text style={[styles.rowTitle, { color: colors.text }]}>
            Your name
          </Text>
          <Text style={[styles.caption, { color: colors.textMuted }]}>
            Stays on this phone only. It is never added to a provider export.
          </Text>
        </View>
      </View>
      <TextInput
        testID="rem-name-input"
        style={[
          styles.input,
          {
            color: colors.text,
            backgroundColor: colors.surface,
            borderColor: colors.border,
          },
        ]}
        value={nameDraft}
        onChangeText={setNameDraft}
        placeholder="For example: Alex"
        placeholderTextColor={colors.textMuted}
        maxLength={40}
        autoCorrect={false}
      />
      <View style={styles.modelActionRow}>
        <SmallButton
          testID="rem-tap-button"
          label="Say hi to Rem"
          onPress={() => {
            const runtime = runtimeRef.current;
            if (runtime) {
              runtime.tap();
              setLine(runtime.line());
            }
          }}
          colors={colors}
        />
        <SmallButton
          testID="rem-save-name-button"
          label="Save name"
          onPress={saveName}
          colors={colors}
          disabled={saving}
        />
      </View>
      {message ? (
        <Text
          testID="rem-memory-message"
          style={[styles.caption, { color: colors.success }]}
        >
          {message}
        </Text>
      ) : null}
    </View>
  );
}
