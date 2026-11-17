/**
 * The composer's two actions: Clear and Add.
 *
 * Both are native `@expo/ui` Jetpack Compose buttons, so they pick up the
 * Material 3 emphasis hierarchy and the device's Material You palette the
 * way Android's own apps do — including the ripple and the correct touch
 * target.
 *
 * `Add` is the primary action, so it is a filled button. `Clear` is
 * secondary, so it is a text button with no fill.
 *
 * The Compose children need a `Host` to get the Material theme. The Host's
 * `colorScheme` is pinned to the app's effective scheme — otherwise an
 * explicit 'light' preference on a dark system would show dark buttons.
 */

import {
  Button,
  Host,
  Text,
  TextButton,
} from "@expo/ui/jetpack-compose";
import { StyleSheet, View } from "react-native";

import { useThemeContext } from "@/components/theme-provider";
import { Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

export type ComposerButtonsProps = {
  /** Called when Add is pressed. */
  onAdd: () => void;
  /** Called when Clear is pressed. */
  onClear: () => void;
  /** Whether there is anything to add. */
  canAdd: boolean;
};

export function ComposerButtons({ onAdd, onClear, canAdd }: ComposerButtonsProps) {
  const { scheme } = useThemeContext();
  const theme = useTheme();

  return (
    <View style={styles.row}>
      {/*
        Each button gets its own Host. `matchContents` lets the Host size
        itself to the Compose content, so the button hugs its label instead
        of stretching — the row's `flex-end` pushes them to the right.
      */}
      <Host colorScheme={scheme} matchContents>
        <TextButton onClick={onClear}>
          <Text color={theme.textSecondary}>Clear</Text>
        </TextButton>
      </Host>

      <Host colorScheme={scheme} matchContents>
        <Button onClick={onAdd} enabled={canAdd}>
          <Text>Add</Text>
        </Button>
      </Host>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: Spacing.two,
  },
});
