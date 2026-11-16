/**
 * The app's colours, resolved for the current appearance.
 *
 * On Android 12+ the palette comes from the device's Material 3 colours, so
 * the app follows the user's wallpaper the way native apps do. Everywhere
 * else it falls back to the static palette in `constants/theme.ts`.
 */

import { useMemo } from 'react';
import { useColorScheme } from 'react-native';

import {
  FallbackColors,
  fromMaterialColors,
  type ThemeColors,
} from '@/constants/theme';
import { useColorScheme as useStoredColorScheme } from '@/hooks/use-color-scheme';

export function useTheme(): ThemeColors {
  const scheme = useColorScheme();
  const effective = scheme === 'dark' ? 'dark' : 'light';

  // RN's own hook, called so the component re-renders when the system
  // appearance changes. Material colours are resolved per scheme, and React
  // Compiler would otherwise memoise them away.
  useStoredColorScheme();

  return useMemo(() => {
    // `process.env.EXPO_OS` is replaced at build time, so the Material colour
    // code is never reached on web — which matters, because the native module
    // it needs does not exist there.
    if (process.env.EXPO_OS === 'android') {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { getMaterialColors } = require('@expo/ui/jetpack-compose');
        const material = getMaterialColors({ scheme: effective });
        if (material?.onSurface) {
          return fromMaterialColors(material);
        }
      } catch {
        // No Material palette on this device — fall through to the static one.
      }
    }

    return FallbackColors[effective];
  }, [effective]);
}
