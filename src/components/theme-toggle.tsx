import { Pressable, StyleSheet } from 'react-native';

import { useThemeContext } from '@/components/theme-provider';
import { ThemedText } from '@/components/themed-text';

/**
 * A self-contained dark/light toggle.
 *
 * Deliberately independent of where it is rendered, so it can be moved to
 * another screen later without touching anything else.
 */
export function ThemeToggle() {
  const { scheme, toggle } = useThemeContext();

  return (
    <Pressable
      onPress={toggle}
      accessibilityRole="button"
      accessibilityLabel={scheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
    >
      <ThemedText style={styles.icon}>{scheme === 'dark' ? '☀' : '☾'}</ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    padding: 4,
  },
  pressed: {
    opacity: 0.5,
  },
  icon: {
    fontSize: 20,
    lineHeight: 24,
  },
});
