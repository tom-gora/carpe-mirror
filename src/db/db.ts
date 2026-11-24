// wrapping expo provided sqlite driver
import * as SQLite from "expo-sqlite";

import { getDeviceLocalDate, getDeviceTimeZone } from "@/data/device-time";
import {
  CLEANUP_LAST_RUN_KEY,
  CLEANUP_LAST_ZONE_KEY,
} from "@/constants/settings-keys";

// constants definitions of query strings, no orm dependency
const DATABASE_NAME = "carpe.db";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS notes (
  id      TEXT    PRIMARY KEY NOT NULL,
  ts      INTEGER NOT NULL,
  body    TEXT    NOT NULL,
  synced  INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0,
  marked_for_cleanup_at INTEGER
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
`;

const MIGRATIONS = [
  `ALTER TABLE notes ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE notes ADD COLUMN marked_for_cleanup_at INTEGER`,
];

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

// open the db connection
export function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DATABASE_NAME);
      await db.execAsync(SCHEMA);
      await migrate(db);
      await anchorCleanupCycle(db);
      return db;
    })();
  }
  return dbPromise;
}

// apply migrations
async function migrate(db: SQLite.SQLiteDatabase): Promise<void> {
  for (const statement of MIGRATIONS) {
    try {
      await db.runAsync(statement);
    } catch {
      // nop
    }
  }
}

// seeds settings values for distributed synced schedule cleanup on first run with defaults
// of today, so we get no errors, or try to run dumb cleanup on empty db
// (the app thinks last cleanup just run tofday so next schedule is on next midnight)
async function anchorCleanupCycle(db: SQLite.SQLiteDatabase): Promise<void> {
  const row = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM settings WHERE key = ?",
    CLEANUP_LAST_RUN_KEY,
  );
  if (row?.value) return;

  const now = new Date();
  await db.runAsync(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    CLEANUP_LAST_RUN_KEY,
    getDeviceLocalDate(now),
  );
  await db.runAsync(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    CLEANUP_LAST_ZONE_KEY,
    getDeviceTimeZone(now),
  );
}

let dbSync: SQLite.SQLiteDatabase | null = null;

// get theme at startup in a blocking manner, so in case configured theme is different than
// device default, so that the wrong theme does not flash briefly
export function getDbSync(): SQLite.SQLiteDatabase {
  if (!dbSync) {
    dbSync = SQLite.openDatabaseSync(DATABASE_NAME);
    dbSync.execSync(SCHEMA);
    for (const statement of MIGRATIONS) {
      try {
        dbSync.runSync(statement);
      } catch {
        // nop
      }
    }
  }
  return dbSync;
}
