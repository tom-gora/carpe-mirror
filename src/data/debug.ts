/**
 * Debug logging for the app side.
 *
 * When disabled (the default) every call is a no-op — no output, no cost.
 * When enabled, messages are written with console.log, which Expo relays to
 * the Metro terminal, where the dev orchestrator tags them with `[app]`.
 *
 * The flag is read from EXPO_PUBLIC_DEBUG, which Expo inlines at bundle
 * time. Changing it therefore needs a Metro restart, not just a reload.
 */

const enabled = process.env.EXPO_PUBLIC_DEBUG === '1';

export const debug = {
  enabled,

  /**
   * Logs a debug event.
   *
   * @param area  A short tag for the subsystem, e.g. 'sync' or 'ws'.
   * @param message What happened.
   */
  log(area: string, message: string) {
    if (!enabled) return;
    console.log(`[${area}] ${message}`);
  },

  /**
   * Logs a debug event with extra values, e.g. counts or ids.
   */
  logValues(area: string, message: string, values: Record<string, unknown>) {
    if (!enabled) return;
    const detail = Object.entries(values)
      .map(([key, value]) => `${key}=${String(value)}`)
      .join(' ');
    console.log(`[${area}] ${message}${detail ? ` (${detail})` : ''}`);
  },
};
