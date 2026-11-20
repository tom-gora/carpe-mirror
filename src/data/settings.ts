import { getDb, getDbSync } from '@/db/db';

import {
  CLEANUP_ENABLED_KEY,
  CLEANUP_INTERVAL_KEY,
  CLEANUP_LAST_RUN_KEY,
  CLEANUP_LAST_ZONE_KEY,
  NOTES_REVISION_KEY,
  THEME_KEY,
} from '@/data/settings-keys';

export type ThemePreference = 'dark' | 'light' | 'auto';

export const DEFAULT_THEME: ThemePreference = 'auto';

export const CLEANUP_INTERVALS = [1, 7, 30, 90, 180, 365] as const;
export const DEFAULT_CLEANUP_INTERVAL_DAYS = 30;

export type CleanupSettings = {
  cleanupEnabled: boolean;
  cleanupIntervalDays: number;
};

export const DEFAULT_CLEANUP_SETTINGS: CleanupSettings = {
  cleanupEnabled: false,
  cleanupIntervalDays: DEFAULT_CLEANUP_INTERVAL_DAYS,
};

function isThemePreference(value: string | null): value is ThemePreference {
  return value === 'dark' || value === 'light' || value === 'auto';
}

function isCleanupInterval(value: number): boolean {
  return (CLEANUP_INTERVALS as readonly number[]).includes(value);
}

/** Reads the stored theme preference synchronously. */
export function getThemePreferenceSync(): ThemePreference {
  try {
    const row = getDbSync().getFirstSync<{ value: string }>(
      'SELECT value FROM settings WHERE key = ?',
      THEME_KEY,
    );
    if (row && isThemePreference(row.value)) return row.value;
  } catch {
    // No stored preference yet.
  }
  return DEFAULT_THEME;
}

export async function setThemePreference(preference: ThemePreference): Promise<void> {
  await setSetting(THEME_KEY, preference);
}

/** Reads the last shared cleanup configuration received from the server. */
export async function getCleanupSettings(): Promise<CleanupSettings> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ key: string; value: string }>(
    `SELECT key, value
       FROM settings
      WHERE key IN (?, ?)`,
    CLEANUP_ENABLED_KEY,
    CLEANUP_INTERVAL_KEY,
  );

  const values = new Map(rows.map((row) => [row.key, row.value]));
  const days = Number(values.get(CLEANUP_INTERVAL_KEY));

  return {
    cleanupEnabled: values.get(CLEANUP_ENABLED_KEY) === 'true',
    cleanupIntervalDays: isCleanupInterval(days)
      ? days
      : DEFAULT_CLEANUP_INTERVAL_DAYS,
  };
}

/** Caches the shared cleanup configuration received from the server. */
export async function setCleanupSettings(settings: CleanupSettings): Promise<void> {
  await Promise.all([
    setSetting(CLEANUP_ENABLED_KEY, String(settings.cleanupEnabled)),
    setSetting(
      CLEANUP_INTERVAL_KEY,
      String(settings.cleanupIntervalDays),
    ),
  ]);
}

/** The local date on which this device last ran cleanup, as YYYY-MM-DD. */
export async function getCleanupLastRunDate(): Promise<string | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM settings WHERE key = ?',
    CLEANUP_LAST_RUN_KEY,
  );
  return row?.value ?? null;
}

export async function setCleanupLastRunDate(date: string): Promise<void> {
  await setSetting(CLEANUP_LAST_RUN_KEY, date);
}

/** The timezone the last cleanup run was recorded in. */
export async function getCleanupLastRunZone(): Promise<string | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM settings WHERE key = ?',
    CLEANUP_LAST_ZONE_KEY,
  );
  return row?.value ?? null;
}

export async function setCleanupLastRunZone(zone: string): Promise<void> {
  await setSetting(CLEANUP_LAST_ZONE_KEY, zone);
}

/**
 * The notes revision this device has seen.
 *
 * Zero when it has never seen one, which reads as "the server has done
 * something since you last looked" — the right answer for a fresh device.
 */
export async function getNotesRevision(): Promise<number> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM settings WHERE key = ?',
    NOTES_REVISION_KEY,
  );
  const value = Number(row?.value);
  return Number.isFinite(value) ? value : 0;
}

/** Records the notes revision this device has seen. */
export async function setNotesRevision(revision: number): Promise<void> {
  await setSetting(NOTES_REVISION_KEY, String(revision));
}

async function setSetting(key: string, value: string): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    key,
    value,
  );
}
