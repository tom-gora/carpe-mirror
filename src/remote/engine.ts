// NOTE: I repeat it throughout the code, the soft delete mechanism is there,
// as I was expecting the school might require standard deletion, but it is not implemented
// for the user to use in the end. Is just there to be available.
//

// simple logger for all custom logic without filtering logcat
import { debug } from "@/log/debug";
// get in notes module functions
import {
  getDaysRange,
  listDaysWithNotes,
  listNotesForDay,
  listUnsyncedNotes,
  localDayBounds,
  markDeleted,
  markSynced,
  upsertNotes,
} from "@/data/notes";
// pull in the wrapper ensures cleanup does not run in conflict with sync
import { runAsyncWorkInSequence } from "@/remote/safe-scheduler";
import { notePush } from "@/remote/skip-own";
import {
  deleteNote,
  deleteNoteFrom,
  fetchNotes,
  postNote,
  postNoteTo,
} from "@/remote/api";
import { getNotesRevision, setNotesRevision } from "@/data/settings";
import { refreshSettings } from "@/remote/synced-settings";
import { performCleanup } from "@/remote/cleanup";
import { newWriteId } from "@/remote/write-id";

// one sync pass result. changed is what the UI listens for
export type SyncResult = {
  changed: boolean;
  pushed: number;
  pulled: number;
  deleted: number;
};

// window of the server's data this pass looks at
export type SyncScope = "today" | "all";

export { isOwnNoteEvent } from "@/remote/skip-own";

// push every unsynced row. live → POST, deleted → DELETE.
// the deleted flag travels as a flag not as an absence - that's what
// keeps a stale client from undoing a deletion
async function pushUnsynced(): Promise<{ changed: boolean; pushed: number }> {
  const pending = await listUnsyncedNotes();
  if (pending.length === 0) {
    return { changed: false, pushed: 0 };
  }

  debug("sync", "pushing", { count: pending.length });

  const accepted: string[] = [];
  const deletedRemotely: string[] = [];

  const writeId = newWriteId();

  for (const note of pending) {
    if (note.deleted) {
      const ok = await deleteNote(note.id);
      if (ok) {
        accepted.push(note.id);
      }
      continue;
    }

    const result = await postNote(
      { id: note.id, ts: note.ts, body: note.body },
      writeId,
    );
    if (result.accepted) {
      accepted.push(note.id);
    } else if (result.deleted) {
      deletedRemotely.push(note.id);
    }

    // record the server's revision so this client's own write doesn't look
    // like a change it missed
    if (result.revision > 0) {
      await setNotesRevision(result.revision);
    }
  }

  if (accepted.length > 0) {
    await markSynced(accepted);
    notePush(writeId);
  }

  if (deletedRemotely.length > 0) {
    await markDeleted(deletedRemotely);
  }

  debug("sync", "pushed", {
    sent: accepted.length,
    of: pending.length,
  });

  return {
    changed: accepted.length > 0 || deletedRemotely.length > 0,
    pushed: accepted.length,
  };
}

// pull notes from the server and merge them. live + deleted rows both
// upserted; the deleted flag overwrites a live local copy
async function pull(scope: SyncScope): Promise<{
  changed: boolean;
  pulled: number;
  serverIds: Set<string>;
  revision: number;
}> {
  const { from, to } = pullWindow(scope);
  const remote = await fetchNotes(from, to);

  const live = remote.notes.map((n) => ({
    id: n.id,
    ts: n.ts,
    body: n.body,
    synced: 1,
    deleted: 0,
    markedForCleanupAt: null,
  }));

  const deleted = remote.deleted.map((n) => ({
    id: n.id,
    ts: n.ts,
    body: n.body,
    synced: 1,
    deleted: 1,
    markedForCleanupAt: null,
  }));

  if (live.length === 0 && deleted.length === 0) {
    return {
      changed: false,
      pulled: 0,
      serverIds: new Set(),
      revision: remote.revision ?? 0,
    };
  }

  const before = await countNotesBetween(from, to);

  await upsertNotes(live);
  await upsertNotes(deleted);

  const after = await countNotesBetween(from, to);

  debug("sync", "pulled", {
    scope,
    live: live.length,
    deleted: deleted.length,
    before,
    after,
  });

  return {
    changed: after !== before || deleted.length > 0,
    pulled: live.length,
    serverIds: new Set([...live, ...deleted].map((n) => n.id)),
    revision: remote.revision ?? 0,
  };
}

// determine window for pullling notes from server - capre does either all or specific day
function pullWindow(scope: SyncScope): { from: number; to: number } {
  if (scope === "all") {
    return { from: 0, to: Date.now() };
  }
  return localDayBounds();
}

async function countNotesBetween(from: number, to: number): Promise<number> {
  const notes = await listNotesForDay(from, to);
  return notes.length;
}

