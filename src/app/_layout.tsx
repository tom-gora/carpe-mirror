import {
  DarkTheme,
  DefaultTheme,
  ThemeProvider as RouterThemeProvider,
} from "expo-router";
import { StyleSheet, useColorScheme, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import AppTabs from "@/components/app-tabs";
import { Logo } from "@/components/brand/logo";
import { ShakeToClearProvider } from "@/components/shake-to-clear-provider";
import { SpeechToNoteProvider } from "@/components/speech-to-note-provider";
import { SyncProvider } from "@/components/sync-provider";
import { ThemeProvider } from "@/components/theme-provider";
import { BrandSpace, Spacing } from "@/constants/theme";
import { LAYER_LOGO } from "@/constants/layers";

export default function RootLayout() {
  const colorScheme = useColorScheme();
  const insets = useSafeAreaInsets();

  return (
    <ThemeProvider>
      <RouterThemeProvider
        value={colorScheme === "dark" ? DarkTheme : DefaultTheme}
      >
        <ShakeToClearProvider>
        <SpeechToNoteProvider>
        <SyncProvider>
          {/*
            The logo lives here, above the tab navigator, rather than in
            each screen. That is what makes it sit in exactly the same place
            on every tab — a screen-local header would move with the
            screen's own content.
          */}
          <View style={styles.root}>
            <View
              style={[
                styles.logoSlot,
                { top: insets.top + BrandSpace.top - Spacing.one },
              ]}
              pointerEvents="none"
            >
              <Logo width={BrandSpace.width} />
            </View>

            <AppTabs />
          </View>
        </SyncProvider>
        </SpeechToNoteProvider>
        </ShakeToClearProvider>
      </RouterThemeProvider>
    </ThemeProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  logoSlot: {
    position: "absolute",
    left: Spacing.four,
    zIndex: LAYER_LOGO,
  },
});
