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

  const effective = saved ?? defaultApiUrl();
  const dirty = text.trim() !== effective.trim();

  const apply = useCallback(async () => {
    const candidate = text.trim();

    setChecking(true);
    setError(null);

    // A URL that cannot be reached is not stored. Only a verified one is.
    try {
      await verifyConnection(candidate);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setChecking(false);
      return;
    }

    await setServerUrl(candidate);
    forgetApiUrl();
    setChecking(false);

    try {
      const { reloadAsync } = await import("expo-updates");
      await reloadAsync();
    } catch {
      // The address is stored; the next launch picks it up.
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
        placeholder="https://your-server.example"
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

      {effective === "" && (
        <ThemedText themeColor="textSecondary" style={styles.hint}>
          No server configured. The app cannot sync until you set one.
        </ThemedText>
      )}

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
  hint: {
    ...Typography.small,
  },
  error: {
    ...Typography.small,
  },
});
