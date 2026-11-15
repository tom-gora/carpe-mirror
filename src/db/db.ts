import * as SQLite from 'expo-sqlite';

const DATABASE_NAME = 'carpe.db';

/**
 * Notes are immutable and append-only: an interstitial journal entry is written
 * once and stays. Nothing here ever updates or deletes a row's content.
 *
 *   id     client-generated UUID, used only for dedup
 *   ts     Unix epoch milliseconds, written by the client
 *   body   the text as typed
 *   synced 0 = the server has not accepted this note yet (local-only bookkeeping)
 *
 * Settings are plain key/value rows, separate from notes because notes are
 * immutable and settings are not.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS notes (
  id     TEXT    PRIMARY KEY NOT NULL,
  ts     INTEGER NOT NULL,
  body   TEXT    NOT NULL,
  synced INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
`;

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

/**
 * Opens the database once per app run and makes sure the schema exists.
 * `CREATE TABLE IF NOT EXISTS` keeps this idempotent across hot reloads.
 */
export function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DATABASE_NAME);
      await db.execAsync(SCHEMA);
      return db;
    })();
  }
  return dbPromise;
}

let dbSync: SQLite.SQLiteDatabase | null = null;

/**
 * Synchronous accessor, for the few places that must not wait a tick before
 * reading a value — currently the theme preference, which would otherwise
 * flash the wrong colours on startup.
 *
 * This is a separate connection to the same file, opened once and cached.
 */
export function getDbSync(): SQLite.SQLiteDatabase {
  if (!dbSync) {
    dbSync = SQLite.openDatabaseSync(DATABASE_NAME);
    dbSync.execSync(SCHEMA);
  }
  return dbSync;
}
