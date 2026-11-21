import { Button, Host, Text, TextButton } from "@expo/ui/jetpack-compose";
import { StyleSheet, View } from "react-native";

import { useThemeContext } from "@/components/theme-provider";
import { useTheme } from "@/hooks/use-theme";
import { Spacing } from "@/constants/theme";

export type ComposerButtonsProps = {
  onAdd: () => void;
  onClear?: () => void;
  showClear?: boolean;
  canAdd: boolean;
};

export function ComposerButtons({
  onAdd,
  onClear,
  showClear,
  canAdd,
}: ComposerButtonsProps) {
  const { scheme } = useThemeContext();
  const theme = useTheme();

  return (
    <View style={styles.row}>
      {showClear && onClear && (
        <Host colorScheme={scheme} matchContents>
          <TextButton onClick={onClear}>
            <Text color={theme.textSecondary}>Clear</Text>
          </TextButton>
        </Host>
      )}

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
