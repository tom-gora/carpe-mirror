import { debug } from '@/data/debug';
import {
  listNotesForDay,
  listUnsyncedNotes,
  localDayBounds,
  markDeleted,
  markSynced,
  upsertNotes,
} from '@/data/notes';
import { deleteNote, fetchNotes, postNote } from '@/data/remote';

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
 * How long after a push the server's broadcast is considered "ours".
 *
 * The server broadcasts to every connected client, including the one whose
 * write caused the broadcast. The pusher already knows about its own note,
 * so reacting to its own poke would be a wasted round trip.
 *
 * The window is generous because the broadcast can arrive before or after
 * the POST response — either way it is about the note we just sent.
 */
const OWN_POKE_WINDOW_MS = 5_000;

/** When the last push finished, or 0 if there was not one recently. */
let lastPushAt = 0;

/**
 * Whether a poke from the server was caused by our own write.
 *
 * If it was, there is nothing new to fetch — we already know what we wrote.
 */
export function isOwnPoke(): boolean {
  return Date.now() - lastPushAt < OWN_POKE_WINDOW_MS;
}

/**
 * Pushes every row the server has not accepted yet.
 *
 * There are two kinds of such row:
 *
 *  - a note that is alive and was written while offline. It is POSTed.
 *  - a note that has been deleted and whose deletion has not reached the
 *    server. It is DELETEd.
 *
 * A deleted note is never pushed as a live note. That is the whole point of
 * the flag: the deletion has to be able to travel without the note coming
 * back.
 */
async function pushUnsynced(): Promise<{ changed: boolean; pushed: number }> {
  const pending = await listUnsyncedNotes();
  if (pending.length === 0) {
    return { changed: false, pushed: 0 };
  }

  debug.logValues('sync', 'pushing', { count: pending.length });

  const accepted: string[] = [];
  const nowDeleted: string[] = [];

  for (const note of pending) {
    if (note.deleted) {
      // Push the deletion.
      const ok = await deleteNote(note.id);
      if (ok) {
        accepted.push(note.id);
      }
      continue;
    }

    const result = await postNote({ id: note.id, ts: note.ts, body: note.body });
    if (result.accepted) {
      accepted.push(note.id);
    } else if (result.deleted) {
      // The server has it deleted and we did not know. Mark our copy too,
      // rather than pushing it again next time.
      nowDeleted.push(note.id);
    }
  }

  if (accepted.length > 0) {
    await markSynced(accepted);
    // Remember that we caused a broadcast, so the poke it triggers back at
    // us is not mistaken for someone else's change.
    lastPushAt = Date.now();
  }

  if (nowDeleted.length > 0) {
    await markDeleted(nowDeleted);
  }

  debug.logValues('sync', 'pushed', {
    sent: accepted.length,
    of: pending.length,
  });

  // The `synced` flag changed, so the database is different even though the
  // notes themselves did not.
  return { changed: accepted.length > 0 || nowDeleted.length > 0, pushed: accepted.length };
}

/**
 * Pulls notes from the server and merges them in.
 *
 * Two scopes:
 *
 *  - `'today'` — today's window. This is the live path: today is the only day
 *    that can still change, because a note is stamped with the moment it was
 *    written.
 *  - `'all'`   — everything the server has. This is the sweep: it rebuilds the
 *    local cache after a reinstall and fills in the list of days the app knows
 *    about. It covers today too, so one sweep gets both the history and
 *    today's current state.
 *
 * "Today" is computed on the device, because the device owns the timezone.
 * The server just slices by the numeric bounds we give it.
 *
 * Both the live notes and the deleted ones are applied. A deletion that came
 * from the server has to overwrite the live copy the client is holding —
 * otherwise the note stays on screen forever and gets pushed back.
 */
