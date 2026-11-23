// use modern android material you colors from system's theme
import { useMemo } from "react";
import { useColorScheme } from "react-native";

import {
  FallbackColors,
  fromMaterialColors,
  type ThemeColors,
} from "@/constants/theme";
import { useColorScheme as useStoredColorScheme } from "@/hooks/use-color-scheme";

export function useTheme(): ThemeColors {
  const scheme = useColorScheme();
  const actual_variant = scheme === "dark" ? "dark" : "light";

  // cause re-render on change
  useStoredColorScheme();

  return useMemo(() => {
    // scope is strictly android so handling android
    if (process.env.EXPO_OS === "android") {
      try {
        // use helper shipped in jetpack compose
        const { getMaterialColors } = require("@expo/ui/jetpack-compose");
        const material = getMaterialColors({ scheme: actual_variant });
        // if surface grabbed correctly assume whole standard theme grabbed correctly
        if (material?.onSurface) {
          return fromMaterialColors(material);
        }
      } catch {
        // TODO: Handle if fail? Not sure. Pure amoled-like high contrast colors?
        // do I want custom if FallbackColors for variant is being returned anyway eventually?
        // do I even log it? naaaaah....
      }
    }
    return FallbackColors[actual_variant];
  }, [actual_variant]);
}
