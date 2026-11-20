/**
 * The colours the cleanup slider is drawn with.
 *
 * Material 3 picks the enabled or disabled palette with a single `enabled`
 * flag, and that flag also decides whether the control responds to input —
 * so the two cannot be separated through the component's API. The disabled
 * colours are therefore put in the enabled slots; the slider stays
 * interactive either way, only the paint changes.
 *
 * A tick takes the colour of the *other* track, which is what Material 3
 * does and what makes the ticks read against whatever they sit on.
 */

import {
  DisabledOpacity,
  withOpacity,
  type ThemeColors,
} from "@/constants/theme";

export type SliderColors = {
  thumbColor: string;
  activeTrackColor: string;
  inactiveTrackColor: string;
  activeTickColor: string;
  inactiveTickColor: string;
};

export function activeSliderColors(colors: ThemeColors): SliderColors {
  return {
    thumbColor: colors.primary,
    activeTrackColor: colors.primary,
    inactiveTrackColor: colors.backgroundElement,
    activeTickColor: colors.backgroundElement,
    inactiveTickColor: colors.primary,
  };
}

/**
 * The colours of a slider that looks inactive but still responds.
 *
 * Material 3's disabled slider: `onSurface` at 38% for the thumb and the
 * filled part of the track, at 12% for the rest. Resolved against the
 * background, because a native control paints an opaque colour.
 */
export function inactiveSliderColors(colors: ThemeColors): SliderColors {
  const background = colors.background;

  const strong = withOpacity(colors.text, DisabledOpacity.strong, background);
  const weak = withOpacity(colors.text, DisabledOpacity.weak, background);

  return {
    thumbColor: strong,
    activeTrackColor: strong,
    inactiveTrackColor: weak,
    // A tick on the filled track takes the weaker colour, so that it reads
    // against the fill it sits on.
    activeTickColor: weak,
    // A tick on the empty track takes the stronger colour, so that it reads
    // against that.
    inactiveTickColor: strong,
  };
}
