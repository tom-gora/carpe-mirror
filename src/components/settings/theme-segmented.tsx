/** Theme choice as a Material 3 segmented button. Host uses the effective scheme so a stored 'light' on a dark system renders light. */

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
    // alone isn't enough when the segmented row uses `fillMaxWidth`.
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
