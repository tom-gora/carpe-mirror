// CONCEPT:
// Web socket permanent connection is established to be able to immediately signal
// the clients by the server they ought to do something (new notes coming so do a sync event)
// or cleanup settings have changed so all clients should follow to not desync their local db by deleting
// incorrect range of days worth of notes
//
// simple logger for all custom logic without filtering logcat
import { debug } from "@/log/debug";
// TODO: comments
import { eventsUrl } from "@/remote/rest";
import type { CleanupSettings } from "@/remote/cleanup-sync";

// quick retries at first (ie server restart during dev)
// settles into a slow once every 3 mins.
// as above: ws line is only for pushing notifications down to clients
// if offline then ok, fine to do quite sparce retries
const RECONNECT_DELAYS = [
  1000, 2000, 4000, 8000, 16000, 30000, 180000,
] as const;

// web socket connection timeout
const CONNECT_TIMEOUT_MS = 10000;

const EVENT_DATA_CHANGED = "data_changed";
const EVENT_SETTINGS_CHANGED = "settings_changed";
const MSG = {
  BAD_MSG: "bad message",
  ERR: "error",
  CLOSED: "closed, will reconnect",
  NO_SRV: "no server url, not connecting",
  RECONNECTING: "reconnecting in",
  SOCK_FAIL: "could not open socket",
  TIMED_OUT: "connect timed out",
  CONNECTED: "connected",
};

// callbacks types definitions
type EventHandler = () => void;
type SkipOwnHandler = (writeId: string) => void;
type SettingsHandler = (settings: CleanupSettings, writeId: string) => void;

export type EventsClient = {
  start: () => void;
  stop: () => void;
};

// returns client object exposing start and stop functions
// for the ws link. starts creates and handles events,
// stop tears things down
export function createEventsClient(
  onConnected: EventHandler,
  onSkipOwnFilter: SkipOwnHandler,
  onSettingsChanged: SettingsHandler,
): EventsClient {
  //control bools, counters, timers...
  let socket: WebSocket | null = null;
  let stopped = true;
  let closed = true;
  let attempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let connectTimer: ReturnType<typeof setTimeout> | null = null;

  // clear both timets in one call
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

  // wrapper to spread reconnection attempts
  const scheduleReconnect = () => {
    if (stopped) return;

    // iterate to re-attempt at longer and longer delays
    const delay =
      RECONNECT_DELAYS[Math.min(attempt, RECONNECT_DELAYS.length - 1)];
    attempt += 1;

    debug("ws", MSG.RECONNECTING, { delayMs: delay });
    reconnectTimer = setTimeout(connect, delay);
  };

  const connect = () => {
    if (stopped) return;

    void (async () => {
      // must have received valid url from formatter
      const url = await eventsUrl();
      if (!url) {
        debug("ws", MSG.NO_SRV);
        return;
      }
      if (stopped) return;

      closed = false;

      // try open, if failed try reconnecting as scheduled
      try {
        socket = new WebSocket(url);
      } catch (error) {
        debug("ws", MSG.SOCK_FAIL, { error: String(error) });
        scheduleReconnect();
        return;
      }

      // timeout if cannot complete and confirm ready connection
      connectTimer = setTimeout(() => {
        if (socket && socket.readyState !== 1) {
          debug("ws", MSG.TIMED_OUT, {
            readyState: socket.readyState,
          });
          socket.close();
        }
      }, CONNECT_TIMEOUT_MS);

      // on success tidy up and call the callback
      socket.onopen = () => {
        clearTimers();
        attempt = 0;
        debug("ws", MSG.CONNECTED);
        onConnected();
      };
      // handle incomming messages
      socket.onmessage = (event) => {
        if (closed) return;

        try {
          //  received json to object
          const payload = JSON.parse(String(event.data)) as {
            type?: string;
            settings?: CleanupSettings;
            writeId?: string;
          };

          // log type of received data and call the callbacks
          if (payload.type === EVENT_SETTINGS_CHANGED && payload.settings) {
            debug("ws", EVENT_SETTINGS_CHANGED, payload.settings);
            onSettingsChanged(payload.settings, payload.writeId ?? "");
            return;
          }

          if (payload.type === EVENT_DATA_CHANGED) {
            debug("ws", EVENT_DATA_CHANGED, { writeId: payload.writeId });
            onSkipOwnFilter(payload.writeId ?? "");
          }
        } catch (error) {
          // log if doesn't match expected string
          debug("ws", MSG.BAD_MSG, { error: String(error) });
        }
      };

      // log on any other general error
      socket.onerror = () => {
        debug("ws", MSG.ERR);
      };

      // teardown on closing connection, resume  reconnection attempts
      socket.onclose = () => {
        clearTimers();
        closed = true;
        socket = null;
        if (!stopped) {
          debug("ws", MSG.CLOSED);
          scheduleReconnect();
        }
      };
    })();
  };

  // and return a client object
  // that starts or stop the connection lifecycle
  // with exposed functions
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
          // nop if already dead
        }
        socket = null;
      }
    },
  };
}
