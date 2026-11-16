/**
 * The colours the app uses.
 *
 * The palette is Material 3's, taken from the device on Android 12+ — so the
 * app picks up the user's wallpaper colours the way native apps do. On older
 * Android versions and on web there is no such palette, and the static
 * fallback below is used instead.
 *
 * The shape is deliberately small: the keys the app actually uses. The first
 * five are the everyday surface and text roles; the rest are the accent
 * roles the Material-styled settings screen needs.
 */

import { Platform } from 'react-native';

/** The colours the app draws with. */
export type ThemeColors = {
  /** Body text. */
  text: string;
  /** The page behind everything. */
  background: string;
  /** Raised surfaces — the input box, cards. */
  backgroundElement: string;
  /** A surface under selection or emphasis. */
  backgroundSelected: string;
  /** Secondary text — timestamps, hints. */
  textSecondary: string;
  /** The accent colour — links, active icons, section headers. */
  primary: string;
  /** The fill behind an accent — the selected segment of a control. */
  primaryContainer: string;
  /** Text and icons drawn on top of `primaryContainer`. */
  onPrimaryContainer: string;
  /** Text and icons drawn on top of `primary`. */
  onPrimary: string;
  /** A low-emphasis container — setting cards, list rows. */
  surfaceContainer: string;
  /** Hairline dividers. */
  outlineVariant: string;
};

/**
 * The fallback palette.
 *
 * Used when the device cannot produce a Material palette (Android below 12,
 * or web). Near-black and near-white, which suits an interstitial journal.
 * The accent colours are the Material 3 baseline, so the fallback still looks
 * like a Material app rather than a grey one.
 */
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
  },
};

/**
 * Maps a Material 3 palette onto the colours the app uses.
 *
 * Material 3 has a much larger role set; these are the closest matches.
 */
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
  };
}

export type ThemeColor = keyof ThemeColors;

/**
 * How much room the brand logo takes at the top of a screen.
 *
 * The logo is drawn once, over the whole tab navigator, so it never moves
 * between tabs. The screens below just reserve this much space for it.
 */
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
    /** iOS `UIFontDescriptorSystemDesignDefault` */
    sans: 'system-ui',
    /** iOS `UIFontDescriptorSystemDesignSerif` */
    serif: 'ui-serif',
    /** iOS `UIFontDescriptorSystemDesignRounded` */
    rounded: 'ui-rounded',
    /** iOS `UIFontDescriptorSystemDesignMonospaced` */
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
