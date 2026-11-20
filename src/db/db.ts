import * as SQLite from 'expo-sqlite';

import { localDate, localZone } from '@/data/local-time';
import {
  CLEANUP_LAST_RUN_KEY,
  CLEANUP_LAST_ZONE_KEY,
} from '@/data/settings-keys';

const DATABASE_NAME = 'carpe.db';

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

/** Opens the database once per app run. */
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

/** Applies migrations that may already be present. */
async function migrate(db: SQLite.SQLiteDatabase): Promise<void> {
  for (const statement of MIGRATIONS) {
    try {
      await db.runAsync(statement);
    } catch {
      // Already applied.
    }
  }
}

/**
 * Starts the daily cleanup cycle on the day the database is born.
 *
 * A fresh install has no history to sweep and the app was not in use
 * yesterday, so there is nothing to clean up yet. Recording today as the
 * last run means the first real sweep happens at the next midnight, rather
 * than the moment the app starts.
 *
 * The zone is written alongside the date, because the due check compares the
 * recorded zone against the current one and treats a mismatch as due. A date
 * without a zone would read as a mismatch and fire immediately.
 *
 * An existing database is left alone: its cycle is already anchored.
 */
async function anchorCleanupCycle(db: SQLite.SQLiteDatabase): Promise<void> {
  const row = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM settings WHERE key = ?',
    CLEANUP_LAST_RUN_KEY,
  );
  if (row?.value) return;

  const now = new Date();
  await db.runAsync(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    CLEANUP_LAST_RUN_KEY,
    localDate(now),
  );
  await db.runAsync(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    CLEANUP_LAST_ZONE_KEY,
    localZone(now),
  );
}

let dbSync: SQLite.SQLiteDatabase | null = null;

/**
 * Synchronous accessor, for the few places that must not wait a tick before
 * reading a value — currently the theme preference, which would otherwise
 * flash the wrong colours on startup.
 */
export function getDbSync(): SQLite.SQLiteDatabase {
  if (!dbSync) {
    dbSync = SQLite.openDatabaseSync(DATABASE_NAME);
    dbSync.execSync(SCHEMA);
    for (const statement of MIGRATIONS) {
      try {
        dbSync.runSync(statement);
      } catch {
        // Already applied.
      }
    }
  }
  return dbSync;
}
