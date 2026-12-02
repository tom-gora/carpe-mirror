// recognises the server's echoing back client's ow npushed data: notes and settings fo cleanup.
// reacting to the echo would trigger a sync to avoid loops, unnecessary events and ui refresh if nothing new is pushed from a server
// Write ids unique uuids assigned by client on push so when server receives new data, writes it, and broadcasts back
// to all clients, the client that sent the data can compare the write id and ignore this part of the echo
let lastNoteWriteId = "";

// last settings write id this client made, empty string before any
let lastSettingsWriteId = "";

// if a note event was caused by this client's own write
export function isOwnNoteEvent(writeId: string): boolean {
  return writeId !== "" && writeId === lastNoteWriteId;
}

// if a settings event was caused by this client's own write
export function isOwnSettingsEvent(writeId: string): boolean {
  return writeId !== "" && writeId === lastSettingsWriteId;
}

// temporary in memory store that this client pushed a note
export function markNoteWrite(writeId: string): void {
  lastNoteWriteId = writeId;
}

// temporary in memory store that this client wrote the shared cleanup settings
export function markSettingsWrite(writeId: string): void {
  lastSettingsWriteId = writeId;
}
