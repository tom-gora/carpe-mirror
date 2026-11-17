/**
 * What the Read screen shows when there is nothing to read yet.
 *
 * A fresh install has no notes and therefore no days to scroll through. Rather
 * than showing an empty wheel, this invites the user to write their first
 * note — the journal is meant to be written in the moment, so the way in is
 * the Home screen.
 */

import { Link } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/hooks/use-theme';
import { Spacing } from '@/constants/theme';
import { Typography } from '@/constants/typography';

export function ReadEmptyState() {
  const theme = useTheme();

  return (
    <View style={styles.container}>
      <Text style={[styles.title, { color: theme.text }]}>Nothing here yet</Text>
      <Text style={[styles.body, { color: theme.textSecondary }]}>
        Your notes history will appear here once you write your first note.
      </Text>

      <Link href="/" asChild>
        <Pressable
          accessibilityRole="button"
          style={({ pressed }) => [
            styles.button,
            { backgroundColor: theme.primary },
            pressed && styles.pressed,
          ]}>
          <Text style={[styles.buttonText, { color: theme.onPrimary }]}>
            Write your first note
          </Text>
        </Pressable>
      </Link>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.four,
    gap: Spacing.two,
  },
  title: {
    ...Typography.emptyTitle,
    fontWeight: '600',
  },
  body: {
    ...Typography.emptyBody,
    textAlign: 'center',
  },
  button: {
    marginTop: Spacing.three,
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.three,
    borderRadius: Spacing.four,
  },
  buttonText: {
    ...Typography.emptyButton,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.75,
  },
});
