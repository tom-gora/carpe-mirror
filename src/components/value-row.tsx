// as per default android menu experience: tap to edit settings row, owns its subtitle

import { Pressable, StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Spacing } from "@/constants/theme";
import { Typography } from "@/constants/typography";
import { useTheme } from "@/hooks/use-theme";

export type ValueRowProps = {
  // optional label
  subtitle?: string;
  value: string | null;
  // optionally if value is null
  placeholder?: string;
  // callback
  onPress: () => void;
};

export function ValueRow({
  subtitle,
  value,
  placeholder,
  onPress,
}: ValueRowProps) {
  const theme = useTheme();
  const empty = value === null || value === "";

  return (
    <Pressable
      onPress={onPress}
      android_ripple={{ color: theme.backgroundElement }}
      style={styles.wrap}
    >
      <View style={styles.row}>
        <View style={styles.text}>
          {subtitle !== undefined && (
            <ThemedText themeColor="primary" style={styles.subtitle}>
              {subtitle}
            </ThemedText>
          )}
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
