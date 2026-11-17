/**
 * A vignette that fades the top of the note list into the page background.
 *
 * Sits over the list as a passive overlay. The top stays solidly the page
 * background colour, then the lower half fades to transparent, so a note
 * whose top is partially out of view under the header blends smoothly into
 * the page rather than being hard-clipped. It reads `background` from the
 * theme, so it follows Material You automatically.
 *
 * Implemented with RN 0.88's built-in `backgroundImage` style property rather
 * than `expo-linear-gradient`, which avoids a new dependency and — more
 * importantly — sidesteps the Expo Go native-view fallback that would
 * otherwise render a plain solid rectangle.
 *
 * The colour stops keep the top 60% fully opaque and put the actual fade in
 * the bottom 40%. A pure two-stop linear reads as too gentle on dark
 * backgrounds and as too aggressive when raised; this curve matches the
 * proportions of a graphic-app mock.
 */

import { StyleSheet, View } from 'react-native';

import { LAYER_LIST_FADE } from '@/constants/layers';
import { NOTE_LIST_FADE_HEIGHT } from '@/constants/layout';
import { useTheme } from '@/hooks/use-theme';

function hexToRgba(hex: string, alpha: number): string {
  const h = hex.replace('#', '');
  // 3-digit shorthand (#abc) expands to #aabbcc.
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return hex;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function NoteListFade() {
  const { background } = useTheme();
  // background colour is a #RRGGBB string from the Material You palette;
  // rgba() is the safest portable way to express it with alpha.
  const gradient = `linear-gradient(to bottom, ${background} 0%, ${background} 60%, ${hexToRgba(background, 0)} 100%)`;

  return <View pointerEvents="none" style={[styles.wrap, { backgroundImage: gradient }]} />;
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: NOTE_LIST_FADE_HEIGHT,
    zIndex: LAYER_LIST_FADE,
  },
});
