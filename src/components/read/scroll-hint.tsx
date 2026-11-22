/** Static up/down chevron hint for the day wheel. Iconify "mdi:unfold-more-horizontal". */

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
        d="M12 18.17L8.83 15l-1.41 1.41L12 21l4.59-4.59L15.17 15M12 5.83L15.17 9l1.41-1.41L12 3L7.41 7.59L8.83 9z"
      />
    </Svg>
  );
}
