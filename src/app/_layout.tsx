//
// Api to get native device theme and colors as per docs:
// https://docs.expo.dev/versions/latest/sdk/router/#darktheme
import {
  DarkTheme,
  DefaultTheme,
  ThemeProvider as RouterThemeProvider,
} from "expo-router";
import { StyleSheet, useColorScheme, View } from "react-native";
// nice library doscovered that provides safe lyout inset values actually
// using system's top bar etc values. used because I have absolutley positioned
// logo and other header elements that need to not touch bar icons, notches etc
// regardless of device
import { useSafeAreaInsets } from "react-native-safe-area-context";

import AppTabs from "@/components/app-tabs";
import { Logo } from "@/components/brand/logo";
// components doing the hardware api work
import { ShakeToClearProvider } from "@/components/shake-to-clear-provider";
import { SpeechToNoteProvider } from "@/components/speech-to-note-provider";
//
import { SyncProvider } from "@/components/sync-provider";
import { ThemeProvider } from "@/components/theme-provider";
// constants:
// logo is absolutely floating and fixed with constants + set spacing pixel values
// doign simple layout basics work without pulling in tailind or anything like that
// DO NOT want tailwind if making app look android-material-you-native looking
import { BrandSpace, Spacing } from "@/constants/theme";
// Layering using fixed constant dedicated Z-INDEXES
import { LAYER_LOGO_ZINDEX } from "@/constants/layers";

export default function RootLayout() {
  const colorScheme = useColorScheme();
  const insets = useSafeAreaInsets();

  return (
    <ThemeProvider>
      <RouterThemeProvider
        // set theme through props dynamically
        value={colorScheme === "dark" ? DarkTheme : DefaultTheme}
      >
        <ShakeToClearProvider>
          <SpeechToNoteProvider>
            <SyncProvider>
              <View style={styles.root}>
                <View
                  style={[
                    styles.logoSlot,
                    // dynamically inline compute top absolute offset
                    // using the safe inset from the library and set const
                    { top: insets.top + BrandSpace.top },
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
    left: BrandSpace.left,
    zIndex: LAYER_LOGO_ZINDEX,
  },
});
