/**
 * The theme choice, as a Material 3 segmented button.
 *
 * Native `@expo/ui` component — the selected segment is a filled pill that
 * overlaps the track, exactly as in Android's own Settings app. The colours
 * come from the Compose theme, so they follow Material You automatically.
 *
 * Order is System / Dark / Light, matching the platform convention.
 *
 * The whole row sits inside a `Host` so the Compose children get their
 * Material theme. The `Host`'s `colorScheme` is pinned to the app's effective
 * scheme — otherwise an explicit 'light' preference on a dark system would
 * show a dark segmented control.
 */

import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";
import {
  Host,
  SegmentedButton,
  SingleChoiceSegmentedButtonRow,
  Text,
} from "@expo/ui/jetpack-compose";
import { StyleSheet, View } from "react-native";

import { useThemeContext } from "@/components/theme-provider";
import { SEGMENTED_ROW_HEIGHT } from "@/constants/layout";
import type { ThemePreference } from "@/data/settings";

const OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: "auto", label: "System" },
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
];

export function ThemeSegmented() {
  const { preference, scheme, setPreference } = useThemeContext();

  return (
    // The wrapping View gives the Host a definite width — `alignSelf: stretch`
    // alone isn't enough when the segmented row uses `fillMaxWidth`, because
    // the native Host measures its child against whatever width the parent
    // View resolves to, and a `gap`-only parent has no constraint to resolve.
    <View style={styles.wrap}>
      <Host colorScheme={scheme} matchContents style={styles.host}>
        <SingleChoiceSegmentedButtonRow modifiers={[fillMaxWidth()]}>
          {OPTIONS.map((option) => (
            <SegmentedButton
              key={option.value}
              selected={preference === option.value}
              onClick={() => setPreference(option.value)}
            >
              <SegmentedButton.Label>
                <Text>{option.label}</Text>
              </SegmentedButton.Label>
            </SegmentedButton>
          ))}
        </SingleChoiceSegmentedButtonRow>
      </Host>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    height: SEGMENTED_ROW_HEIGHT,
    width: "100%",
  },
  host: {
    flex: 1,
  },
});
