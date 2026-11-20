/**
 * A settings row that shows the current value and opens an editor on tap.
 *
 * Used for any setting whose value is a single string — the server URL today,
 * but the same shape fits display name, API tokens, anything a future
 * setting might need to collect.
 *
 * Renders the row's own subtitle in the section-header style so the parent
 * doesn't have to add one. A trailing chevron signals "this opens
 * something" the way Material does for tap-to-edit rows.
 */

import { Platform, Pressable, StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Spacing } from "@/constants/theme";
import { Typography } from "@/constants/typography";
import { useTheme } from "@/hooks/use-theme";

export type ValueRowProps = {
  /** Short label shown in the section-header style, e.g. "Server URL". */
  subtitle: string;
  /** Current value, or null when nothing is set yet. */
  value: string | null;
  /** Shown in place of the value when it is null. */
  placeholder?: string;
  onPress: () => void;
};

export function ValueRow({ subtitle, value, placeholder, onPress }: ValueRowProps) {
  const theme = useTheme();
  const empty = value === null || value === "";

  return (
    <Pressable
      onPress={onPress}
      android_ripple={{ color: theme.backgroundElement }}
      style={({ pressed }) => [
        styles.wrap,
        pressed && Platform.OS === "ios" && { backgroundColor: theme.backgroundElement },
      ]}
    >
      <View style={styles.row}>
        <View style={styles.text}>
          <ThemedText themeColor="primary" style={styles.subtitle}>
            {subtitle}
          </ThemedText>
          <ThemedText
            numberOfLines={1}
            ellipsizeMode="tail"
            themeColor={empty ? "textSecondary" : "text"}
            style={styles.value}
          >
            {empty ? (placeholder ?? "Not set") : value}
          </ThemedText>
        </View>
        <ThemedText themeColor="textSecondary" style={styles.chevron}>
          ›
        </ThemedText>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderRadius: Spacing.two,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: Spacing.two,
    gap: Spacing.two,
  },
  text: {
    flex: 1,
    gap: Spacing.half,
  },
  subtitle: {
    ...Typography.small,
    fontWeight: 700,
    letterSpacing: 0.1,
  },
  value: {
    ...Typography.body,
  },
  chevron: {
    ...Typography.title,
    fontWeight: 400,
  },
});
