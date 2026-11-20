import { debug, debugEnabled } from '@/data/debug';
import { localDate, localZone } from '@/data/local-time';
import { deleteMarkedBefore, markNotesOlderThan } from '@/data/notes';
import { withOperationLock } from '@/data/operation-lock';
import {
  getCleanupLastRunDate,
  getCleanupLastRunZone,
  getCleanupSettings,
  setCleanupLastRunDate,
  setCleanupLastRunZone,
} from '@/data/settings';

export const CLEANUP_SETTLE_MS = 500;

/**
 * How often the app checks whether cleanup is due.
 *
 * The check is cheap — it reads the last-run date and compares it to today.
 * A short interval means a cleanup that came due while the app was in the
 * background runs shortly after it comes back, instead of waiting for the
 * next midnight.
 */
export const CLEANUP_CHECK_INTERVAL_MS = 60_000;

export type CleanupResult = {
  ran: boolean;
  changed: boolean;
  marked: number;
  removed: number;
};

/** Local midnight before the given number of days. */
export function localCutoff(now: Date, days: number): number {
  return new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - days,
  ).getTime();
}

/** Local midnight before today, used to remove the previous day's batch. */
export function localPreviousMidnight(now: Date): number {
  return new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - 1,
  ).getTime();
}

/**
 * Whether cleanup is due on this device.
 *
 * The cleanup runs once per local calendar day. The recorded day says which
 * day that was, and it only means something in the timezone it was recorded
 * in: if the device travelled to another zone, its idea of "today" changed
 * and the old record cannot be compared.
 *
 * Under the debug flag the recorded day is ignored entirely, so a run is
 * never blocked by residue from clock juggling during manual testing.
 */
export async function isCleanupDue(now: Date = new Date()): Promise<boolean> {
  const lastRun = await getCleanupLastRunDate();
  const lastZone = await getCleanupLastRunZone();
  const today = localDate(now);
  const zone = localZone(now);

  debug('cleanup', 'due check', { lastRun, lastZone, today, zone });

  if (debugEnabled) {
    debug('cleanup', 'test mode: always due');
    return true;
  }

  // No recorded run means the cycle has not started. The database is seeded
  // with today's date when it is created, so this only happens if the row
  // went missing — and then the right answer is still "not due": the next
  // sweep belongs to the next midnight, not to this moment.
  if (!lastRun) {
    debug('cleanup', 'no recorded run, not due');
    return false;
  }

  if (lastZone !== zone) return true;

  return lastRun !== today;
}

async function cleanupNow(now: Date): Promise<CleanupResult> {
  const settings = await getCleanupSettings();
  const today = localDate(now);

  debug('cleanup', 'running', {
    today,
    zone: localZone(now),
    enabled: settings.cleanupEnabled,
    intervalDays: settings.cleanupIntervalDays,
    cutoff: new Date(localCutoff(now, settings.cleanupIntervalDays)).toISOString(),
  });

  let marked = 0;
  let removed = 0;

  if (settings.cleanupEnabled) {
    marked = await markNotesOlderThan(
      localCutoff(now, settings.cleanupIntervalDays),
    );
  }

  removed = await deleteMarkedBefore(localPreviousMidnight(now));
  await setCleanupLastRunDate(today);
  await setCleanupLastRunZone(localZone(now));

  debug('cleanup', 'finished', { marked, removed });
  return { ran: true, changed: marked > 0 || removed > 0, marked, removed };
}

/**
 * Performs the cleanup work if it is due.
 *
 * This does not take the operation lock. It is called both from the locked
 * cleanup path and from inside a locked sync, and taking the lock twice
 * would deadlock.
 */
export async function performCleanup(
  now: Date = new Date(),
): Promise<CleanupResult> {
  if (!(await isCleanupDue(now))) {
    debug('cleanup', 'not due');
    return { ran: false, changed: false, marked: 0, removed: 0 };
  }

  const result = await cleanupNow(now);

  await new Promise((resolve) => setTimeout(resolve, CLEANUP_SETTLE_MS));

  return result;
}

/**
 * Runs cleanup under the operation lock, so it cannot overlap a sync.
 *
 * Never call this from inside a locked section.
 */
export async function runCleanupWithLock(
  now: Date = new Date(),
): Promise<CleanupResult> {
  return withOperationLock(() => performCleanup(now));
}

/**
 * Checks for a due cleanup every minute while the app is running.
 *
 * The check is driven by a short interval rather than a timer aimed at the
 * next midnight, because the app may be mounted mid-day, backgrounded, or
 * moved to another timezone. A short interval catches all of those.
 */
export function scheduleCleanup(onChanged?: () => void): () => void {
  const timer = setInterval(() => {
    // The failure is caught on purpose. A rejection that is not handled
    // becomes an unhandled promise rejection, which Expo turns into its red
    // error screen — and that screen swallows every touch, freezing the app.
    // A cleanup that fails is a cleanup that did not happen; the next tick
    // tries again.
    void runCleanupWithLock()
      .then((result) => {
        if (result.changed) onChanged?.();
      })
      .catch((error) => {
        debug('cleanup', 'cleanup failed', { error: String(error) });
      });
  }, CLEANUP_CHECK_INTERVAL_MS);

  debug('cleanup', `scheduler started, checking every ${CLEANUP_CHECK_INTERVAL_MS}ms`);

  return () => clearInterval(timer);
}
