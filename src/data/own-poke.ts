// Recognises the server's echo of this client's own write. Reacting to the
// echo would trigger a sync, and a sync runs the cleanup — so a settings
// write would trigger a sweep.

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

/** Records that this client wrote the shared settings. */
export function noteSettingsWrite(writeId: string): void {
  lastSettingsWriteId = writeId;
}
