// NOTE: I repeat it throughout the code, the soft delete mechanism is there,
// as I was expecting the school might require standard deletion, but it is not implemented
// for the user to use in the end. Is just there to be available.
//

// simple logger for all custom logic without filtering logcat
import { debug } from "@/log/debug";
import { noteSettingsWrite } from "@/remote/skip-own";
import { getServerUrl } from "@/data/settings";
import type { CleanupSettings } from "@/remote/synced-settings";
import { newWriteId } from "@/remote/write-id";

export type RemoteNote = {
  id: string;
  ts: number;
  body: string;
  deleted?: boolean;
};

// type for what GET /notes returns
export type RemoteNoteList = {
  notes: RemoteNote[];
  deleted: RemoteNote[];
  revision?: number;
};

// get default url baked in .env
export function defaultApiUrl(): string {
  const raw = process.env.EXPO_PUBLIC_API_URL;
  if (!raw) {
    debug("remote", "EXPO_PUBLIC_API_URL is not set");
    return "";
  }
  return raw.replace(/\/+$/, "");
}

let resolvedUrl: string | null = null;

// async decision maker: use local override or if getter rejects use the baked-in from above function
export async function apiUrl(): Promise<string> {
  if (resolvedUrl !== null) return resolvedUrl;
  resolvedUrl = (await getServerUrl()) ?? defaultApiUrl();
  return resolvedUrl;
}

// null the in-memory cached so we need to determine apiUurl() again
export function forgetApiUrl(): void {
  resolvedUrl = null;
}

// websocket URL for  events or '' when no server is configured
export async function eventsUrl(): Promise<string> {
  const base = await apiUrl();
  // veeeeery basic validation working for my vps. must be http(s) and swap to ws
  if (!/^https?:\/\//.test(base)) return "";
  return base.replace(/^http/, "ws") + "/events";
}

// fetch cleanup config
export async function fetchSettings(): Promise<CleanupSettings | null> {
  const base = await apiUrl();
  if (!base) return null;

  try {
    const response = await fetch(`${base}/settings`);
    if (!response.ok) return null;
    return (await response.json()) as CleanupSettings;
  } catch (error) {
    debug("remote", "fetch settings failed", { error: String(error) });
    return null;
  }
}

// push settings up to propagate
export async function putSettings(
  settings: CleanupSettings,
): Promise<CleanupSettings | null> {
  const base = await apiUrl();
  if (!base) return null;

  const writeId = newWriteId();
  noteSettingsWrite(writeId);

  try {
    const response = await fetch(`${base}/settings`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...settings, writeId }),
    });
    if (!response.ok) return null;
    return (await response.json()) as CleanupSettings;
  } catch (error) {
    debug("remote", "put settings failed", { error: String(error) });
    return null;
  }
}

// as name implies. like local getter but fetching from endpoint wrapped in a PRomise
// scoped by days range (epoch timestamps)
export async function fetchNotes(
  from: number,
  to: number,
): Promise<RemoteNoteList> {
  const base = await apiUrl();
  if (!base) return { notes: [], deleted: [] };

  const url = `${base}/notes?from=${from}&to=${to}`;

  try {
    const response = await fetch(url);
    if (!response.ok) {
      debug("remote", "fetch notes failed", {
        status: response.status,
        url,
      });
      return { notes: [], deleted: [] };
    }

    const list = (await response.json()) as RemoteNoteList;
    debug("remote", "fetched notes", {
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
    debug("remote", "fetch notes errored", { error: String(error) });
    return { notes: [], deleted: [] };
  }
}

// post note to the server using rest. maing a promise and handling outcomes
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
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: note.id,
        ts: note.ts,
        body: note.body,
        writeId,
      }),
    });

    // if this one  has been deleted ie. by another client and server has this state. responds with 409
    if (response.status === 409) {
      debug("remote", "note is deleted on the server", { id: note.id });
      return { accepted: false, deleted: true, revision: 0 };
    }

    // if failed on server
    if (!response.ok) {
      debug("remote", "post note failed on server", {
        status: response.status,
        id: note.id,
      });
      return { accepted: false, deleted: false, revision: 0 };
    }

    const written = (await response.json()) as RemoteNote & {
      revision?: number;
    };

    debug("remote", "posted note", {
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
    // if failed locally
    debug("remote", "post note failed on client", {
      id: note.id,
      error: String(error),
    });
    return { accepted: false, deleted: false, revision: 0 };
  }
}

// unused but present creating promise calling a deletion task
export async function deleteNote(id: string): Promise<boolean> {
  const base = await apiUrl();
  if (!base) return false;
  return deleteNoteFrom(base, id);
}

// push note to a specific URL. needed when swapping to a new url, when new one has been verified
// to explicitly push last state of notes to the old one before the db reset and url swap
export async function postNoteTo(
  base: string,
  note: RemoteNote,
  writeId: string,
): Promise<{
  accepted: boolean;
  deleted: boolean;
  revision: number;
}> {
  try {
    const response = await fetch(`${base}/notes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: note.id,
        ts: note.ts,
        body: note.body,
        writeId,
      }),
    });

    if (response.status === 409) {
      return { accepted: false, deleted: true, revision: 0 };
    }
    if (!response.ok) {
      return { accepted: false, deleted: false, revision: 0 };
    }

    const written = (await response.json()) as RemoteNote & {
      revision?: number;
    };
    return {
      accepted: true,
      deleted: false,
      revision: written.revision ?? 0,
    };
  } catch {
    return { accepted: false, deleted: false, revision: 0 };
  }
}

// like above but deletion work
export async function deleteNoteFrom(
  base: string,
  id: string,
): Promise<boolean> {
  try {
    const response = await fetch(`${base}/notes/${id}`, { method: "DELETE" });
    if (response.status === 404) return true;
    return response.ok;
  } catch {
    return false;
  }
}

// candidate is the new url provided through settings ui. before we commence any busy work of making sure state is synced
// and swap to the new url FIRST go and hit the dedicated /health endpoint to confirm a server is running there and responding
export async function verifyConnection(candidate: string): Promise<void> {
  const health = `${candidate.replace(/\/+$/, "")}/health`;

  let response: Response;
  try {
    response = await fetch(health);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    debug("remote", "verify failed", { candidate, reason });
    throw new Error(
      `Could not reach ${candidate}. Check the address and that the server is running.`,
    );
  }

  if (!response.ok) {
    debug("remote", "verify answered", { candidate, status: response.status });
    throw new Error(
      `${candidate} answered ${response.status}. Is that a carpe server?`,
    );
  }
}
