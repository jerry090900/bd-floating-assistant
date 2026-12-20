import React from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { panelStyles } from './ProviderPanelStyles';
import type { FloatingThemeColors } from './tokens';

export function SmallButton({
  label,
  onPress,
  colors,
  variant = 'secondary',
  disabled = false,
  testID,
}: {
  label: string;
  onPress: () => void;
  colors: FloatingThemeColors;
  variant?: 'primary' | 'secondary' | 'danger';
  disabled?: boolean;
  testID?: string;
}): React.JSX.Element {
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
        panelStyles.smallButton,
        {
          backgroundColor,
          borderColor: variant === 'secondary' ? colors.border : backgroundColor,
          opacity: disabled ? 0.45 : pressed ? 0.78 : 1,
        },
      ]}>
      <Text style={[panelStyles.smallButtonText, { color: textColor }]}>
        {label}
      </Text>
    </Pressable>
  );
}

export function Chip({
  label,
  selected,
  onPress,
  colors,
  testID,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  colors: FloatingThemeColors;
  testID?: string;
}): React.JSX.Element {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={label}
      onPress={onPress}
      style={[
        panelStyles.chip,
        {
          backgroundColor: selected ? colors.primary : colors.surfaceLight,
          borderColor: selected ? colors.primary : colors.border,
        },
      ]}>
      <Text
        style={[
          panelStyles.chipText,
          { color: selected ? colors.onPrimary : colors.text },
        ]}>
        {label}
      </Text>
    </Pressable>
  );
}

export function Badge({
  label,
  colors,
}: {
  label: string;
  colors: FloatingThemeColors;
}): React.JSX.Element {
  return (
    <View
      style={[
        panelStyles.badge,
        { backgroundColor: colors.surfaceLight, borderColor: colors.border },
      ]}>
      <Text style={[panelStyles.badgeText, { color: colors.textSecondary }]}>
        {label}
      </Text>
    </View>
  );
}

export function InputField({
  label,
  value,
  onChangeText,
  colors,
  placeholder,
  secureTextEntry,
  multiline,
  keyboardType,
  testID,
  onFocus,
  onBlur,
}: {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  colors: FloatingThemeColors;
  placeholder?: string;
  secureTextEntry?: boolean;
  multiline?: boolean;
  keyboardType?: 'default' | 'url' | 'numeric';
  testID?: string;
  onFocus?: () => void;
  onBlur?: () => void;
}): React.JSX.Element {
  return (
    <View style={panelStyles.field}>
      <Text style={[panelStyles.fieldLabel, { color: colors.textSecondary }]}>
        {label}
      </Text>
      <TextInput
        testID={testID}
        value={value}
        onChangeText={onChangeText}
        onFocus={onFocus}
        onBlur={onBlur}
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
          panelStyles.input,
          multiline ? panelStyles.inputMultiline : null,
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

