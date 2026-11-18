/**
 * The operation lock.
 *
 * Cleanup and note synchronisation must not run at the same time on one
 * device, so both go through here. The work is queued on a promise chain:
 * each caller waits for the one before it.
 *
 * The lock is NOT reentrant. A caller that already holds it must call the
 * underlying work directly — taking the lock twice would make each wait for
 * the other, and hang. The guard below turns that mistake into an error
 * instead of a silent freeze.
 */

let tail: Promise<void> = Promise.resolve();
let held = false;

/** Serializes cleanup and sync work on this device. */
export function withOperationLock<T>(work: () => Promise<T>): Promise<T> {
  if (held) {
    return Promise.reject(
      new Error('operation lock is not reentrant — call the work directly'),
    );
  }

  const result = tail.then(async () => {
    held = true;
    try {
      return await work();
    } finally {
      held = false;
    }
  });

  tail = result.then(
    () => undefined,
    () => undefined,
  );

  return result;
}
