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

// Seeds today as the last cleanup run on a fresh database. Without this
// the first sweep would fire immediately, even though a fresh install
// has no history to clean. Existing databases are left alone.
//
// The zone is written alongside the date because the due check treats a
// zone mismatch as "due" — a date without a zone would misfire.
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
