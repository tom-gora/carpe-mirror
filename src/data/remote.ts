import { debug } from '@/data/debug';

/**
 * The server's wire format for a note.
 *
 * Note the absence of `synced` — that is a purely local concern. The server
 * knows a note exists; it has no idea whether this particular client has
 * heard about it yet.
 *
 * `deleted` is the one the server knows and the client does not: a note that
 * has been deleted still has a row, and the flag is how the deletion travels.
 */
export type RemoteNote = {
  id: string;
  ts: number;
  body: string;
  deleted?: boolean;
};

/** What GET /notes returns. */
export type RemoteNoteList = {
  notes: RemoteNote[];
  deleted: RemoteNote[];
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
 * Both the live notes and the deleted ones come back. The client needs the
 * deleted ones to apply the deletion locally — without them a stale client
 * would keep showing a note the server has already removed, and would push it
 * back.
 *
 * Returns an empty list on any failure. Sync must never be able to break the
 * app, so a failed fetch is indistinguishable from "nothing to add".
 */
export async function fetchNotes(from: number, to: number): Promise<RemoteNoteList> {
  const base = apiUrl();
  if (!base) return { notes: [], deleted: [] };

  const url = `${base}/notes?from=${from}&to=${to}`;

  try {
    const response = await fetch(url);
    if (!response.ok) {
      debug.logValues('remote', 'fetch notes failed', {
        status: response.status,
        url,
      });
      return { notes: [], deleted: [] };
    }

    const list = (await response.json()) as RemoteNoteList;
    debug.logValues('remote', 'fetched notes', {
      live: list.notes?.length ?? 0,
      deleted: list.deleted?.length ?? 0,
    });
    return {
      notes: list.notes ?? [],
      deleted: list.deleted ?? [],
    };
  } catch (error) {
    debug.logValues('remote', 'fetch notes errored', { error: String(error) });
    return { notes: [], deleted: [] };
  }
}

/**
 * Pushes one note to the server.
 *
 * The server is idempotent by id, so pushing a note it already has is
 * harmless — it ignores the duplicate. That means this never needs to know
 * whether the server already has the note.
 *
 * Returns whether the server accepted it. `deleted` is true when the server
 * refused because the note has been deleted there — the deletion wins, and
 * the caller should mark its own copy deleted rather than keep showing it.
 */
export async function postNote(note: RemoteNote): Promise<{
  accepted: boolean;
  deleted: boolean;
}> {
  const base = apiUrl();
  if (!base) return { accepted: false, deleted: false };

  try {
    const response = await fetch(`${base}/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: note.id, ts: note.ts, body: note.body }),
    });

    if (response.status === 409) {
      debug.logValues('remote', 'note is deleted on the server', { id: note.id });
      return { accepted: false, deleted: true };
    }

    if (!response.ok) {
      debug.logValues('remote', 'post note failed', {
        status: response.status,
        id: note.id,
      });
      return { accepted: false, deleted: false };
    }

    debug.logValues('remote', 'posted note', { id: note.id, ts: note.ts });
    return { accepted: true, deleted: false };
  } catch (error) {
    debug.logValues('remote', 'post note errored', {
      id: note.id,
      error: String(error),
    });
    return { accepted: false, deleted: false };
  }
}

/**
 * Tells the server that a note has been deleted.
 *
 * The server keeps the row and marks it, so the deletion travels to the
 * other clients on their next pull.
 *
 * Returns whether the server accepted it. A 404 means the server does not
 * have the note at all, which for our purposes is the same thing as the
 * deletion being accepted — the note is gone either way.
 */
export async function deleteNote(id: string): Promise<boolean> {
  const base = apiUrl();
  if (!base) return false;

  try {
    const response = await fetch(`${base}/notes/${id}`, { method: 'DELETE' });
    if (response.status === 404) {
      // The server never had it. The note is gone either way.
      return true;
    }
    if (!response.ok) {
      debug.logValues('remote', 'delete note failed', {
        status: response.status,
        id,
      });
      return false;
    }

    debug.logValues('remote', 'deleted note', { id });
    return true;
  } catch (error) {
    debug.logValues('remote', 'delete note errored', {
      id,
      error: String(error),
    });
    return false;
  }
}
