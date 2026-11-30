// SRC:
// https://docs.expo.dev/versions/latest/sdk/ui/jetpack-compose/switch/
//
import { Host, Switch } from "@expo/ui/jetpack-compose";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { useThemeContext } from "@/components/theme-provider";
import { useShakeToClear } from "@/components/shake-to-clear-provider";
import { useSpeechToNote } from "@/components/speech-to-note-provider";
import { Spacing } from "@/constants/theme";

export function WriteSection() {
  const { scheme } = useThemeContext();
  const { shakeToClear, setShakeToClear } = useShakeToClear();
  const { speechToNote, setSpeechToNote } = useSpeechToNote();

  return (
    <View style={styles.container}>
      <View style={styles.row}>
        <View style={styles.rowText}>
          <ThemedText style={styles.rowTitle}>Shake to clear</ThemedText>
        </View>
        <View style={styles.switchHost}>
          <Host
            colorScheme={scheme}
            matchContents
            style={styles.switchHostInner}
          >
            <Switch value={shakeToClear} onCheckedChange={setShakeToClear} />
          </Host>
        </View>
      </View>
      <ThemedText themeColor="textSecondary" style={styles.advice}>
        Shake the phone to clear the note input field.
      </ThemedText>

      <View style={styles.row}>
        <View style={styles.rowText}>
          <ThemedText style={styles.rowTitle}>
            Speech to note recording
          </ThemedText>
        </View>
        <View style={styles.switchHost}>
          <Host
            colorScheme={scheme}
            matchContents
            style={styles.switchHostInner}
          >
            <Switch value={speechToNote} onCheckedChange={setSpeechToNote} />
          </Host>
        </View>
      </View>
      <ThemedText themeColor="textSecondary" style={styles.advice}>
        Show a recorder on the Write screen so you can speak a note instead of
        typing.
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: Spacing.two },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: Spacing.three,
  },
  rowText: { flex: 1, gap: Spacing.one },
  rowTitle: { fontWeight: "500" },
  switchHost: { width: 56, height: 48 },
  switchHostInner: { flex: 1 },
  advice: { fontSize: 13, lineHeight: 18 },
});
