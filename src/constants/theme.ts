// material you palette for modern android types defs and default fallback in case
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

export const FallbackColors: Record<"light" | "dark", ThemeColors> = {
  light: {
    text: "#1C1B1F",
    background: "#FFFBFE",
    backgroundElement: "#E7E0EC",
    backgroundSelected: "#ECE6F0",
    textSecondary: "#49454F",
    primary: "#6750A4",
    primaryContainer: "#EADDFF",
    onPrimaryContainer: "#21005D",
    onPrimary: "#FFFFFF",
    surfaceContainer: "#F3EDF7",
    outlineVariant: "#CAC4D0",
    error: "#B3261E",
  },
  dark: {
    text: "#E6E1E5",
    background: "#141218",
    backgroundElement: "#49454F",
    backgroundSelected: "#4F378B",
    textSecondary: "#CAC4D0",
    primary: "#D0BCFF",
    primaryContainer: "#4F378B",
    onPrimaryContainer: "#EADDFF",
    onPrimary: "#381E72",
    surfaceContainer: "#211F26",
    outlineVariant: "#49454F",
    error: "#F2B8B5",
  },
};

//  map and return typed object with colors grabbed from device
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

// material design disabled opacity values
// ciurrent material docs declare a ton of values depending on state but for my simple
// implementation just used 2 as grabbed from what angular implementation and docs uses:
// https://material.angular.dev/components/button/styling
export const DisabledOpacity = {
  strong: 0.38,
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

// helper to normalize and validate hex color values and strip hash
function parseHex(
  color: string,
): { rgb: [number, number, number]; alpha: number } | null {
  const hex = color.trim().replace("#", "");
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

// helper for converting rgb values to hex value
function toHex(channel: number): string {
  return channel.toString(16).padStart(2, "0");
}

// logo is absolutely floating and fixed with constants
export const BrandSpace = {
  width: 72,
  top: 8,
  bottom: 8,
  left: 24,
} as const;

export const Fonts = {
  sans: "normal",
  serif: "serif",
  rounded: "normal",
  mono: "monospace",
} as const;

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

export const BottomTabInset = 80;
export const MaxContentWidth = 800;
