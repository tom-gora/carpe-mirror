import { StyleSheet } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';

/**
 * Placeholder. Intended to become app settings.
 */
export default function SettingsScreen() {
  return (
    <ThemedView style={styles.container}>
      <ThemedText type="subtitle">Settings</ThemedText>
      <ThemedText themeColor="textSecondary" style={styles.hint}>
        Not built yet.
      </ThemedText>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  hint: {
    fontSize: 16,
  },
});
