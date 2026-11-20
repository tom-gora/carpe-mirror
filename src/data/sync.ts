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
  fetchNotes,
  fetchSettings,
  postNote,
} from '@/data/remote';
import {
  getNotesRevision,
  setCleanupSettings,
  setNotesRevision,
  type CleanupSettings,
} from '@/data/settings';
import { performCleanup } from '@/sync/cleanup';
import { newWriteId } from '@/data/write-id';

/**
 * The result of one sync pass.
 *
 * `changed` is true when the local database was actually modified, so the
 * UI knows whether it needs to re-read the list.
 */
export type SyncResult = {
  changed: boolean;
  pushed: number;
  pulled: number;
  deleted: number;
};

/**
 * How much of the server's data a sync pass looks at.
 *
 *  - `'today'` — the live path. Today is the only day that can still change.
 *  - `'all'`   — the sweep. Everything the server has, used on app start to
 *                rebuild the local cache and fill in the list of days.
 */
export type SyncScope = 'today' | 'all';

/**
 * Whether a note event from the server was caused by this client's own write.
 *
 * Re-exported here because this is the module the sync path lives in.
 */
export { isOwnNoteEvent } from '@/data/own-poke';

/**
 * Pushes every row the server has not accepted yet.
 *
 * A live note is POSTed; a deleted one is DELETEd. A deleted note is never
 * pushed as a live note — that is the whole point of the flag: the deletion
 * has to be able to travel without the note coming back.
 */
async function pushUnsynced(): Promise<{ changed: boolean; pushed: number }> {
  const pending = await listUnsyncedNotes();
  if (pending.length === 0) {
    return { changed: false, pushed: 0 };
  }

  debug('sync', 'pushing', { count: pending.length });

  const accepted: string[] = [];
  const deletedRemotely: string[] = [];

  // One id for the whole push. The server echoes it in the broadcast, so
  // this client can recognise the broadcast as its own and skip the round
  // trip it would otherwise make to re-fetch what it just wrote.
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

    // The server bumped its revision for this write and told us the new
    // value. Recording it means this client's own write does not look like a
    // change it missed, and it does not pull its whole history for nothing.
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

  // The `synced` flag changed, so the database is different even though the
  // notes themselves did not.
  return {
    changed: accepted.length > 0 || deletedRemotely.length > 0,
    pushed: accepted.length,
  };
}

/**
 * Pulls notes from the server and merges them in.
 *
 * The window is the device's local day for `'today'`, and everything up to
 * now for `'all'`. "Today" is computed on the device because the device
 * owns the timezone; the server just slices by the numeric bounds we give
 * it.
 *
 * Both the live notes and the deleted ones are applied. A deletion from the
 * server has to overwrite the live copy the client is holding — otherwise
 * the note stays on screen forever and gets pushed back.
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

  // upsertNotes writes the deleted flag, so a deleted note overwrites a live
  // local copy. The body is kept either way.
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

/**
 * The window of time a pull covers.
 *
 * For `'all'` the upper bound is `now` rather than the end of the day, so a
 * note with a future timestamp cannot sneak in.
 */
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
 * The `synced` flag records that the server accepted a note once. It does
 * not prove the server still has it: if the server's database is restored
 * from an older backup, a note can be missing from it while the client
 * still holds it, and it would sit there marked as synced forever.
 *
 * The pull already told us which ids the server has — the live ones *and* the
 * deleted ones. A local note whose id is in neither list is an orphan and is
 * pushed again. The server ignores duplicate ids, so this is safe even when
 * it is wrong.
 *
 * A note the server has marked deleted is **not** an orphan: it is in the
 * deleted list, so it is never re-pushed. That is what keeps a deletion from
 * being undone by a stale client.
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
 * Runs one full sync pass: push what we have, pull what the server has, and
 * make sure the server still has everything we have.
 *
 * Only one sync runs at a time. Two overlapping syncs would both read the
 * unsynced notes before either had marked them synced, and would both push
 * them — and because a push makes the server broadcast, that feedback would
 * keep the loop going. The guard makes a sync that arrives while another is
 * running wait its turn.
 *
 * Never throws. A sync that fails is a sync that did not happen; the app
 * carries on and the next trigger tries again.
 */
let inFlight: Promise<SyncResult> | null = null;

export function sync(scope: SyncScope = 'today'): Promise<SyncResult> {
  if (inFlight) return inFlight;

  debug('sync', `start (${scope})`);

  inFlight = withOperationLock(async () => {
    // The shared configuration comes first, so a changed interval applies to
    // the cleanup that follows.
    const settings = await refreshSettings();
    if (settings) {
      debug('sync', 'settings', {
        cleanupEnabled: settings.cleanupEnabled,
        cleanupIntervalDays: settings.cleanupIntervalDays,
      });
    } else {
      debug('sync', 'settings unavailable, using cached values');
    }

    // Cleanup runs before the pull, so a note that is past the cutoff is
    // hidden locally even if the server still sends it.
    //
    // This is the lock-free worker: the lock is already held here, and
    // taking it again would deadlock.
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

/** Refreshes the shared cleanup configuration. */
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
 * Makes sure the local day list matches the server's.
 *
 * A pull covers a range of time, and the range the day list needs is not the
 * range the notes need: the day list spans the whole history, while a normal
 * pull covers today. So the whole history is pulled — but only when the
 * server says something happened that could have changed the day list.
 *
 * The server keeps a revision that counts those changes: an insert, a
 * deletion, and the cleanup. A day can only appear or disappear because of
 * one of them, so a revision that has not moved means the day list cannot
 * have changed.
 *
 * The caller decides when this runs. The Read screen runs it when it gains
 * focus, and when the server says the notes changed while it is focused.
 * Everywhere else the day list does not matter, so nothing is spent on it.
 *
 * This is its own operation rather than a side effect of a pull, so that
 * switching to the Read screen always checks, even when a sync happened to be
 * running at that moment.
 *
 * Returns null when nothing was pulled, or when the comparison could not be
 * made.
 */
export async function checkDayList(): Promise<SyncResult | null> {
  try {
    // The day list as it is now, before anything is pulled. It is compared
    // with the one after the pull, to see whether the days changed.
    const localDays = daySpanOf(await listDaysWithNotes());

    const pulled = await pull('today');
    const cached = await getNotesRevision();

    debug('sync', 'revision check', {
      server: pulled.revision,
      cached,
      differ: pulled.revision !== cached,
    });

    // Any difference means the server has done something this client has not
    // seen. Comparing for inequality rather than for "the server is ahead"
    // matters because the server's revision can go backwards: if the server
    // is ever reset, a client that only checked for "ahead" would decide it
    // was up to date and never pull again.
    if (pulled.revision === cached) return null;

    debug('sync', 'the server changed, pulling everything');
    const full = await pull('all');
    const restored = await repushOrphans('all', full.serverIds);

    // The revision moves with the history, so it is recorded here rather
    // than when the notes were pulled. A client that pulled everything has
    // seen everything the server has.
    //
    // The server's number is stored as it is, not the larger of the two. The
    // server's revision can go backwards if it is ever reset, and the client
    // has to follow it back down or it would keep thinking it was behind.
    await setNotesRevision(full.revision);

    // The day list may have changed even when the note count did not: a pull
    // can add a day and remove another, leaving the count the same — and the
    // wheel would then keep showing the old days.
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

