import * as Crypto from 'expo-crypto';

import { getDb } from '@/db/db';

export type Note = {
  id: string;
  ts: number;
  body: string;
  /** 1 once the server has this row, alive or deleted. */
  synced: number;
  /** 1 when the note has been deleted. Deleted notes are never displayed. */
  deleted: number;
  /** When this device marked the note for cleanup, if it did. */
  markedForCleanupAt: number | null;
};

/**
 * The bounds of one local calendar day.
 *
 * Computed on the device from the current timezone — the database stores
 * plain epoch milliseconds and knows nothing about days, so travel somewhere
 * and "today" moves with you.
 */
export function localDayBounds(now: Date = new Date()): { from: number; to: number } {
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const to = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  return { from, to };
}

/** Notes for one local day, oldest first. Deleted notes are left out. */
export async function listNotesForDay(
  from: number,
  to: number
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
    to
  );
}

/** One calendar day that has notes in it. */
export type NoteDay = {
  /** The local date, as 'YYYY-MM-DD'. */
  key: string;
  /** Epoch ms of the day's local midnight. */
  from: number;
  /** Epoch ms of the next day's local midnight. */
  to: number;
  /** How many notes the day has. */
  count: number;
};

/**
 * Every local day that has at least one note, newest day first.
 *
 * The days are found in JavaScript rather than in SQL because a "day" is a
 * timezone-aware thing and SQLite has no timezone-aware date grouping.
 */
export async function listDaysWithNotes(): Promise<NoteDay[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ ts: number }>(
    `SELECT ts
       FROM notes
      WHERE deleted = 0 AND marked_for_cleanup_at IS NULL
      ORDER BY ts ASC`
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
      from: new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime(),
      to: new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime(),
      count: 1,
    });
  }

  return [...days.values()].sort((a, b) => b.from - a.from);
}

/**
 * The first and last of a list of days.
 *
 * The days come newest first, so the first is the newest and the last is the
 * oldest. Null when there are none.
 *
 * Used to tell whether the days changed across a pull.
 */
export type DaySpan = {
  /** The newest day, as 'YYYY-MM-DD'. */
  newest: string;
  /** The oldest day, as 'YYYY-MM-DD'. */
  oldest: string;
};

/** The span of a list of days, or null when there are none. */
export function daySpanOf(days: NoteDay[]): DaySpan | null {
  if (days.length === 0) return null;
  return { newest: days[0].key, oldest: days[days.length - 1].key };
}

/** The local date of a moment, as 'YYYY-MM-DD'. */
export function dayKey(date: Date): string {
  const yyyy = String(date.getFullYear()).padStart(4, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Writes a new note.
 *
 * The id is a client-generated UUID so that pushing the same note twice can
 * never create two notes. The timestamp is taken at the moment of writing,
 * because that is the moment the note is about.
 */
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
    note.body
  );

  return note;
}

/** Merges server notes without restoring rows marked for cleanup. */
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
      note.deleted
    );
  }
}

/**
 * Marks notes as deleted.
 *
 * The body is kept: the other clients need to be told the note is gone, and
 * a deletion travels better as a flag on a row than as an absence.
 */
export async function markDeleted(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await getDb();

  for (const id of ids) {
    await db.runAsync(
      `UPDATE notes SET deleted = 1, synced = 1 WHERE id = ?`,
      id
    );
  }
}

/**
 * Local rows the server has not accepted yet.
 *
 * Both kinds are included: a note that is alive and waiting to be pushed, and
 * a note that has been deleted and whose deletion is waiting to be pushed.
 * The caller tells them apart by the `deleted` flag.
 */
export async function listUnsyncedNotes(): Promise<Note[]> {
  const db = await getDb();
  return db.getAllAsync<Note>(
    `SELECT id, ts, body, synced, deleted, marked_for_cleanup_at AS markedForCleanupAt
       FROM notes
      WHERE synced = 0 AND marked_for_cleanup_at IS NULL
      ORDER BY ts ASC, id ASC`
  );
}

/** Marks notes as accepted by the server. */
export async function markSynced(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await getDb();

  for (const id of ids) {
    await db.runAsync('UPDATE notes SET synced = 1 WHERE id = ?', id);
  }
}

/** Marks every note older than the cutoff for cleanup. */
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

/** Permanently removes notes marked before the given time. */
export async function deleteMarkedBefore(before: number): Promise<number> {
  const db = await getDb();
  const result = await db.runAsync(
    'DELETE FROM notes WHERE marked_for_cleanup_at IS NOT NULL AND marked_for_cleanup_at < ?',
    before,
  );
  return result.changes;
}
