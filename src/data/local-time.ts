/**
 * The device's local calendar.
 *
 * "Today" and "the current timezone" belong to the device, not to the
 * server. The server slices by numeric bounds the client gives it; the
 * client decides what those bounds mean.
 */

/** The local date of a moment, as YYYY-MM-DD. */
export function localDate(now: Date): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** The device's current timezone. */
export function localZone(now: Date): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return 'unknown';
  }
}
