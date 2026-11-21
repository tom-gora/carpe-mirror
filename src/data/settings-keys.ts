// The local `settings` table keys. Lives in its own module so the DB
// init and the settings module can share them without importing each
// other.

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

export const NOTES_REVISION_KEY = 'notes.revision';

/** The server URL this client talks to, overriding the baked-in default. */
export const SERVER_URL_KEY = 'server.url';

/** Whether shaking the device clears the composer input on the Write screen. */
export const SHAKE_TO_CLEAR_KEY = 'shakeToClear';

/** Whether the speech-to-note recorder is shown on the Write screen. */
export const SPEECH_TO_NOTE_KEY = 'speechToNote';
