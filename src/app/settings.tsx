import { KeyboardAvoidingView, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { HeaderVignette } from "@/components/header-vignette";
import { CleanupSection } from "@/components/settings/cleanup-section";
import { ServerSection } from "@/components/settings/server-section";
import { ThemeSegmented } from "@/components/settings/theme-segmented";
import { WriteSection } from "@/components/settings/write-section";
import { ThemedText } from "@/components/themed-text";
import { ThemedView } from "@/components/themed-view";
import { BottomTabInset, BrandSpace, Spacing } from "@/constants/theme";
import { SETTINGS_HEADER_HEIGHT } from "@/constants/layout";
import { LAYER_HEADER } from "@/constants/layers";
import { Typography } from "@/constants/typography";
import { useTheme } from "@/hooks/use-theme";

/**
 * App settings.
 *
 * Laid out the way Android's own Settings app lays things out: a screen
 * title, a coloured section header per group, and the settings themselves.
 *
 * The title is a fixed bar above the list rather than part of it, so the
 * list scrolls under it instead of taking it along. That leaves the title
 * in place however long the list gets.
 *
 * The bottom tab bar is also excluded from the scroll: a `marginBottom`
 * equal to `BottomTabInset` keeps the last row from sliding under the tabs
 * on aspect ratios where the tab bar would otherwise overlap.
 */
export default function SettingsScreen() {
  const insets = useSafeAreaInsets();
  const theme = useTheme();

  const headerHeight =
    insets.top + BrandSpace.top + BrandSpace.bottom + SETTINGS_HEADER_HEIGHT;

  return (
    <ThemedView style={styles.container}>
      <KeyboardAvoidingView
        style={styles.container}
        behavior="padding"
        keyboardVerticalOffset={0}
      >
        <ScrollView
          style={styles.container}
          contentContainerStyle={[
            styles.content,
            {
              paddingTop: headerHeight,
              // BottomTabInset stops the last row from sliding under the
              // tab bar; the four keeps it visually off the bar.
              paddingBottom: BottomTabInset + Spacing.four,
            },
          ]}
          contentInsetAdjustmentBehavior="automatic"
        >
          <ThemedText themeColor="primary" style={styles.sectionHeader}>
            Appearance
          </ThemedText>

          <View style={styles.group}>
            <ThemedText style={styles.groupLabel}>Theme</ThemedText>
            <ThemeSegmented />
          </View>

          <ThemedText themeColor="primary" style={styles.sectionHeader}>
            Write
          </ThemedText>

          <View style={styles.group}>
            <WriteSection />
          </View>

          <ThemedText themeColor="primary" style={styles.sectionHeader}>
            Scheduled cleanup
          </ThemedText>

          <View style={styles.group}>
            <CleanupSection />
          </View>

          {/*
            The Server row labels itself in the section-header style, so
            there is no separate header above it. Future self-labelling
            rows go here the same way.
          */}
          <View style={styles.group}>
            <ServerSection />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      {/*
        The fixed bar. It sits above the list, which scrolls under it, and
        carries the screen title.
      */}
      <View
        style={[
          styles.header,
          {
            height: headerHeight,
            paddingTop: insets.top + BrandSpace.top + BrandSpace.bottom,
            backgroundColor: theme.background,
          },
        ]}
      >
        <ThemedText style={styles.title}>Settings</ThemedText>
      </View>

      <HeaderVignette top={headerHeight} />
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
  header: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    justifyContent: "center",
    paddingHorizontal: Spacing.three,
    zIndex: LAYER_HEADER,
  },
  title: {
    ...Typography.title,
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
