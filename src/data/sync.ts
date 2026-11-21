import { debug } from '@/data/debug';
import {
  daySpanOf,
  listDaysWithNotes,
  listNotesForDay,
  listUnsyncedNotes,
  localDayBounds,
  markDeleted,
  markSynced,
  upsertNotes,
} from '@/data/notes';
import { withOperationLock } from '@/data/operation-lock';
import { notePush } from '@/data/own-poke';
import {
  deleteNote,
  deleteNoteFrom,
  fetchNotes,
  fetchSettings,
  postNote,
  postNoteTo,
} from '@/data/remote';
import {
  getNotesRevision,
  setCleanupSettings,
  setNotesRevision,
  type CleanupSettings,
} from '@/data/settings';
import { performCleanup } from '@/sync/cleanup';
import { newWriteId } from '@/data/write-id';

/** What one sync pass changed locally. `changed` is what the UI listens for. */
export type SyncResult = {
  changed: boolean;
  pushed: number;
  pulled: number;
  deleted: number;
};

/** How much of the server's data a sync pass looks at. */
export type SyncScope = 'today' | 'all';

export { isOwnNoteEvent } from '@/data/own-poke';

/**
 * Pushes every row the server has not accepted yet. A live row is POSTed; a
 * deleted one is DELETEd. The `deleted` flag travels as a flag, not as an
 * absence — that is what keeps a deletion from being undone by a stale
 * client.
 */
async function pushUnsynced(): Promise<{ changed: boolean; pushed: number }> {
  const pending = await listUnsyncedNotes();
  if (pending.length === 0) {
    return { changed: false, pushed: 0 };
  }

  debug('sync', 'pushing', { count: pending.length });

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

    // Record the server's revision so this client's own write does not look
    // like a change it missed.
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

  debug('sync', 'pushed', {
    sent: accepted.length,
    of: pending.length,
  });

  return {
    changed: accepted.length > 0 || deletedRemotely.length > 0,
    pushed: accepted.length,
  };
}

/**
 * Pulls notes from the server and merges them in.
 *
 * The window is the device's local day for `'today'` and `[0, now]` for
 * `'all'`. Live and deleted server rows are both upserted: the `deleted`
 * flag overwrites a live local copy, which is what makes the deletion
 * travel.
 */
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

  debug('sync', 'pulled', {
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

// `'all'` uses `now` rather than the end of the day, so a note with a future
// timestamp cannot sneak in.
function pullWindow(scope: SyncScope): { from: number; to: number } {
  if (scope === 'all') {
    return { from: 0, to: Date.now() };
  }
  return localDayBounds();
}

async function countNotesBetween(from: number, to: number): Promise<number> {
  const notes = await listNotesForDay(from, to);
  return notes.length;
}

/**
 * Re-pushes local notes the server does not have at all.
 *
 * `synced` only proves the server accepted a note once, so a note missing
 * from a restored server database would sit marked as synced forever. The
 * pull told us which ids the server has — live and deleted; a local note in
 * neither is an orphan.
 *
 * A note the server has marked deleted is not an orphan: it is in the
 * deleted list, so it is never re-pushed.
 */
async function repushOrphans(
  scope: SyncScope,
  serverIds: Set<string>
): Promise<number> {
  const { from, to } = pullWindow(scope);
  const local = await listNotesForDay(from, to);

  const orphans = local.filter((note) => !serverIds.has(note.id));
  if (orphans.length === 0) {
    return 0;
  }

  debug('sync', 'local notes missing from server', {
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
    debug('sync', 'restored orphaned notes', { count: restored });
    notePush(writeId);
  }

  return restored;
}

/**
 * One full sync pass: push, pull, repair.
 *
 * One pass at a time — two overlapping passes would both read the unsynced
 * notes before either marked them synced, and the resulting pushes would
 * keep the server broadcasting.
 *
 * Never throws. A failed pass is a missed pass.
 */
let inFlight: Promise<SyncResult> | null = null;

export function sync(scope: SyncScope = 'today'): Promise<SyncResult> {
  if (inFlight) return inFlight;

  debug('sync', `start (${scope})`);

  inFlight = withOperationLock(async () => {
    // Settings first, so a changed interval applies to the cleanup that
    // follows.
    const settings = await refreshSettings();
    if (settings) {
      debug('sync', 'settings', {
        cleanupEnabled: settings.cleanupEnabled,
        cleanupIntervalDays: settings.cleanupIntervalDays,
      });
    } else {
      debug('sync', 'settings unavailable, using cached values');
    }

    // Cleanup runs before the pull so a note past the cutoff is hidden
    // locally even when the server still sends it. The lock is already held
    // here; taking it again would deadlock.
    const cleanup = await performCleanup();

    const result = await runSync(scope);
    debug('sync', `done (${scope})`, {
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

export async function refreshSettings(): Promise<CleanupSettings | null> {
  const settings = await fetchSettings();
  if (!settings) return null;
  await setCleanupSettings(settings);
  return settings;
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
    debug('sync', 'sync failed', { error: String(error) });
    return { changed: false, pushed: 0, pulled: 0, deleted: 0 };
  }
}

/**
 * Pulls the whole history when the server's revision differs from the
 * client's cached one.
 *
 * A day can only appear or disappear because of an insert, a deletion, or
 * the cleanup — all of which tick the server's revision. A revision that has
 * not moved means the day list cannot have changed.
 *
 * Inequality rather than "ahead", because the revision can go backwards if
 * the server is reset; an "ahead"-only check would never pull again.
 *
 * Returns null when nothing was pulled, or when the comparison failed.
 */
export async function checkDayList(): Promise<SyncResult | null> {
  try {
    const localDays = daySpanOf(await listDaysWithNotes());

    const pulled = await pull('today');
    const cached = await getNotesRevision();

    debug('sync', 'revision check', {
      server: pulled.revision,
      cached,
      differ: pulled.revision !== cached,
    });

    if (pulled.revision === cached) return null;

    debug('sync', 'the server changed, pulling everything');
    const full = await pull('all');
    const restored = await repushOrphans('all', full.serverIds);

    // The server's number is stored as it is. If the server was reset, the
    // revision can go backwards and the client has to follow it.
    await setNotesRevision(full.revision);

    // A pull can add a day and remove another, leaving the note count the
    // same — the wheel would then keep showing the old days even though
    // nothing looked "changed".
    const after = daySpanOf(await listDaysWithNotes());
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
    debug('sync', 'revision check failed', { error: String(error) });
    return null;
  }
}

/** Pushes pending local writes to a specific server URL. Throws on failure. */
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

