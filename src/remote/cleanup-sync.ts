// Syncing the cleanup settings across devices by immediate propagation
// up to server and down to all other clients
import {
  CLEANUP_ENABLED_KEY,
  CLEANUP_INTERVAL_KEY,
} from "@/constants/settings-keys";
import { getDb } from "@/data/db";
import { writeSetting } from "@/data/settings";
import { fetchSettings as fetchSettingsFromServer } from "@/remote/rest";

// hardcoded clenaup intervals I offer to select from a slider
// rather than allowing typing anything. to avoid confusion with defferent lenght months etc
// everything explicitly keyd and displayed in ui using DAYS
export const CLEANUP_INTERVALS = [1, 7, 30, 90, 180, 365] as const;
export const DEFAULT_CLEANUP_INTERVAL_DAYS = 30;

// type for settings
export type CleanupSettings = {
  cleanupEnabled: boolean;
  cleanupIntervalDays: number;
};

export const DEFAULT_CLEANUP_SETTINGS: CleanupSettings = {
  cleanupEnabled: false,
  cleanupIntervalDays: DEFAULT_CLEANUP_INTERVAL_DAYS,
};

// just a safety net if configured value is from predefined array
function isCleanupInterval(value: number): boolean {
  return (CLEANUP_INTERVALS as readonly number[]).includes(value);
}

// read settings for cleanup stored locally
export async function getCleanupSettings(): Promise<CleanupSettings> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ key: string; value: string }>(
    `SELECT key, value
       FROM stored_state
      WHERE key IN (?, ?)`,
    CLEANUP_ENABLED_KEY,
    CLEANUP_INTERVAL_KEY,
  );

  const values = new Map(rows.map((row) => [row.key, row.value]));
  const days = Number(values.get(CLEANUP_INTERVAL_KEY));

  return {
    cleanupEnabled: values.get(CLEANUP_ENABLED_KEY) === "true",
    cleanupIntervalDays: isCleanupInterval(days)
      ? days
      : DEFAULT_CLEANUP_INTERVAL_DAYS,
  };
}

// write settings for cleanup stored locally
export async function setCleanupSettings(
  settings: CleanupSettings,
): Promise<void> {
  await Promise.all([
    writeSetting(CLEANUP_ENABLED_KEY, String(settings.cleanupEnabled)),
    writeSetting(CLEANUP_INTERVAL_KEY, String(settings.cleanupIntervalDays)),
  ]);
}

// pull the latest cleanup settings from the server and write them to local
// db. returns null when the server has no answer yet
export async function refreshSettings(): Promise<CleanupSettings | null> {
  const settings = await fetchSettingsFromServer();
  if (!settings) return null;
  await setCleanupSettings(settings);
  return settings;
}
