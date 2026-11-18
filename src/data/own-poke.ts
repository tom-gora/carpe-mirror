/**
 * Tracks which server broadcasts were caused by this client's own write.
 *
 * The server broadcasts to every connected client, including the one whose
 * write caused it. The writer already knows about its own change, so reacting
 * to its own broadcast would be a wasted round trip — and, for a settings
 * write, actively harmful: a reaction syncs, and a sync runs the cleanup.
 *
 * This lives in its own module so that the write path and the sync path can
 * both reach it without importing each other.
 */

/**
 * How long after a write the server's broadcast is considered "ours".
 *
 * The window is generous because the broadcast can arrive before or after
 * the write's response.
 */
const OWN_POKE_WINDOW_MS = 5_000;

/** When the last push finished, or 0 if there was not one recently. */
let lastPushAt = 0;

/** When the last settings write finished, or 0 if there was not one. */
let lastSettingsWriteAt = 0;

/** Whether a poke from the server was caused by our own write. */
export function isOwnPoke(): boolean {
  const now = Date.now();
  return (
    now - lastPushAt < OWN_POKE_WINDOW_MS ||
    now - lastSettingsWriteAt < OWN_POKE_WINDOW_MS
  );
}

/** Records that this client pushed a note. */
export function notePush(): void {
  lastPushAt = Date.now();
}

/**
 * Records that this client wrote the shared settings.
 *
 * The server broadcasts a settings change to every client, including the one
 * that made it. Reacting to that broadcast would sync this client, and a sync
 * runs the cleanup — so a settings write would trigger a sweep at the moment
 * the user touched the control. The sweep belongs to the schedule, not to the
 * settings screen.
 */
export function noteSettingsWrite(): void {
  lastSettingsWriteAt = Date.now();
}
