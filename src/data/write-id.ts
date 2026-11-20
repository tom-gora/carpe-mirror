import * as Crypto from 'expo-crypto';

export type WriteId = string;

export function newWriteId(): WriteId {
  return Crypto.randomUUID();
}
