// Gated behind EXPO_PUBLIC_DEBUG=1; inlined at bundle time.

const enabled = process.env.EXPO_PUBLIC_DEBUG === '1';

/** Whether logging is on. */
export const debugEnabled = enabled;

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
