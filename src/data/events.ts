import { debug } from '@/data/debug';
import { eventsUrl } from '@/data/remote';
import type { CleanupSettings } from '@/data/settings';

// Quick retries at first (server restart during development); settles into
// a slow idle retry. The socket is only a push channel — a long offline
// spell is not a correctness problem.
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

/** The event the server sends when the shared settings have changed. */
const EVENT_SETTINGS_CHANGED = 'settings_changed';

type EventHandler = () => void;

type PokeHandler = (writeId: string) => void;

/** Called when the shared settings change on the server. */
type SettingsHandler = (settings: CleanupSettings, writeId: string) => void;

export type EventsClient = {
  /** Starts connecting, and keeps reconnecting until stopped. */
  start: () => void;
  /** Stops connecting and closes the current socket. */
  stop: () => void;
};

export function createEventsClient(
  onConnected: EventHandler,
  onPoke: PokeHandler,
  onSettingsChanged: SettingsHandler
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

    debug('ws', 'reconnecting in', { delayMs: delay });
    reconnectTimer = setTimeout(connect, delay);
  };

  const connect = () => {
    if (stopped) return;

    void (async () => {
      const url = await eventsUrl();
      if (!url) {
        debug('ws', 'no server url, not connecting');
        return;
      }
      if (stopped) return;

      closed = false;

      try {
        socket = new WebSocket(url);
      } catch (error) {
        debug('ws', 'could not open socket', { error: String(error) });
        scheduleReconnect();
        return;
      }

      connectTimer = setTimeout(() => {
        if (socket && socket.readyState !== 1) {
          debug('ws', 'connect timed out', {
            readyState: socket.readyState,
          });
          socket.close();
        }
      }, CONNECT_TIMEOUT_MS);

      socket.onopen = () => {
        clearTimers();
        attempt = 0;
        debug('ws', 'connected');
        onConnected();
      };

      socket.onmessage = (event) => {
        if (closed) return;

        try {
          const payload = JSON.parse(String(event.data)) as {
            type?: string;
            settings?: CleanupSettings;
            writeId?: string;
          };

          if (payload.type === EVENT_SETTINGS_CHANGED && payload.settings) {
            debug('ws', 'settings changed', payload.settings);
            onSettingsChanged(payload.settings, payload.writeId ?? '');
            return;
          }

          if (payload.type === EVENT_DATA_CHANGED) {
            debug('ws', 'data changed', { writeId: payload.writeId });
            onPoke(payload.writeId ?? '');
          }
        } catch (error) {
          debug('ws', 'bad message', { error: String(error) });
        }
      };

      socket.onerror = () => {
        debug('ws', 'error');
      };

      socket.onclose = () => {
        clearTimers();
        closed = true;
        socket = null;
        if (!stopped) {
          debug('ws', 'closed, will reconnect');
          scheduleReconnect();
        }
      };
    })();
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