async function pull(scope: SyncScope): Promise<{
  changed: boolean;
  pulled: number;
  serverIds: Set<string>;
}> {
  const { from, to } = pullWindow(scope);
  const remote = await fetchNotes(from, to);

  const live = remote.notes.map((n) => ({
    id: n.id,
    ts: n.ts,
    body: n.body,
    synced: 1,
    deleted: 0,
  }));

  const deleted = remote.deleted.map((n) => ({
    id: n.id,
    ts: n.ts,
    body: n.body,
    synced: 1,
    deleted: 1,
  }));

  if (live.length === 0 && deleted.length === 0) {
    return { changed: false, pulled: 0, serverIds: new Set() };
  }

  const before = await countIn(from, to);

  if (live.length > 0) {
    await upsertNotes(live);
  }
  if (deleted.length > 0) {
    // The body is kept, but the flag says the note is gone. upsertNotes
    // writes the flag, so a deleted note overwrites a live local copy.
    await upsertNotes(deleted);
  }

  const after = await countIn(from, to);

  debug.logValues('sync', 'pulled', {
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
  };
}

/**
 * The window of time a pull covers.
 *
 * For 'today' it is the device's local day. For 'all' it is everything up to
 * now — the upper bound is `now` rather than the end of the day so a note
 * with a future timestamp cannot sneak in.
 */
function pullWindow(scope: SyncScope): { from: number; to: number } {
  if (scope === 'all') {
    return { from: 0, to: Date.now() };
  }
  return localDayBounds();
}

async function countIn(from: number, to: number): Promise<number> {
  const notes = await listNotesForDay(from, to);
  return notes.length;
}

/**
 * Re-pushes local notes the server does not have at all.
 *
 * The `synced` flag records that the server accepted a note once. It does not
 * prove the server still has it. If the server's database is restored from an
 * older backup, or edited by hand, a note can be missing from it while the
 * client still holds it. Then that note would sit on the client forever,
 * marked as synced and never sent again.
 *
 * The pull already told us which ids the server has — the live ones *and* the
 * deleted ones. A local note whose id is in neither list is an orphan, and is
 * pushed again. The server ignores duplicate ids, so this is safe even when it
 * is wrong.
 *
 * A note the server has marked deleted is **not** an orphan: it is in the
 * deleted list, so it is never re-pushed. That is what keeps a deletion from
 * being undone by a stale client.
 */
async function rePushOrphans(
  scope: SyncScope,
  serverIds: Set<string>
): Promise<number> {
  const { from, to } = pullWindow(scope);
  const local = await listNotesForDay(from, to);

  const orphans = local.filter((note) => !serverIds.has(note.id));
  if (orphans.length === 0) {
    return 0;
  }

  debug.logValues('sync', 'local notes missing from server', {
    scope,
    count: orphans.length,
  });

  let restored = 0;
  for (const note of orphans) {
    const result = await postNote({ id: note.id, ts: note.ts, body: note.body });
    if (result.accepted) {
      restored += 1;
    } else if (result.deleted) {
      // The server has it deleted and we did not know. Mark our copy too.
      await markDeleted([note.id]);
    }
  }

  if (restored > 0) {
    debug.logValues('sync', 'restored orphaned notes', { count: restored });
    // Remember that we caused a broadcast, so the poke it triggers back at
    // us is not mistaken for someone else's change.
    lastPushAt = Date.now();
  }

  return restored;
}

/**
 * Runs one full sync pass: push what we have, pull what the server has, and
 * make sure the server still has everything we have.
 *
 * Order does not actually matter for correctness — notes are immutable, so
 * the union is the same either way. But pushing first means a note the user
 * just wrote comes back confirmed in the same pass.
 *
 * Only one sync runs at a time. Two overlapping syncs would both read the
 * unsynced notes before either had marked them synced, and would both push
 * them — and because a push makes the server broadcast, that feedback would
 * keep the loop going. The guard makes a sync that arrives while another is
 * running simply wait its turn.
 *
 * Never throws. A sync that fails is a sync that did not happen; the app
 * carries on and the next trigger tries again.
 */
let inFlight: Promise<SyncResult> | null = null;

export function sync(scope: SyncScope = 'today'): Promise<SyncResult> {
  if (inFlight) return inFlight;

  inFlight = runSync(scope).finally(() => {
    inFlight = null;
  });

  return inFlight;
}

async function runSync(scope: SyncScope): Promise<SyncResult> {
  try {
    const push = await pushUnsynced();
    const pulled = await pull(scope);
    const restored = await rePushOrphans(scope, pulled.serverIds);

    return {
      changed: push.changed || pulled.changed,
      pushed: push.pushed + restored,
      pulled: pulled.pulled,
      deleted: 0,
    };
  } catch (error) {
    debug.logValues('sync', 'sync failed', { error: String(error) });
    return { changed: false, pushed: 0, pulled: 0, deleted: 0 };
  }
}
