/**
 * The colours the cleanup slider is drawn with.
 *
 * Material 3 draws a disabled control in `onSurface` at a reduced opacity,
 * and picks between the enabled and disabled colours with a single `enabled`
 * flag. That flag also decides whether the control responds to input, so the
 * two cannot be separated through the component's own API.
 *
 * The enabled colours are therefore copied into the enabled slots, and the
 * disabled colours are put in those same slots when the control should look
 * inactive. The slider stays interactive either way; only the paint changes.
 *
 * The one rule that matters is that a tick takes the colour of the *other*
 * track: a tick on the filled track is drawn in the colour of the empty one,
 * and a tick on the empty track in the colour of the filled one. That is what
 * Material 3 does, and it is what makes the ticks read against whatever they
 * sit on.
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

/**
 * The colours of an active slider.
 *
 * Material 3 fills the track with the primary colour and leaves the rest in
 * the secondary container. The ticks sit on the opposite track from the one
 * they are drawn on, so that they read against it.
 */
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
 * These are the colours Material 3 uses for a disabled slider: `onSurface` at
 * 38% for the thumb and the filled part of the track, and at 12% for the rest
 * of the track.
 *
 * A tick takes the colour of the *other* track, which is what Material 3
 * does for both the enabled and the disabled palette. A tick on the filled
 * track is drawn in the weaker colour so that it reads against the fill, and
 * a tick on the empty track is drawn in the stronger colour so that it reads
 * against that.
 *
 * The colours are made opaque against the background the slider sits on,
 * because that is what a native control paints: a translucent colour over the
 * surface behind it, resolved to a single colour.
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
