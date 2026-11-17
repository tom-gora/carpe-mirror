/**
 * A static up/down scrollability hint for the day wheel.
 *
 * A double chevron, drawn as an SVG so it picks up the theme colour and
 * scales cleanly. The fill is the secondary-text token at 70% opacity, the
 * same effective colour as the day count underneath the date — they belong
 * to the same typographic register.
 *
 * `react-native-svg` is already a dependency for the brand logo, so this
 * adds no new packages.
 */

import Svg, { Path } from "react-native-svg";

export type ScrollHintProps = {
  /** Edge length in points. */
  size?: number;
  /** Fill colour. */
  color: string;
};

export function ScrollHint({ size = 24, color }: ScrollHintProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        fill={color}
        opacity={0.7}
        // Iconify "mdi:unfold-more-horizontal" — two chevrons stacked, points
        // outward, suggesting the wheel can be scrolled both ways.
        d="M12 18.17L8.83 15l-1.41 1.41L12 21l4.59-4.59L15.17 15M12 5.83L15.17 9l1.41-1.41L12 3L7.41 7.59L8.83 9z"
      />
    </Svg>
  );
}
