// NOTE: I repeat it throughout the code, the soft delete mechanism is there,
// as I was expecting the school might require standard deletion, but it is not implemented
// for the user to use in the end. Is just there to be available.
//
//NOTE2: It looks quite complicated but the core is keeping the correct order and the chained promoses
//mechanism from "safe-scheduler" is used to this so async operations WILL follow the order:
//1. synchronise settings for cleanup so the client never deletes more/less notes that has been configured
//(because each client is responsible for running its cleanup at its midnight. only the range has to agree)
//2. run cleanup (will only run if due, meaning late or we have a new day, OR in rare occasions if timezone has changed
//between where client is located and where last write occured)
//3. push whatever new unsynced notes client might have to server (server will broadcast WS event to all clients
// but the pushing one will skip it based on push uuid to not create update loop)
//4. pull server notes and merge (deduped by id) into local db to add whatever client might be missing
//(done after push so priority locally added/changed things have precedence and not get lost but rather propagate)
//5.oprphan repairs (most time no-op really but will push to server notes again just in case the server still is missing
//some of the final state notes id. introduced as convinience as in testing seeding db or any direct server db modifications
//were causing notes desync and errors. so its a "for goog measure" thing really

// simple logger for all custom logic without filtering logcat
import { debug } from "@/log/debug";
// get in notes module functions
import {
  getDaysRange,
  listDaysWithNotes,
  listNotesForDay,
  listUnsyncedNotes,
  getLocalDayBounds,
  markDeleted,
  markSynced,
  upsertNotes as mergeNotesDb,
} from "@/data/notes";
// pull in the wrapper ensures cleanup does not run in conflict with sync
import { runAsyncWorkInSequence } from "@/remote/safe-scheduler";
import { markNoteWrite } from "@/remote/skip-own";
import {
  deleteNote,
  deleteNoteFrom,
  fetchNotes,
  postNote,
  postNoteTo,
} from "@/remote/rest";
import { getNotesRevision, setNotesRevision } from "@/data/settings";
import { refreshSettings } from "@/remote/cleanup-sync";
import { runCleanup } from "@/remote/cleanup";
import { newWriteId } from "@/remote/write-id";

// typed sync results object. ui effects react to .changed bool
export type SyncResult = {
  changed: boolean;
  pushed: number;
  pulled: number;
  deleted: number;
};

// type of scope of operation > either of the strings
export type SyncScope = "today" | "all";

let syncChained: Promise<SyncResult> | null = null;

// order: settings → cleanup → push → pull → orphan-repair.
export function runFullSyncChain(
  scope: SyncScope = "today",
): Promise<SyncResult> {
  if (syncChained) return syncChained;

  debug("sync", `start (${scope})`);

  syncChained = runAsyncWorkInSequence(async () => {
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

    // cleanup first so locally cleaned ("hidden for cleaning later") notes
    // get skipped in sync operation later
    // skipped and returns empty (zero counts) results if not due
    const cleanup = await runCleanup();

    const result = await runSync(scope);
    debug("sync", `done (${scope})`, {
      pushed: result.pushed,
      pulled: result.pulled,
      changed: result.changed,
    });
    return { ...result, changed: result.changed || cleanup.changed };
  }).finally(() => {
    syncChained = null;
  });

  return syncChained;
}

// order: settings → cleanup → push → pull → orphan-repair.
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

// push every unsynced row. new ones with synced = 0
// operation causes both insertion of new ones and soft-delete of the deleted ones
async function pushUnsynced(): Promise<{ changed: boolean; pushed: number }> {
  const pendingNotes = await listUnsyncedNotes();
  if (pendingNotes.length === 0) {
    return { changed: false, pushed: 0 };
  }

  debug("sync", "pushing", { count: pendingNotes.length });

  // to store results from response
  const accepted: string[] = [];
  const deletedRemotely: string[] = [];

  // unique id so client does not sync back broatcasted data that it sent itself
  const writeId = newWriteId();

  for (const note of pendingNotes) {
    if (note.deleted) {
      const ok = await deleteNote(note.id); // sends DELETE request to /notes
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
      // store in memory in an array depending on what server reported and did
      accepted.push(note.id);
    } else if (result.deleted) {
      deletedRemotely.push(note.id);
    }

    // server successfully took data, bumped up its revision no
    // it is a new one so we adopt it in local db state
    if (result.revision > 0) {
      await setNotesRevision(result.revision);
    }
  }

  // now mark the notes locally as successfully synced in the clients db
  // the self-caused update guard
  if (accepted.length > 0) {
    await markSynced(accepted);
    markNoteWrite(writeId);
  }

  // mark as deleted what has been deleted on server just in case
  if (deletedRemotely.length > 0) {
    await markDeleted(deletedRemotely);
  }

  debug("sync", "pushed", {
    sent: accepted.length,
    of: pendingNotes.length,
  });

  return {
    changed: accepted.length > 0 || deletedRemotely.length > 0,
    pushed: accepted.length,
  };
}

// pull notes from the server and merge them. live + deleted rows both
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

  // check if count changed by counting before and after operations
  // since we operate on days ranges not granularly removing
  // individual notes this is a simple enough check
  const before = await countNotesWithinDaysRange(from, to);

  await mergeNotesDb(live);
  await mergeNotesDb(deleted);

  const after = await countNotesWithinDaysRange(from, to);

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
  return getLocalDayBounds();
}

async function countNotesWithinDaysRange(
  from: number,
  to: number,
): Promise<number> {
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
    markNoteWrite(writeId);
  }

  return restored;
}

// check if client has same latest revision number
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

    // once afgreed set latest to agree with server explicitly
    // i.e. data on server reset or revision reached max number and was cycled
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

// push pending local notes to a specific URL.
// in essence calls targetted deleted notes sync helper
// and new notes post helper in one func package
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
    markNoteWrite(writeId);
  }

  return { pushed: accepted.length };
}
