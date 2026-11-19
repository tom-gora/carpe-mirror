/**
 * Tracks which server broadcasts were caused by this client's own write.
 *
 * The server pushes an event to every connected client, including the one
 * whose write caused it. The writer already knows about its own change, so
 * reacting to its own broadcast would be a wasted round trip — and, for a
 * settings write, actively harmful: a reaction syncs, and a sync runs the
 * cleanup.
 *
 * The match is exact. Each write carries an id, the server echoes that id in
 * the broadcast it sends, and the client compares the two. An earlier version
 * guessed from the clock — "did I write anything in the last few seconds?" —
 * and that guess went wrong whenever two clients wrote near each other: each
 * would swallow the other's event and silently miss the change.
 *
 * This lives in its own module so that the write path and the sync path can
 * both reach it without importing each other.
 */

/** The id of the last note write this client made, or an empty string. */
let lastNoteWriteId = '';

/** The id of the last settings write this client made, or an empty string. */
let lastSettingsWriteId = '';

/** Whether a note event was caused by this client's own write. */
export function isOwnNoteEvent(writeId: string): boolean {
  return writeId !== '' && writeId === lastNoteWriteId;
}

/** Whether a settings event was caused by this client's own write. */
export function isOwnSettingsEvent(writeId: string): boolean {
  return writeId !== '' && writeId === lastSettingsWriteId;
}

/** Records that this client pushed a note. */
export function notePush(writeId: string): void {
  lastNoteWriteId = writeId;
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
export function noteSettingsWrite(writeId: string): void {
  lastSettingsWriteId = writeId;
}
