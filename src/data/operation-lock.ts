/**
 * The operation lock.
 *
 * Cleanup and note synchronisation must not run at the same time on one
 * device, so both go through here. The work is queued on a promise chain:
 * each caller waits for the one before it.
 *
 * A caller that arrives while another is running waits its turn. It does not
 * fail — the cleanup timer fires every minute and a sync can easily be running
 * at that moment, and refusing the cleanup would only leave the work undone.
 *
 * The lock is NOT reentrant. A caller that is *inside* a locked section must
 * call the underlying work directly — taking the lock again would make each
 * wait for the other, and hang. The section is given a token, and taking the
 * lock with a token that is already held turns that mistake into an error
 * instead of a silent freeze.
 */

let tail: Promise<void> = Promise.resolve();

/** The token of the section currently running, if any. */
let heldToken: symbol | null = null;

/**
 * A token identifying the locked section a caller is inside.
 *
 * A caller inside a section passes this token back when it takes the lock
 * again, and is rejected rather than deadlocking. A caller from outside passes
 * nothing and simply waits its turn.
 */
export type LockToken = symbol;

/**
 * Serializes cleanup and sync work on this device.
 *
 * The work is called with a token that identifies its own locked section.
 */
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
