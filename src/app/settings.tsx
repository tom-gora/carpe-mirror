import {
  KeyboardAvoidingView,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
// 3rd party lib see @ _layout.tsx
import { useSafeAreaInsets } from "react-native-safe-area-context";

// own components and modules:
import { HeaderVignette } from "@/components/header-vignette";
import { CleanupSection } from "@/components/settings/cleanup-section";
import { ServerSection } from "@/components/settings/server-section";
import { ThemeSegmented } from "@/components/settings/theme-segmented";
import { WriteSection } from "@/components/settings/write-section";
import { ThemedText } from "@/components/themed-text";
import { ThemedView } from "@/components/themed-view";
import { BottomTabInset, BrandSpace, Spacing } from "@/constants/theme";
import { SETTINGS_HEADER_HEIGHT } from "@/constants/layout";
import { LAYER_HEADER_ZINDEX } from "@/constants/layers";
import { Typography } from "@/constants/typography";
// dynamic theme getter hook
import { useTheme } from "@/hooks/use-theme";

// settings. Sections laid out with fixed header + group below
export default function SettingsScreen() {
  const insets = useSafeAreaInsets();
  const theme = useTheme();

  // sum up safe areas + brand spacing + the title bar height to push group view down
  // + some extra to surely avoid the fading vignette box
  const headerHeight =
    insets.top +
    BrandSpace.top +
    BrandSpace.bottom +
    SETTINGS_HEADER_HEIGHT +
    Spacing.three;

  return (
    <ThemedView style={styles.container}>
      {
        // KAV just in case the url input needs it but should not since migrating to Alert instead of in place input
        // not sure if alert avoids KB by default but it works like that so stays
      }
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
              // prevent settings group from hiding behind tabs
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

          <ThemedText themeColor="primary" style={styles.sectionHeader}>
            Server URL
          </ThemedText>

          <View style={styles.group}>
            <ServerSection />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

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
    justifyContent: "top",
    paddingHorizontal: Spacing.three,
    zIndex: LAYER_HEADER_ZINDEX,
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
