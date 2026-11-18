/**
 * The keys used in the local `settings` table.
 *
 * They live in their own module so that the database module, which writes
 * some of them at creation time, and the settings module, which reads and
 * writes the rest, can share them without importing each other.
 */

/** The theme preference. */
export const THEME_KEY = 'theme';

/** Whether the daily cleanup is enabled. Cached from the server. */
export const CLEANUP_ENABLED_KEY = 'cleanup.enabled';

/** The cleanup interval in days. Cached from the server. */
export const CLEANUP_INTERVAL_KEY = 'cleanup.intervalDays';

/** The local date on which this device last ran cleanup, as YYYY-MM-DD. */
export const CLEANUP_LAST_RUN_KEY = 'cleanup.lastRunDate';

/** The timezone the last cleanup run was recorded in. */
export const CLEANUP_LAST_ZONE_KEY = 'cleanup.lastRunZone';
