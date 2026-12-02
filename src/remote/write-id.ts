// super thin wrapper around expo-crypto that gives sync pushes unique uuid
// so when the server broadcasting data meant to reach all clients the client
// that just pushed it can ignore it. applies to whether settings or notes
import * as Crypto from "expo-crypto";

export type WriteId = string;

export function newWriteId(): WriteId {
  return Crypto.randomUUID();
}
