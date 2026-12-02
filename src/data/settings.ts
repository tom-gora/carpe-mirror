import { getDb, getDbSync } from "@/data/db";

import {
  CLEANUP_LAST_RUN_KEY,
  CLEANUP_LAST_ZONE_KEY,
  NOTES_REVISION_KEY,
  SERVER_URL_KEY,
  SHAKE_TO_CLEAR_KEY,
  SPEECH_TO_NOTE_KEY,
  THEME_KEY,
} from "@/constants/settings-keys";

// per-device settings stored locally.
// server is only involved with making sure the cleanup settings immediatley propagate everywhere,
// to not cause desync if different note ranges were deleled on differen clients.
// all other settings are local per device

// ------------------------------- THEME SECTION ----------------------------------------------

export type ThemePreference = "dark" | "light" | "auto";

export const DEFAULT_THEME: ThemePreference = "auto";

// some boolean gates checking helpers
function isThemePreference(value: string | null): value is ThemePreference {
  return value === "dark" || value === "light" || value === "auto";
}

// blocking helper specifically to get the theme at startup an applied configured
// before system default flashes (if different)
export function getThemePreferenceSync(): ThemePreference {
  try {
    const row = getDbSync().getFirstSync<{ value: string }>(
      "SELECT value FROM stored_state WHERE key = ?",
      THEME_KEY,
    );
    if (row && isThemePreference(row.value)) return row.value;
  } catch {
    // nop if nothing stored yet, will go to default after early return silently
  }
  return DEFAULT_THEME;
}

// write theme to db
export async function setThemePreference(
  preference: ThemePreference,
): Promise<void> {
  await writeSetting(THEME_KEY, preference);
}

// ------------------------------- CLEANUP BOOKKEEPING SECTION -------------------------------
// local track so client is aware of when it last run a cleanup for itself
// the synced CleanupSettings (enabled + interval) live in @/remote/synced-settings

// read last successful cleanup timestamp from local db
export async function getCleanupLastRunDate(): Promise<string | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM stored_state WHERE key = ?",
    CLEANUP_LAST_RUN_KEY,
  );
  return row?.value ?? null;
}

// store last successful cleanup timestamp from local db
export async function setCleanupLastRunDate(date: string): Promise<void> {
  await writeSetting(CLEANUP_LAST_RUN_KEY, date);
}

// read last successful cleanup timezone (client's)
export async function getCleanupLastRunZone(): Promise<string | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM stored_state WHERE key = ?",
    CLEANUP_LAST_ZONE_KEY,
  );
  return row?.value ?? null;
}

// store last successful cleanup timezone (client's)
export async function setCleanupLastRunZone(zone: string): Promise<void> {
  await writeSetting(CLEANUP_LAST_ZONE_KEY, zone);
}

// ------------------------------- SYNC BOOKKEEPING SECTION -----------------------------------
// locally stored server revision this PARTICULAR client last saw

// read last notes revision number locally
export async function getNotesRevision(): Promise<number> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM stored_state WHERE key = ?",
    NOTES_REVISION_KEY,
  );
  const value = Number(row?.value);
  return Number.isFinite(value) ? value : 0;
}

// store last notes revision number locally
export async function setNotesRevision(revision: number): Promise<void> {
  await writeSetting(NOTES_REVISION_KEY, String(revision));
}

// reset the values the client has from the previous server ahead of swapping to a new url
export async function clearSyncBookkeeping(): Promise<void> {
  await Promise.all([
    writeSetting(NOTES_REVISION_KEY, "0"),
    writeSetting(CLEANUP_LAST_RUN_KEY, ""),
    writeSetting(CLEANUP_LAST_ZONE_KEY, ""),
  ]);
}

// ------------------------------- SERVER URL SECTION -----------------------------------------

// server URL this client uses or null to use the baked-in default
export async function getStoredServerUrl(): Promise<string | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM stored_state WHERE key = ?",
    SERVER_URL_KEY,
  );
  return row?.value ?? null;
}

// store the new url of a server after all safe swappping cycle has completed
export async function storeServerUrl(url: string): Promise<void> {
  await writeSetting(SERVER_URL_KEY, url);
}

// ------------------------------- WRITE SECTION: SHAKE ---------------------------------------

export const DEFAULT_SHAKE_TO_CLEAR = false;

export async function getShakeToClear(): Promise<boolean> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM stored_state WHERE key = ?",
    SHAKE_TO_CLEAR_KEY,
  );
  return row?.value === "true";
}

export async function setShakeToClear(enabled: boolean): Promise<void> {
  await writeSetting(SHAKE_TO_CLEAR_KEY, String(enabled));
}

// ------------------------------- WRITE SECTION: STT -----------------------------------------

export const DEFAULT_SPEECH_TO_NOTE = false;

export async function getSpeechToNote(): Promise<boolean> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM stored_state WHERE key = ?",
    SPEECH_TO_NOTE_KEY,
  );
  return row?.value === "true";
}

export async function setSpeechToNote(enabled: boolean): Promise<void> {
  await writeSetting(SPEECH_TO_NOTE_KEY, String(enabled));
}

// ------------------------------- GENERIC WRITE FUNC FOR KV PAIR  ---------------------------------------

export async function writeSetting(key: string, value: string): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO stored_state (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    key,
    value,
  );
}
