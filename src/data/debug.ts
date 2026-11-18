/**
 * Logging for the app side.
 *
 * Everything is gated behind EXPO_PUBLIC_DEBUG=1. The flag is inlined at
 * bundle time, so it is on or off for the whole session — `just app-dev
 * --debug` starts the environment with it on, without it starts with it off.
 */

const enabled = process.env.EXPO_PUBLIC_DEBUG === '1';

/** Whether logging is on. */
export const debugEnabled = enabled;

/**
 * Writes a line to the console.
 *
 * @param area  A short tag for the subsystem, e.g. 'sync' or 'cleanup'.
 * @param message What happened.
 * @param values Optional key/value pairs appended to the line.
 */
export function debug(
  area: string,
  message: string,
  values?: Record<string, unknown>,
): void {
  if (!enabled) return;

  const detail = values
    ? Object.entries(values)
        .map(([key, value]) => `${key}=${String(value)}`)
        .join(' ')
    : '';

  console.log(`[${area}] ${message}${detail ? ` ${detail}` : ''}`);
}
