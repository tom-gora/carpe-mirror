import { debug } from '@/data/debug';

/**
 * The server's wire format for a note.
 *
 * Note the absence of `synced` — that is a purely local concern. The server
 * knows a note exists; it has no idea whether this particular client has
 * heard about it yet.
 */
export type RemoteNote = {
  id: string;
  ts: number;
  body: string;
};

/** The base URL of the carpe server, e.g. "http://10.0.2.2:8080". */
export function apiUrl(): string {
  const raw = process.env.EXPO_PUBLIC_API_URL;
  if (!raw) {
    debug.log('remote', 'EXPO_PUBLIC_API_URL is not set');
    return '';
  }
  return raw.replace(/\/+$/, '');
}

/** The WebSocket URL for the server's event stream. */
export function eventsUrl(): string {
  return apiUrl().replace(/^http/, 'ws') + '/events';
}

/**
 * Fetches the notes in a time range.
 *
 * `from` is inclusive, `to` is exclusive — both epoch milliseconds. The
 * caller decides what "a range" means; the server does no timezone maths.
 *
 * Returns an empty list on any failure. Sync must never be able to break
 * the app, so a failed fetch is indistinguishable from "nothing to add".
 */
export async function fetchNotes(from: number, to: number): Promise<RemoteNote[]> {
  const base = apiUrl();
  if (!base) return [];

  const url = `${base}/notes?from=${from}&to=${to}`;

  try {
    const response = await fetch(url);
    if (!response.ok) {
      debug.logValues('remote', 'fetch notes failed', {
        status: response.status,
        url,
      });
      return [];
    }

    const notes = (await response.json()) as RemoteNote[];
    debug.logValues('remote', 'fetched notes', { count: notes.length });
    return notes;
  } catch (error) {
    debug.logValues('remote', 'fetch notes errored', { error: String(error) });
    return [];
  }
}

/**
 * Pushes one note to the server.
 *
 * The server is idempotent by id, so pushing a note it already has is
 * harmless — it ignores the duplicate. That means this never needs to know
 * whether the server already has the note.
 *
 * Returns whether the server accepted it (or already had it).
 */
export async function postNote(note: RemoteNote): Promise<boolean> {
  const base = apiUrl();
  if (!base) return false;

  try {
    const response = await fetch(`${base}/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: note.id, ts: note.ts, body: note.body }),
    });

    if (!response.ok) {
      debug.logValues('remote', 'post note failed', {
        status: response.status,
        id: note.id,
      });
      return false;
    }

    debug.logValues('remote', 'posted note', { id: note.id, ts: note.ts });
    return true;
  } catch (error) {
    debug.logValues('remote', 'post note errored', {
      id: note.id,
      error: String(error),
    });
    return false;
  }
}
