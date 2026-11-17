import * as SQLite from 'expo-sqlite';

const DATABASE_NAME = 'carpe.db';

/**
 * Notes are immutable: a journal entry is written once and its content never
 * changes. The only thing that can happen to one is that it gets deleted —
 * and even then the row stays, marked, so the deletion can travel to the
 * other clients.
 *
 * The server's table has the same shape, minus `synced` — that flag is about
 * the relationship between the two copies, so it only exists on this side.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS notes (
  id      TEXT    PRIMARY KEY NOT NULL,
  ts      INTEGER NOT NULL,
  body    TEXT    NOT NULL,
  synced  INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
`;

/**
 * Brings an older install up to the current schema.
 *
 * Only the `deleted` column is new. Adding it is safe and keeps the rows
 * that are already there, which matters because a note's content is
 * immutable and losing one would be losing someone's journal.
 */
const MIGRATIONS = [
  `ALTER TABLE notes ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0`,
];

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

/** Opens the database once per app run. */
export function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DATABASE_NAME);
      await db.execAsync(SCHEMA);
      await migrate(db);
      return db;
    })();
  }
  return dbPromise;
}

/**
 * Applies the pending migrations.
 *
 * Each one is attempted and its failure ignored: SQLite has no
 * "ADD COLUMN IF NOT EXISTS", so the error of "the column is already there"
 * is the normal case for a fresh database.
 */
async function migrate(db: SQLite.SQLiteDatabase): Promise<void> {
  for (const statement of MIGRATIONS) {
    try {
      await db.runAsync(statement);
    } catch {
      // Already applied.
    }
  }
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
