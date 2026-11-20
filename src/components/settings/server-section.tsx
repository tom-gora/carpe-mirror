import { Button, Host, Text } from "@expo/ui/jetpack-compose";
import { useCallback, useEffect, useState } from "react";
import { StyleSheet, TextInput, View } from "react-native";

import { useThemeContext } from "@/components/theme-provider";
import { ThemedText } from "@/components/themed-text";
import { Spacing } from "@/constants/theme";
import { Typography } from "@/constants/typography";
import { useTheme } from "@/hooks/use-theme";
import {
  defaultApiUrl,
  forgetApiUrl,
  verifyConnection,
} from "@/data/remote";
import { getServerUrl, setServerUrl } from "@/data/settings";

/**
 * The server this client talks to.
 *
 * The URL baked in at build time is the default; this overrides it for
 * this device only. Changing it takes effect after a restart, because the
 * running app's WebSocket and in-flight requests are bound to the old
 * server.
 */
export function ServerSection() {
  const { scheme } = useThemeContext();
  const theme = useTheme();

  const [saved, setSaved] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void getServerUrl().then((url) => {
      setSaved(url);
      setText(url ?? defaultApiUrl());
    });
  }, []);

  const dirty = text.trim() !== (saved ?? defaultApiUrl()).trim();

  const apply = useCallback(async () => {
    const candidate = text.trim();

    setChecking(true);
    setError(null);

    try {
      await verifyConnection(candidate);
      await setServerUrl(candidate);
      forgetApiUrl();
      const { reloadAsync } = await import("expo-updates");
      await reloadAsync();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setChecking(false);
    }
  }, [text]);

  return (
    <View style={styles.wrap}>
      <TextInput
        style={[
          styles.input,
          {
            backgroundColor: theme.backgroundElement,
            color: theme.text,
          },
        ]}
        placeholder={defaultApiUrl() || "http://10.0.2.2:8080"}
        placeholderTextColor={theme.textSecondary}
        value={text}
        onChangeText={(next) => {
          setText(next);
          setError(null);
        }}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        inputMode="url"
      />

      <Host colorScheme={scheme} matchContents>
        <Button onClick={() => void apply()} enabled={dirty && !checking}>
          <Text>{checking ? "Checking…" : "Restart to apply"}</Text>
        </Button>
      </Host>

      {error !== null && (
        <ThemedText style={[styles.error, { color: theme.error }]}>
          {error}
        </ThemedText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: Spacing.two,
  },
  input: {
    ...Typography.noteBody,
    borderRadius: Spacing.two,
    padding: Spacing.two,
    minHeight: 48,
  },
  error: {
    ...Typography.small,
  },
});
