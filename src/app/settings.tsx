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

/** Settings. Android-style sections; title in a fixed bar so the list scrolls under it. */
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
              // BottomTabInset stops the last row from sliding under the tabs.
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

          {/* The Server row labels itself in section-header style — no separate header above it. */}
          <View style={styles.group}>
            <ServerSection />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Fixed bar above the list. Carries the screen title. */}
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
