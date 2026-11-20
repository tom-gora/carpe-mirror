import { debug } from '@/data/debug';
import { noteSettingsWrite } from '@/data/own-poke';
import { getServerUrl, type CleanupSettings } from '@/data/settings';
import { newWriteId } from '@/data/write-id';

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
  /** Server's structural-change counter. */
  revision?: number;
};

/**
 * The server URL baked in at build time.
 *
 * A release build ships without one: the address is per-device and is set in
 * Settings. A dev build keeps the address it was built with, which is what
 * the emulator and the phone on the same network use.
 */
export function defaultApiUrl(): string {
  if (!__DEV__) return '';

  const raw = process.env.EXPO_PUBLIC_API_URL;
  if (!raw) {
    debug('remote', 'EXPO_PUBLIC_API_URL is not set');
    return '';
  }
  return raw.replace(/\/+$/, '');
}

let resolvedUrl: string | null = null;

/**
 * The server this client talks to: the local override if there is one,
 * otherwise the URL baked in at build time.
 *
 * Cached, because it is read on every request. The cache is dropped when
 * the override changes.
 */
export async function apiUrl(): Promise<string> {
  if (resolvedUrl !== null) return resolvedUrl;
  resolvedUrl = (await getServerUrl()) ?? defaultApiUrl();
  return resolvedUrl;
}

/** Drops the cached server URL, so the next request re-reads the override. */
export function forgetApiUrl(): void {
  resolvedUrl = null;
}

/** The WebSocket URL for the server's event stream. */
export async function eventsUrl(): Promise<string> {
  return (await apiUrl()).replace(/^http/, 'ws') + '/events';
}

/** Fetches the shared cleanup configuration. */
export async function fetchSettings(): Promise<CleanupSettings | null> {
  const base = await apiUrl();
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

export async function putSettings(
  settings: CleanupSettings,
): Promise<CleanupSettings | null> {
  const base = await apiUrl();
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

export async function fetchNotes(from: number, to: number): Promise<RemoteNoteList> {
  const base = await apiUrl();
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

export async function postNote(
  note: RemoteNote,
  writeId: string,
): Promise<{
  accepted: boolean;
  deleted: boolean;
  revision: number;
}> {
  const base = await apiUrl();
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

export async function deleteNote(id: string): Promise<boolean> {
  const base = await apiUrl();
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

/**
 * Checks that a candidate URL answers.
 *
 * The request goes to the candidate directly, not through the currently
 * configured server: the candidate is usually a different machine, and the
 * current server may not be reachable at all.
 *
 * Throws with a message naming the candidate when it cannot be reached.
 */
export async function verifyConnection(candidate: string): Promise<void> {
  const health = `${candidate.replace(/\/+$/, '')}/health`;

  let response: Response;
  try {
    response = await fetch(health);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    debug('remote', 'verify failed', { candidate, reason });
    throw new Error(
      `Could not reach ${candidate}. Check the address and that the server is running.`,
    );
  }

  if (!response.ok) {
    debug('remote', 'verify answered', { candidate, status: response.status });
    throw new Error(`${candidate} answered ${response.status}. Is that a carpe server?`);
  }
}
