// Actual cleanup operations
//
// simple logger for all custom logic without filtering logcat
import { debug, debugEnabled } from "@/log/debug";
import { getDeviceLocalDate, getDeviceTimeZone } from "@/data/device-time";
import { deleteMarkedBefore, markNotesOlderThan } from "@/data/notes";
import { runAsyncWorkInSequence } from "@/remote/safe-scheduler";
import {
  getCleanupLastRunDate,
  getCleanupLastRunZone,
  setCleanupLastRunDate,
  setCleanupLastRunZone,
} from "@/data/settings";
import { getCleanupSettings } from "@/remote/cleanup-sync";

export const CLEANUP_SETTLE_MS = 500;

// Cheap check (last-run date vs today). Short interval so a cleanup that
// came due while backgrounded runs shortly after the app returns.
export const CLEANUP_CHECK_INTERVAL_MS = 60000;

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

export async function isCleanupDue(now: Date = new Date()): Promise<boolean> {
  const lastRun = await getCleanupLastRunDate();
  const lastZone = await getCleanupLastRunZone();
  const today = getDeviceLocalDate(now);
  const zone = getDeviceTimeZone();

  debug("cleanup", "due check", { lastRun, lastZone, today, zone });

  // if debug/testing run always instantly
  if (debugEnabled) {
    debug("cleanup", "test mode: always due");
    return true;
  }

  if (!lastRun) {
    debug("cleanup", "no recorded run, not due");
    return false;
  }

  // if zones changed re-run
  if (lastZone !== zone) return true;

  // if device been offline and last run stale
  // or midnight passed and today  is lastRun + 1
  // basically if not last run today it is due
  return lastRun !== today;
}

async function cleanupNow(now: Date): Promise<CleanupResult> {
  const settings = await getCleanupSettings();
  const today = getDeviceLocalDate(now);

  debug("cleanup", "running", {
    today,
    zone: getDeviceTimeZone(),
    enabled: settings.cleanupEnabled,
    intervalDays: settings.cleanupIntervalDays,
    cutoff: new Date(
      localCutoff(now, settings.cleanupIntervalDays),
    ).toISOString(),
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
  await setCleanupLastRunZone(getDeviceTimeZone());

  debug("cleanup", "finished", { marked, removed });
  return { ran: true, changed: marked > 0 || removed > 0, marked, removed };
}

export async function runCleanup(
  now: Date = new Date(),
): Promise<CleanupResult> {
  if (!(await isCleanupDue(now))) {
    debug("cleanup", "not due");
    return { ran: false, changed: false, marked: 0, removed: 0 };
  }

  const result = await cleanupNow(now);

  await new Promise((resolve) => setTimeout(resolve, CLEANUP_SETTLE_MS));

  return result;
}

export async function runCleanupWithLock(
  now: Date = new Date(),
): Promise<CleanupResult> {
  return runAsyncWorkInSequence(() => runCleanup(now));
}

export function scheduleCleanup(onChanged?: () => void): () => void {
  const timer = setInterval(() => {
    // Failure caught on purpose: an unhandled rejection becomes Expo's red
    // error screen, which swallows touch and freezes the app. A failed
    // cleanup is just a missed cleanup; the next tick tries again.
    void runCleanupWithLock()
      .then((result) => {
        if (result.changed) onChanged?.();
      })
      .catch((error) => {
        debug("cleanup", "cleanup failed", { error: String(error) });
      });
  }, CLEANUP_CHECK_INTERVAL_MS);

  debug(
    "cleanup",
    `scheduler started, checking every ${CLEANUP_CHECK_INTERVAL_MS}ms`,
  );

  return () => clearInterval(timer);
}
