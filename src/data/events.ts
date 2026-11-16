import { debug } from '@/data/debug';
import { eventsUrl } from '@/data/remote';

/**
 * The reconnect delays, in milliseconds.
 *
 * The first few are quick because the common case is the server restarting
 * during development, and we want to notice within seconds. After that we
 * settle into a slow idle retry: the WebSocket is only a push channel, not
 * the sync mechanism itself, so a long offline spell is not a correctness
 * problem — it just means changes made elsewhere are noticed a bit later.
 */
const RECONNECT_DELAYS = [
  1_000,
  2_000,
  4_000,
  8_000,
  16_000,
  30_000,
  180_000,
] as const;

/** How long to wait for `onopen` before giving up on a connection attempt. */
const CONNECT_TIMEOUT_MS = 10_000;

/** The event the server sends when the notes have changed. */
const EVENT_DATA_CHANGED = 'data_changed';

type EventHandler = () => void;

export type EventsClient = {
  /** Starts connecting, and keeps reconnecting until stopped. */
  start: () => void;
  /** Stops connecting and closes the current socket. */
  stop: () => void;
};
/**
 * Opens the server's event stream.
 *
 * `onConnected` fires when the socket opens — including after a reconnect,
 * which is the moment to catch up on anything missed while disconnected.
 *
 * `onPoke` fires when the server says the notes changed.
 *
 * This is a thin wrapper over React Native's built-in `WebSocket`. There is
 * no Expo-recommended WebSocket package, and the built-in is a stable,
 * documented RN global, so there is nothing to install.
 *
 * Two quirks of the built-in are handled here:
 *
 *  - React Native 0.88 can deliver an `onmessage` that arrives after
 *    `close()` was called. A `closed` flag makes us ignore those.
 *  - There is no connect timeout on iOS, so a blackholed host can leave the
 *    socket in CONNECTING forever. The watchdog closes it and retries.
 */
export function createEventsClient(
  onConnected: EventHandler,
  onPoke: EventHandler
): EventsClient {
  let socket: WebSocket | null = null;
  let stopped = true;
  let closed = true;
  let attempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let connectTimer: ReturnType<typeof setTimeout> | null = null;

  const clearTimers = () => {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (connectTimer !== null) {
      clearTimeout(connectTimer);
      connectTimer = null;
    }
  };

  const scheduleReconnect = () => {
    if (stopped) return;

    const delay =
      RECONNECT_DELAYS[Math.min(attempt, RECONNECT_DELAYS.length - 1)];
    attempt += 1;

    debug.logValues('ws', 'reconnecting in', { delayMs: delay });
    reconnectTimer = setTimeout(connect, delay);
  };

  const connect = () => {
    if (stopped) return;

    const url = eventsUrl();
    if (!url) {
      debug.log('ws', 'no server url, not connecting');
      return;
    }

    closed = false;

    try {
      socket = new WebSocket(url);
    } catch (error) {
      debug.logValues('ws', 'could not open socket', { error: String(error) });
      scheduleReconnect();
      return;
    }

    connectTimer = setTimeout(() => {
      if (socket && socket.readyState !== 1) {
        debug.logValues('ws', 'connect timed out', {
          readyState: socket.readyState,
        });
        socket.close();
      }
    }, CONNECT_TIMEOUT_MS);

    socket.onopen = () => {
      clearTimers();
      attempt = 0;
      debug.log('ws', 'connected');
      // A fresh connection — including a reconnect — is the moment to catch
      // up on anything that changed while we were not listening.
      onConnected();
    };

    socket.onmessage = (event) => {
      // Ignore anything that arrives after we closed the socket.
      if (closed) return;

      try {
        const payload = JSON.parse(String(event.data)) as { type?: string };
        if (payload.type === EVENT_DATA_CHANGED) {
          debug.log('ws', 'data changed');
          onPoke();
        }
      } catch (error) {
        debug.logValues('ws', 'bad message', { error: String(error) });
      }
    };

    socket.onerror = () => {
      // The error event carries nothing useful across platforms. The close
      // event that follows is what we actually act on.
      debug.log('ws', 'error');
    };

    socket.onclose = () => {
      clearTimers();
      closed = true;
      socket = null;
      if (!stopped) {
        debug.log('ws', 'closed, will reconnect');
        scheduleReconnect();
      }
    };
  };

  return {
    start() {
      if (!stopped) return;
      stopped = false;
      attempt = 0;
      connect();
    },
    stop() {
      stopped = true;
      clearTimers();
      closed = true;
      if (socket) {
        try {
          socket.close();
        } catch {
          // Closing an already-dead socket is not worth reporting.
        }
        socket = null;
      }
    },
  };
}
