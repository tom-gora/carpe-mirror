// Cleanup and sync must not run at the same time on one device, so both
// go through here. Work is queued on a promise chain — a caller arriving
// while another is running waits its turn. (Refusing it would leave work
// undone; an unhandled rejection becomes Expo's red error screen.)
//
// Not reentrant: a caller inside a locked section calling back into the
// lock would deadlock. The token the section is given turns that mistake
// into an error instead of a silent freeze.

let tail: Promise<void> = Promise.resolve();

let heldToken: symbol | null = null;

export type LockToken = symbol;

export function withOperationLock<T>(
  work: (token: LockToken) => Promise<T>,
  token?: LockToken,
): Promise<T> {
  // Only a caller that is inside the section that is currently running is
  // reentrant. A caller from outside queues, no matter how busy the lock is.
  if (token !== undefined && token === heldToken) {
    return Promise.reject(
      new Error('operation lock is not reentrant — call the work directly'),
    );
  }

  const result = tail.then(async () => {
    const own = Symbol('operation-lock');
    heldToken = own;
    try {
      return await work(own);
    } finally {
      if (heldToken === own) heldToken = null;
    }
  });

  tail = result.then(
    () => undefined,
    () => undefined,
  );

  return result;
}
