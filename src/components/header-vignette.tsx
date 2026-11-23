// a box providing fading to alpha gradient vignette below the header section where
// I want scrollable content to transition away nicely
import { StyleSheet, View } from "react-native";

import { LAYER_HEADER_VIGNETTE_ZINDEX } from "@/constants/layers";
import { HEADER_VIGNETTE_HEIGHT } from "@/constants/layout";
import { useTheme } from "@/hooks/use-theme";

// helper to convert colors as they come from the api to a simple hex string format
function hexToRgba(hex: string, alpha: number): string {
  const h = hex.replace("#", "");
  const full =
    h.length === 3
      ? h
          .split("")
          .map((c) => c + c)
          .join("")
      : h;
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
  // offset this much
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
    zIndex: LAYER_HEADER_VIGNETTE_ZINDEX,
  },
});
