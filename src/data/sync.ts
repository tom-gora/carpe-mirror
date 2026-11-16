import { debug } from '@/data/debug';
import {
  listNotesForDay,
  listUnsyncedNotes,
  localDayBounds,
  markSynced,
  upsertNotes,
  type Note,
} from '@/data/notes';
import { fetchNotes, postNote } from '@/data/remote';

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
};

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
 * Pushes every note the server has not accepted yet.
 *
 * Notes are immutable and identified by UUID, so pushing the same note twice
 * is harmless — the server ignores the duplicate. That makes this safe to
 * run on every trigger without tracking what was sent.
 *
 * A note is only marked synced once the server has confirmed it (or said it
 * already had it). If the push fails, the note stays unsynced and goes out
 * on the next pass.
 */
async function pushUnsynced(): Promise<{ changed: boolean; pushed: number }> {
  const pending = await listUnsyncedNotes();
  if (pending.length === 0) {
    return { changed: false, pushed: 0 };
  }

  debug.logValues('sync', 'pushing', { count: pending.length });

  const accepted: string[] = [];
  for (const note of pending) {
    const ok = await postNote(note);
    if (ok) {
      accepted.push(note.id);
    }
  }

  if (accepted.length > 0) {
    await markSynced(accepted);
    // Remember that we caused a broadcast, so the poke it triggers back at
    // us is not mistaken for someone else's change.
    lastPushAt = Date.now();
  }

  debug.logValues('sync', 'pushed', {
    sent: accepted.length,
    of: pending.length,
  });

  // The `synced` flag changed, so the database is different even though the
  // notes themselves did not.
  return { changed: accepted.length > 0, pushed: accepted.length };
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
 * Also returns the server's note ids, so the caller can tell which local
 * notes the server did not have.
 */
async function pull(scope: SyncScope): Promise<{
  changed: boolean;
  pulled: number;
  serverIds: Set<string>;
}> {
  const { from, to } = pullWindow(scope);
  const remote = await fetchNotes(from, to);
  const serverIds = new Set(remote.map((n) => n.id));

  if (remote.length === 0) {
    return { changed: false, pulled: 0, serverIds };
  }

  // The server's notes have no `synced` column — that is a local concept.
  // Anything coming down from the server is, by definition, already synced.
  const incoming: Note[] = remote.map((n) => ({
    id: n.id,
    ts: n.ts,
    body: n.body,
    synced: 1,
  }));

  const before = await countIn(from, to);
  await upsertNotes(incoming);
  const after = await countIn(from, to);

  debug.logValues('sync', 'pulled', {
    scope,
    received: remote.length,
    before,
    after,
  });

  return { changed: after !== before, pulled: remote.length, serverIds };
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
 * Re-pushes local notes that the server does not have.
 *
 * The `synced` flag records that the server accepted a note once. It does not
 * prove the server still has it. If the two ever disagree — the server's
 * database was edited by hand, it was restored from a different backup, the
 * note was deleted out of band — the note would sit on the client forever,
 * marked as synced and never sent again.
 *
 * The pull already told us which notes the server has, so finding orphans
 * costs nothing extra: compare the local notes in the same window against the
 * ids that came back. The window has to match the pull's, or the comparison
 * would be against the wrong set of ids.
 *
 * Pushing an orphan is harmless even if the server does have it — the server
 * ignores a duplicate id — so this can run on every sync.
 */
async function rePushOrphans(scope: SyncScope, serverIds: Set<string>): Promise<number> {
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
    const ok = await postNote(note);
    if (ok) {
      restored += 1;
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
 * How much of the server's data a sync pass looks at.
 *
 *  - `'today'` — the live path. Today is the only day that can still change.
 *  - `'all'`   — the sweep. Everything the server has, used on app start to
 *                rebuild the local cache and fill in the list of days.
 */
export type SyncScope = 'today' | 'all';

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
    };
  } catch (error) {
    debug.logValues('sync', 'sync failed', { error: String(error) });
    return { changed: false, pushed: 0, pulled: 0 };
  }
}
