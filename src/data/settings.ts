import { getDb, getDbSync } from '@/db/db';

const THEME_KEY = 'theme';

/**
 * 'dark'  — always dark
 * 'light' — always light
 * 'auto'  — follow the system
 */
export type ThemePreference = 'dark' | 'light' | 'auto';

export const DEFAULT_THEME: ThemePreference = 'auto';

function isThemePreference(value: string | null): value is ThemePreference {
  return value === 'dark' || value === 'light' || value === 'auto';
}

/**
 * Reads the stored theme preference synchronously.
 *
 * Synchronous on purpose: the theme has to be known before the first paint,
 * otherwise the app flashes the wrong colours on every cold start.
 */
export function getThemePreferenceSync(): ThemePreference {
  try {
    const row = getDbSync().getFirstSync<{ value: string }>(
      'SELECT value FROM settings WHERE key = ?',
      THEME_KEY
    );
    if (row && isThemePreference(row.value)) return row.value;
  } catch {
    // A missing or unreadable database just means "no preference stored yet".
  }
  return DEFAULT_THEME;
}

export async function setThemePreference(preference: ThemePreference): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    THEME_KEY,
    preference
  );
}
