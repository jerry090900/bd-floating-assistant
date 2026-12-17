import type { FloatingThemeMode } from './types';

/**
 * Theme tokens copied from BD-ai (src/theme/palettes.ts and
 * replica/design/tokens.json). There is NO `textPrimary` token in BD-ai:
 * primary text is `text`.
 */
export interface FloatingThemeColors {
  background: string;
  surface: string;
  surfaceLight: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  border: string;
  borderLight: string;
  primary: string;
  primaryDark: string;
  onPrimary: string;
  error: string;
  success: string;
  warning: string;
  info: string;
  overlay: string;
}

export const FLOATING_COLORS_LIGHT: FloatingThemeColors = {
  background: '#FFFFFF',
  surface: '#F7F7F8',
  surfaceLight: '#EDEDF0',
  text: '#0A0A0A',
  textSecondary: '#3C3C43',
  textMuted: '#6B6B70',
  border: '#DCDCE0',
  borderLight: '#EAEAEE',
  primary: '#445FEF',
  primaryDark: '#3450CC',
  onPrimary: '#FFFFFF',
  error: '#C0271D',
  success: '#137A46',
  warning: '#9A5B00',
  info: '#0B69C7',
  overlay: 'rgba(0,0,0,0.40)',
};

export const FLOATING_COLORS_DARK: FloatingThemeColors = {
  background: '#0A0A0A',
  surface: '#17171A',
  surfaceLight: '#222226',
  text: '#F2F2F5',
  textSecondary: '#C2C2CA',
  textMuted: '#8E8E96',
  border: '#2C2C33',
  borderLight: '#38383F',
  primary: '#7D93FF',
  primaryDark: '#4F6BFF',
  onPrimary: '#0A0A0A',
  error: '#FF6B61',
  success: '#57C98A',
  warning: '#F0B95C',
  info: '#6FB3FF',
  overlay: 'rgba(0,0,0,0.60)',
};

export const FLOATING_THEME_COLORS: Record<
  FloatingThemeMode,
  FloatingThemeColors
> = {
  dark: FLOATING_COLORS_DARK,
  light: FLOATING_COLORS_LIGHT,
};

export function getFloatingColors(
  mode: FloatingThemeMode,
): FloatingThemeColors {
  return mode === 'light' ? FLOATING_COLORS_LIGHT : FLOATING_COLORS_DARK;
}

/** Spacing and radius shared with the native overlay for a matching look. */
export const FLOATING_SPACING = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
} as const;

export const FLOATING_RADIUS = {
  sm: 8,
  md: 12,
  lg: 18,
  full: 999,
} as const;

function parseHex(hex: string): [number, number, number] {
  const cleaned = hex.trim().replace('#', '');
  const full =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map(c => c + c)
          .join('')
      : cleaned;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    throw new Error(`Unsupported color: ${hex}`);
  }
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function toLinear(channel: number): number {
  const value = channel / 255;
  return value <= 0.04045
    ? value / 12.92
    : Math.pow((value + 0.055) / 1.055, 2.4);
}

/** WCAG 2.x relative luminance for an opaque hex color. */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHex(hex);
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

/** WCAG 2.x contrast ratio (1 to 21). */
export function contrastRatio(foreground: string, background: string): number {
  const a = relativeLuminance(foreground);
  const b = relativeLuminance(background);
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}
