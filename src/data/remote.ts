import { debug } from '@/data/debug';
import { noteSettingsWrite } from '@/data/own-poke';
import type { CleanupSettings } from '@/data/settings';
import { newWriteId } from '@/data/write-id';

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
  /**
   * The notes revision.
   *
   * It counts the server's structural changes: an insert, a deletion, and the
   * cleanup. When it is higher than the revision this device has seen, the
   * day list may be out of date.
   */
  revision?: number;
};

/** The base URL of the carpe server, e.g. "http://10.0.2.2:8080". */
export function apiUrl(): string {
  const raw = process.env.EXPO_PUBLIC_API_URL;
  if (!raw) {
    debug('remote', 'EXPO_PUBLIC_API_URL is not set');
    return '';
  }
  return raw.replace(/\/+$/, '');
}

/** The WebSocket URL for the server's event stream. */
export function eventsUrl(): string {
  return apiUrl().replace(/^http/, 'ws') + '/events';
}

/** Fetches the shared cleanup configuration. */
export async function fetchSettings(): Promise<CleanupSettings | null> {
  const base = apiUrl();
  if (!base) return null;

  try {
    const response = await fetch(`${base}/settings`);
    if (!response.ok) return null;
    return (await response.json()) as CleanupSettings;
  } catch (error) {
    debug('remote', 'fetch settings failed', { error: String(error) });
    return null;
  }
}

/**
 * Updates the shared cleanup configuration.
 *
 * The write carries an id, and the server echoes it in the broadcast it
 * pushes. That is how this client recognises the broadcast as its own and
 * does not react to it — reacting would sync, and a sync runs the cleanup.
 */
export async function putSettings(
  settings: CleanupSettings,
): Promise<CleanupSettings | null> {
  const base = apiUrl();
  if (!base) return null;

  const writeId = newWriteId();
  noteSettingsWrite(writeId);

  try {
    const response = await fetch(`${base}/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...settings, writeId }),
    });
    if (!response.ok) return null;
    return (await response.json()) as CleanupSettings;
  } catch (error) {
    debug('remote', 'put settings failed', { error: String(error) });
    return null;
  }
}

/**
 * Fetches the notes in a time range.
 *
 * `from` is inclusive, `to` is exclusive — both epoch milliseconds. The
 * caller decides what "a range" means; the server does no timezone maths.
 *
 * The deleted notes come back too. The client needs them to apply the
 * deletion locally — without them a stale client would keep showing a note
 * the server has already removed, and would push it back.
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
      debug('remote', 'fetch notes failed', {
        status: response.status,
        url,
      });
      return { notes: [], deleted: [] };
    }

    const list = (await response.json()) as RemoteNoteList;
    debug('remote', 'fetched notes', {
      live: list.notes?.length ?? 0,
      deleted: list.deleted?.length ?? 0,
      revision: list.revision ?? 0,
    });
    return {
      notes: list.notes ?? [],
      deleted: list.deleted ?? [],
      revision: list.revision ?? 0,
    };
  } catch (error) {
    debug('remote', 'fetch notes errored', { error: String(error) });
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
 * The write id identifies this write to the client that made it, so it can
 * recognise the server's broadcast as its own.
 *
 * The response carries the notes revision, so the client that made the write
 * can record it. Without that, the client's own write would look like a
 * change it had missed and it would pull its whole history for nothing.
 *
 * Returns whether the server accepted it. `deleted` is true when the server
 * refused because the note has been deleted there — the deletion wins, and
 * the caller should mark its own copy deleted rather than keep showing it.
 */
export async function postNote(
  note: RemoteNote,
  writeId: string,
): Promise<{
  accepted: boolean;
  deleted: boolean;
  revision: number;
}> {
  const base = apiUrl();
  if (!base) return { accepted: false, deleted: false, revision: 0 };

  try {
    const response = await fetch(`${base}/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: note.id,
        ts: note.ts,
        body: note.body,
        writeId,
      }),
    });

    if (response.status === 409) {
      debug('remote', 'note is deleted on the server', { id: note.id });
      return { accepted: false, deleted: true, revision: 0 };
    }

    if (!response.ok) {
      debug('remote', 'post note failed', {
        status: response.status,
        id: note.id,
      });
      return { accepted: false, deleted: false, revision: 0 };
    }

    const written = (await response.json()) as RemoteNote & {
      revision?: number;
    };

    debug('remote', 'posted note', {
      id: note.id,
      ts: note.ts,
      revision: written.revision ?? 0,
    });
    return {
      accepted: true,
      deleted: false,
      revision: written.revision ?? 0,
    };
  } catch (error) {
    debug('remote', 'post note errored', {
      id: note.id,
      error: String(error),
    });
    return { accepted: false, deleted: false, revision: 0 };
  }
}

/**
 * Tells the server that a note has been deleted.
 *
 * The server keeps the row and marks it, so the deletion travels to the
 * other clients on their next pull.
 *
 * A 404 means the server does not have the note at all, which for our
 * purposes is the same thing as the deletion being accepted — the note is
 * gone either way.
 */
export async function deleteNote(id: string): Promise<boolean> {
  const base = apiUrl();
  if (!base) return false;

  try {
    const response = await fetch(`${base}/notes/${id}`, { method: 'DELETE' });
    if (response.status === 404) {
      return true;
    }
    if (!response.ok) {
      debug('remote', 'delete note failed', {
        status: response.status,
        id,
      });
      return false;
    }

    debug('remote', 'deleted note', { id });
    return true;
  } catch (error) {
    debug('remote', 'delete note errored', {
      id,
      error: String(error),
    });
    return false;
  }
}
