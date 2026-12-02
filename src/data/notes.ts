import * as Crypto from "expo-crypto";

import { getDb } from "@/data/db";

export type Note = {
  id: string;
  ts: number;
  body: string;
  synced: number;
  deleted: number;
  markedForCleanupAt: number | null;
};

// local today bounds as unix timestamps
export function getLocalDayBounds(now: Date = new Date()): {
  from: number;
  to: number;
} {
  const from = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const to = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
  ).getTime();
  return { from, to };
}

// query db for notes from specific day - no orm
export async function listNotesForDay(
  from: number,
  to: number,
): Promise<Note[]> {
  const db = await getDb();
  return db.getAllAsync<Note>(
    `SELECT id, ts, body, synced, deleted, marked_for_cleanup_at AS markedForCleanupAt
       FROM notes
      WHERE ts >= ? AND ts < ?
        AND deleted = 0
        AND marked_for_cleanup_at IS NULL
      ORDER BY ts ASC, id ASC`,
    from,
    to,
  );
}

// type def of a day associated with a note obj
export type NoteDay = {
  key: string; // formatted
  from: number;
  to: number;
  count: number;
};

// query db to get only days that HAVE notes written
export async function listDaysWithNotes(): Promise<NoteDay[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ ts: number }>(
    `SELECT ts
       FROM notes
      WHERE deleted = 0 AND marked_for_cleanup_at IS NULL
      ORDER BY ts ASC`,
  );

  const days = new Map<string, NoteDay>();

  for (const { ts } of rows) {
    const date = new Date(ts);
    const key = dayKey(date);
    const existing = days.get(key);
    if (existing) {
      existing.count += 1;
      continue;
    }
    days.set(key, {
      key,
      from: new Date(
        date.getFullYear(),
        date.getMonth(),
        date.getDate(),
      ).getTime(),
      to: new Date(
        date.getFullYear(),
        date.getMonth(),
        date.getDate() + 1,
      ).getTime(),
      count: 1,
    });
  }

  return [...days.values()].sort((a, b) => b.from - a.from);
}

export type DaysRange = {
  newest: string;
  oldest: string;
};

// construct range the notes are spanning from to
export function getDaysRange(days: NoteDay[]): DaysRange | null {
  if (days.length === 0) return null;
  return { newest: days[0].key, oldest: days[days.length - 1].key };
}

// format day key to predefined string
export function dayKey(date: Date): string {
  const yyyy = String(date.getFullYear()).padStart(4, "0");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

// query DB to do insertion of a note return valid note object on success
export async function addNote(body: string): Promise<Note> {
  const db = await getDb();
  const note: Note = {
    id: Crypto.randomUUID(),
    ts: Date.now(),
    body,
    synced: 0,
    deleted: 0,
    markedForCleanupAt: null,
  };

  await db.runAsync(
    `INSERT INTO notes (id, ts, body, synced, deleted) VALUES (?, ?, ?, 0, 0)`,
    note.id,
    note.ts,
    note.body,
  );

  return note;
}

// merge notes from server to local rows without restoring those marked for deletion
export async function upsertNotes(notes: Note[]): Promise<void> {
  if (notes.length === 0) return;
  const db = await getDb();

  for (const note of notes) {
    await db.runAsync(
      `INSERT INTO notes (id, ts, body, synced, deleted, marked_for_cleanup_at)
       VALUES (?, ?, ?, 1, ?, NULL)
         ON CONFLICT(id) DO UPDATE SET
           ts      = excluded.ts,
           body    = excluded.body,
           synced  = 1,
           deleted = excluded.deleted
         WHERE notes.marked_for_cleanup_at IS NULL`,
      note.id,
      note.ts,
      note.body,
      note.deleted,
    );
  }
}

// for soft-deletion even though not ended up building it in
export async function markDeleted(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await getDb();

  for (const id of ids) {
    await db.runAsync(
      `UPDATE notes SET deleted = 1, synced = 1 WHERE id = ?`,
      id,
    );
  }
}

// get still unsynced (respects built in soft-deletion I did not end up using)
export async function listUnsyncedNotes(): Promise<Note[]> {
  const db = await getDb();
  return db.getAllAsync<Note>(
    `SELECT id, ts, body, synced, deleted, marked_for_cleanup_at AS markedForCleanupAt
       FROM notes
      WHERE synced = 0 AND marked_for_cleanup_at IS NULL
      ORDER BY ts ASC, id ASC`,
  );
}

// when synced toggle the synced flag in local db
export async function markSynced(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await getDb();

  for (const id of ids) {
    await db.runAsync("UPDATE notes SET synced = 1 WHERE id = ?", id);
  }
}

// soft-deletes / marks for deletion during the cleanup cycle
export async function markNotesOlderThan(cutoff: number): Promise<number> {
  const db = await getDb();
  const result = await db.runAsync(
    `UPDATE notes
        SET marked_for_cleanup_at = ?
      WHERE ts < ? AND marked_for_cleanup_at IS NULL`,
    Date.now(),
    cutoff,
  );
  return result.changes;
}

// hard deleted at the end of the cleanup cycle
export async function deleteMarkedBefore(before: number): Promise<number> {
  const db = await getDb();
  const result = await db.runAsync(
    "DELETE FROM notes WHERE marked_for_cleanup_at IS NOT NULL AND marked_for_cleanup_at < ?",
    before,
  );
  return result.changes;
}

// clear local notes storage ( when chanigng urls of server instances to prevent cross-mixing synced data)
export async function clearAllNotes(): Promise<void> {
  const db = await getDb();
  await db.runAsync("DELETE FROM notes");
}
