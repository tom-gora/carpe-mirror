/**
 * The app's colours for the current appearance.
 *
 * On Android 12+ the palette comes from the device, so the app follows the
 * user's wallpaper. Elsewhere it falls back to the static palette.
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

  // Called so the component re-renders when the system appearance changes.
  useStoredColorScheme();

  return useMemo(() => {
    // EXPO_OS is replaced at build time, so the native module this needs
    // is never reached on web.
    if (process.env.EXPO_OS === 'android') {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { getMaterialColors } = require('@expo/ui/jetpack-compose');
        const material = getMaterialColors({ scheme: effective });
        if (material?.onSurface) {
          return fromMaterialColors(material);
        }
      } catch {
        // No Material palette here.
      }
    }

    return FallbackColors[effective];
  }, [effective]);
}
