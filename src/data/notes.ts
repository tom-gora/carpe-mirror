import * as Crypto from 'expo-crypto';

import { getDb } from '@/db/db';

export type Note = {
  id: string;
  ts: number;
  body: string;
  synced: number;
};

/**
 * Every note belonging to one local calendar day.
 *
 * The day boundary is computed here, on the device, from the current timezone.
 * The database stores plain epoch milliseconds and knows nothing about days or
 * timezones — travel somewhere and "today" moves with you.
 */
export function localDayBounds(now: Date = new Date()): { from: number; to: number } {
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const to = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  return { from, to };
}

/** Notes for one local day, oldest first. */
export async function listNotesForDay(
  from: number,
  to: number
): Promise<Note[]> {
  const db = await getDb();
  return db.getAllAsync<Note>(
    `SELECT id, ts, body, synced
       FROM notes
      WHERE ts >= ? AND ts < ?
      ORDER BY ts ASC, id ASC`,
    from,
    to
  );
}

/**
 * Writes a new note.
 *
 * The id is a client-generated UUID so that pushing the same note to the
 * server twice can never create two notes. The timestamp is taken here, at the
 * moment of writing, because that is the moment the note is about.
 */
export async function addNote(body: string): Promise<Note> {
  const db = await getDb();
  const note: Note = {
    id: Crypto.randomUUID(),
    ts: Date.now(),
    body,
    synced: 0,
  };

  await db.runAsync(
    `INSERT INTO notes (id, ts, body, synced) VALUES (?, ?, ?, ?)`,
    note.id,
    note.ts,
    note.body,
    note.synced
  );

  return note;
}

/**
 * Inserts notes that are not already present.
 *
 * This is the whole merge: notes are immutable and identified by id, so
 * "insert if we do not have it" is a complete and conflict-free union.
 */
export async function upsertNotes(notes: Note[]): Promise<void> {
  if (notes.length === 0) return;
  const db = await getDb();

  for (const note of notes) {
    await db.runAsync(
      `INSERT OR IGNORE INTO notes (id, ts, body, synced) VALUES (?, ?, ?, ?)`,
      note.id,
      note.ts,
      note.body,
      note.synced
    );
  }
}

/** Local notes the server has not accepted yet. */
export async function listUnsyncedNotes(): Promise<Note[]> {
  const db = await getDb();
  return db.getAllAsync<Note>(
    `SELECT id, ts, body, synced
       FROM notes
      WHERE synced = 0
      ORDER BY ts ASC, id ASC`
  );
}

/** Marks notes as accepted by the server. */
export async function markSynced(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await getDb();

  for (const id of ids) {
    await db.runAsync(`UPDATE notes SET synced = 1 WHERE id = ?`, id);
  }
}