// re-push local notes the server doesn't have at all. synced only proves
// one-time acceptance; a note missing from a restored server DB would sit
// marked forever. a note in the server's deleted list is not an orphan
async function repushOrphans(
  scope: SyncScope,
  serverIds: Set<string>,
): Promise<number> {
  const { from, to } = pullWindow(scope);
  const local = await listNotesForDay(from, to);

  const orphans = local.filter((note) => !serverIds.has(note.id));
  if (orphans.length === 0) {
    return 0;
  }

  debug("sync", "local notes missing from server", {
    scope,
    count: orphans.length,
  });

  let restored = 0;
  const writeId = newWriteId();
  for (const note of orphans) {
    const result = await postNote(
      { id: note.id, ts: note.ts, body: note.body },
      writeId,
    );
    if (result.accepted) {
      restored += 1;
    } else if (result.deleted) {
      await markDeleted([note.id]);
    }
  }

  if (restored > 0) {
    debug("sync", "restored orphaned notes", { count: restored });
    notePush(writeId);
  }

  return restored;
}

// one pass: settings → cleanup → push → pull → orphan-repair.
// single-flight via inFlight. never throws
let inFlight: Promise<SyncResult> | null = null;

export function sync(scope: SyncScope = "today"): Promise<SyncResult> {
  if (inFlight) return inFlight;

  debug("sync", `start (${scope})`);

  inFlight = runAsyncWorkInSequence(async () => {
    // settings first so a changed interval applies to the cleanup below
    const settings = await refreshSettings();
    if (settings) {
      debug("sync", "settings", {
        cleanupEnabled: settings.cleanupEnabled,
        cleanupIntervalDays: settings.cleanupIntervalDays,
      });
    } else {
      debug("sync", "settings unavailable, using cached values");
    }

    // cleanup before the pull so a past-cutoff note is hidden locally even
    // when the server still sends it. lock is already held - re-taking it
    // would deadlock
    const cleanup = await performCleanup();

    const result = await runSync(scope);
    debug("sync", `done (${scope})`, {
      pushed: result.pushed,
      pulled: result.pulled,
      changed: result.changed,
    });
    return { ...result, changed: result.changed || cleanup.changed };
  }).finally(() => {
    inFlight = null;
  });

  return inFlight;
}

async function runSync(scope: SyncScope): Promise<SyncResult> {
  try {
    const push = await pushUnsynced();
    const pulled = await pull(scope);
    const restored = await repushOrphans(scope, pulled.serverIds);

    return {
      changed: push.changed || pulled.changed,
      pushed: push.pushed + restored,
      pulled: pulled.pulled,
      deleted: 0,
    };
  } catch (error) {
    debug("sync", "sync failed", { error: String(error) });
    return { changed: false, pushed: 0, pulled: 0, deleted: 0 };
  }
}

// full pull when the server revision differs from the cached one. inequality
// not "ahead" because a server reset drops the revision backwards.
// returns null when nothing changed or the check failed
export async function checkDayList(): Promise<SyncResult | null> {
  try {
    const localDays = getDaysRange(await listDaysWithNotes());

    const pulled = await pull("today");
    const cached = await getNotesRevision();

    debug("sync", "revision check", {
      server: pulled.revision,
      cached,
      differ: pulled.revision !== cached,
    });

    if (pulled.revision === cached) return null;

    debug("sync", "the server changed, pulling everything");
    const full = await pull("all");
    const restored = await repushOrphans("all", full.serverIds);

    // if the server was reset, the revision can go backwards - follow it
    await setNotesRevision(full.revision);

    // a pull can add a day and remove another, leaving the note count the
    // same - the wheel would then keep showing the old days even though
    // nothing looked "changed"
    const after = getDaysRange(await listDaysWithNotes());
    const daysChanged =
      after === null ||
      after.newest !== localDays?.newest ||
      after.oldest !== localDays?.oldest;

    return {
      changed: pulled.changed || full.changed || daysChanged,
      pushed: restored,
      pulled: pulled.pulled + full.pulled,
      deleted: 0,
    };
  } catch (error) {
    debug("sync", "revision check failed", { error: String(error) });
    return null;
  }
}

// push pending local notes to a specific URL. needed when swapping to a new url, when new one has been verified
// to explicitly push last state of notes to the old one before the reset and swap
export async function pushOnlyTo(base: string): Promise<{ pushed: number }> {
  const pending = await listUnsyncedNotes();
  if (pending.length === 0) return { pushed: 0 };

  const accepted: string[] = [];
  const failed: string[] = [];
  const writeId = newWriteId();

  for (const note of pending) {
    if (note.deleted) {
      const ok = await deleteNoteFrom(base, note.id);
      if (ok) accepted.push(note.id);
      else failed.push(note.id);
      continue;
    }

    const result = await postNoteTo(
      base,
      { id: note.id, ts: note.ts, body: note.body },
      writeId,
    );
    if (result.accepted) accepted.push(note.id);
    else failed.push(note.id);
  }

  if (failed.length > 0) {
    throw new Error(
      `Could not push ${failed.length} note(s) to the previous server.`,
    );
  }

  if (accepted.length > 0) {
    await markSynced(accepted);
    notePush(writeId);
  }

  return { pushed: accepted.length };
}
