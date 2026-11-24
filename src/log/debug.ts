// simple logger for all custom logic to see what happens
// in the terminal where emu+expo+metro runs without having to filter logcat
//
// behind EXPO_PUBLIC_DEBUG=1

const enabled = process.env.EXPO_PUBLIC_DEBUG === "1";

export const debugEnabled = enabled;

export function debug(
  area: string,
  message: string,
  values?: Record<string, unknown>,
): void {
  if (!enabled) return;

  // if valid data deconstruct hte object and stringify for stdout
  const detail = values
    ? Object.entries(values)
        .map(([key, value]) => `${key}=${String(value)}`)
        .join(" ")
    : "";

  console.log(`[${area}] ${message}${detail ? ` ${detail}` : ""}`);
}
