// pull modern android material-you colors from the system theme via
// jetpack compose. falls back to static palette when the helper doesn't
// return a usable palette (older devices)
import { useMemo } from "react";
import { useColorScheme } from "react-native";
import { getMaterialColors } from "@expo/ui/jetpack-compose";

import {
  FallbackColors,
  fromMaterialColors,
  type ThemeColors,
} from "@/constants/theme";

export function useTheme(): ThemeColors {
  const scheme = useColorScheme();
  const actual_variant = scheme === "dark" ? "dark" : "light";

  return useMemo(() => {
    const material = getMaterialColors({ scheme: actual_variant });
    // onSurface presence means we got the full palette back
    if (material?.onSurface) {
      return fromMaterialColors(material);
    }
    return FallbackColors[actual_variant];
  }, [actual_variant]);
}
