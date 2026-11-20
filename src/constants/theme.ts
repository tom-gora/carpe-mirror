// Material 3 palette on Android 12+ (so the app picks up the wallpaper
// colours); static fallback on older Android / web.

import { Platform } from 'react-native';

export type ThemeColors = {
  text: string;
  background: string;
  backgroundElement: string;
  backgroundSelected: string;
  textSecondary: string;
  primary: string;
  primaryContainer: string;
  onPrimaryContainer: string;
  onPrimary: string;
  surfaceContainer: string;
  outlineVariant: string;
  error: string;
};

export const FallbackColors: Record<'light' | 'dark', ThemeColors> = {
  light: {
    text: '#1C1B1F',
    background: '#FFFBFE',
    backgroundElement: '#E7E0EC',
    backgroundSelected: '#ECE6F0',
    textSecondary: '#49454F',
    primary: '#6750A4',
    primaryContainer: '#EADDFF',
    onPrimaryContainer: '#21005D',
    onPrimary: '#FFFFFF',
    surfaceContainer: '#F3EDF7',
    outlineVariant: '#CAC4D0',
    error: '#B3261E',
  },
  dark: {
    text: '#E6E1E5',
    background: '#141218',
    backgroundElement: '#49454F',
    backgroundSelected: '#4F378B',
    textSecondary: '#CAC4D0',
    primary: '#D0BCFF',
    primaryContainer: '#4F378B',
    onPrimaryContainer: '#EADDFF',
    onPrimary: '#381E72',
    surfaceContainer: '#211F26',
    outlineVariant: '#49454F',
    error: '#F2B8B5',
  },
};

export function fromMaterialColors(material: {
  onSurface: string;
  background: string;
  surfaceVariant: string;
  surfaceContainerHigh: string;
  onSurfaceVariant: string;
  primary: string;
  primaryContainer: string;
  onPrimaryContainer: string;
  onPrimary: string;
  surfaceContainer: string;
  outlineVariant: string;
  error: string;
}): ThemeColors {
  return {
    text: material.onSurface,
    background: material.background,
    backgroundElement: material.surfaceVariant,
    backgroundSelected: material.surfaceContainerHigh,
    textSecondary: material.onSurfaceVariant,
    primary: material.primary,
    primaryContainer: material.primaryContainer,
    onPrimaryContainer: material.onPrimaryContainer,
    onPrimary: material.onPrimary,
    surfaceContainer: material.surfaceContainer,
    outlineVariant: material.outlineVariant,
    error: material.error,
  };
}

export type ThemeColor = keyof ThemeColors;

// Material 3 draws a disabled control in `onSurface` at one of these alphas.
export const DisabledOpacity = {
  /** The thumb, and the filled part of the track. */
  strong: 0.38,
  /** The unfilled part of the track. */
  weak: 0.12,
} as const;
export function withOpacity(
  color: string,
  opacity: number,
  background: string,
): string {
  const foreground = parseHex(color);
  const behind = parseHex(background);
  if (!foreground || !behind) return color;

  const alpha = foreground.alpha * opacity;

  const mix = (channel: number, other: number) =>
    Math.round(channel * alpha + other * (1 - alpha));

  const r = mix(foreground.rgb[0], behind.rgb[0]);
  const g = mix(foreground.rgb[1], behind.rgb[1]);
  const b = mix(foreground.rgb[2], behind.rgb[2]);

  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function parseHex(
  color: string,
): { rgb: [number, number, number]; alpha: number } | null {
  const hex = color.trim().replace('#', '');
  if (!/^[0-9a-fA-F]+$/.test(hex)) return null;

  if (hex.length === 3) {
    return {
      rgb: [
        parseInt(hex[0] + hex[0], 16),
        parseInt(hex[1] + hex[1], 16),
        parseInt(hex[2] + hex[2], 16),
      ],
      alpha: 1,
    };
  }
  if (hex.length === 6 || hex.length === 8) {
    return {
      rgb: [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16),
      ],
      alpha: hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1,
    };
  }
  return null;
}

/** Formats a channel as two hex digits. */
function toHex(channel: number): string {
  return channel.toString(16).padStart(2, '0');
}

export const BrandSpace = {
  /** The logo's width in points. */
  width: 72,
  /** The gap between the status bar and the top of the logo. */
  top: 8,
  /** The gap between the bottom of the logo and the content below it. */
  bottom: 8,
} as const;

export const Fonts = Platform.select({
  ios: {
    sans: 'system-ui',
    serif: 'ui-serif',
    rounded: 'ui-rounded',
    mono: 'ui-monospace',
  },
  default: {
    sans: 'normal',
    serif: 'serif',
    rounded: 'normal',
    mono: 'monospace',
  },
  web: {
    sans: 'var(--font-display)',
    serif: 'var(--font-serif)',
    rounded: 'var(--font-rounded)',
    mono: 'var(--font-mono)',
  },
});

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

export const BottomTabInset = Platform.select({ ios: 50, android: 80 }) ?? 0;
export const MaxContentWidth = 800;
