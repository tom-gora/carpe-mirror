import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { CleanupSection } from "@/components/settings/cleanup-section";
import { ServerSection } from "@/components/settings/server-section";
import { ThemeSegmented } from "@/components/settings/theme-segmented";
import { ThemedText } from "@/components/themed-text";
import { ThemedView } from "@/components/themed-view";
import { BrandSpace, Spacing } from "@/constants/theme";
import { Typography } from "@/constants/typography";

/**
 * App settings.
 *
 * Laid out the way Android's own Settings app lays things out: a large
 * screen title, a coloured section header, and then the settings themselves.
 * Each new setting gets its own labelled group below, so the screen grows
 * downward as features are added.
 *
 * The brand logo is drawn over the whole tab navigator, so it is in the same
 * place on every tab. This screen only reserves the room for it.
 */
export default function SettingsScreen() {
  const insets = useSafeAreaInsets();

  return (
    <ThemedView style={styles.container}>
      <ScrollView
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: insets.top + BrandSpace.top + BrandSpace.bottom,
            paddingBottom: insets.bottom + Spacing.four,
          },
        ]}
        contentInsetAdjustmentBehavior="automatic"
      >
        <ThemedText style={styles.title}>Settings</ThemedText>

        <ThemedText themeColor="primary" style={styles.sectionHeader}>
          Appearance
        </ThemedText>

        <View style={styles.group}>
          <ThemedText style={styles.groupLabel}>Theme</ThemedText>
          <ThemeSegmented />
        </View>

        <ThemedText themeColor="primary" style={styles.sectionHeader}>
          Scheduled cleanup
        </ThemedText>

        <View style={styles.group}>
          <CleanupSection />
        </View>

        <ThemedText themeColor="primary" style={styles.sectionHeader}>
          Server
        </ThemedText>

        <View style={styles.group}>
          <ServerSection />
        </View>
      </ScrollView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    paddingHorizontal: Spacing.three,
    gap: Spacing.two,
  },
  title: {
    // The screen title, pushed to the right so it clears the logo on the left.
    ...Typography.title,
    marginBottom: Spacing.two,
    textAlign: "right",
  },
  sectionHeader: {
    ...Typography.small,
    fontWeight: 700,
    letterSpacing: 0.1,
    marginTop: Spacing.four,
    marginBottom: Spacing.one,
  },
  group: {
    gap: Spacing.two,
  },
  groupLabel: {
    ...Typography.body,
    fontWeight: 500,
  },
});
