// colours the cleanup slider is drawn with
//
// material 3 picks enabled or disabled palette with a single flag and that flag also decides
// if the control responds to input, so the two cant be separated through the api
// disabled colours go into the enabled slots so slider stays interactive, only the paint changes
//
// a tick takes the colour of the other track, which is what material 3 does
// makes ticks readable against whatever they sit on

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

// colours for a slider that looks inactive but still responds
// material 3 disabled: onSurface at 38% for thumb and filled track, 12% for the rest
// resolved against background because a native control paints opaque
export function inactiveSliderColors(colors: ThemeColors): SliderColors {
  const background = colors.background;

  const strong = withOpacity(colors.text, DisabledOpacity.strong, background);
  const weak = withOpacity(colors.text, DisabledOpacity.weak, background);

  return {
    thumbColor: strong,
    activeTrackColor: strong,
    inactiveTrackColor: weak,
    // tick on filled track takes weaker colour so it reads against the fill
    activeTickColor: weak,
    // tick on empty track takes stronger colour so it reads against that
    inactiveTickColor: strong,
  };
}
