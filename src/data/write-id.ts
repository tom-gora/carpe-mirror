import * as Crypto from 'expo-crypto';

/**
 * The id of a write this client made.
 *
 * The client sends it with the write, and the server echoes it in the
 * broadcast it pushes. That is how a client recognises a broadcast as its
 * own, instead of guessing from the clock.
 *
 * The id is opaque to the server — it never interprets it, only carries it.
 */
export type WriteId = string;

/** A fresh id for a write. */
export function newWriteId(): WriteId {
  return Crypto.randomUUID();
}
