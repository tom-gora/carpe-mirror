/**
 * A vignette that fades a scrolling list into the page background.
 *
 * Sits at the seam between a header and the content that scrolls under it:
 * the top of the note list on the Write screen, the bottom of the fixed bar
 * on the Settings screen. The content dissolves into the page instead of
 * being cut off.
 *
 * Uses RN's built-in `backgroundImage` rather than `expo-linear-gradient`,
 * which renders a plain solid rectangle in Expo Go.
 *
 * The stops keep the top 60% opaque and put the fade in the bottom 40% —
 * a two-stop linear reads as too gentle on dark backgrounds.
 */

import { StyleSheet, View } from "react-native";

import { LAYER_HEADER_VIGNETTE } from "@/constants/layers";
import { HEADER_VIGNETTE_HEIGHT } from "@/constants/layout";
import { useTheme } from "@/hooks/use-theme";

function hexToRgba(hex: string, alpha: number): string {
  const h = hex.replace("#", "");
  // 3-digit shorthand (#abc) expands to #aabbcc.
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return hex;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function HeaderVignette({
  top = 0,
  height = HEADER_VIGNETTE_HEIGHT,
}: {
  /** Distance from the top of the parent's stacking context. */
  top?: number;
  height?: number;
}) {
  const { background } = useTheme();
  const gradient = `linear-gradient(to bottom, ${background} 0%, ${background} 60%, ${hexToRgba(background, 0)} 100%)`;

  return (
    <View
      pointerEvents="none"
      style={[styles.wrap, { top, height, backgroundImage: gradient }]}
    />
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    left: 0,
    right: 0,
    zIndex: LAYER_HEADER_VIGNETTE,
  },
});
