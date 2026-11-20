import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';

import { debug } from '@/data/debug';
import { createEventsClient } from '@/data/events';
import { isOwnNoteEvent, isOwnSettingsEvent } from '@/data/own-poke';
import { setCleanupSettings, type CleanupSettings } from '@/data/settings';
import {
  checkDayList,
  sync as runSync,
} from '@/data/sync';
import { scheduleCleanup } from '@/sync/cleanup';

type SyncContextValue = {
  /** Runs a sync pass now. Safe to call at any time. */
  syncNow: () => void;
  /** Called after a sync pass that changed something. */
  onChanged: (listener: () => void) => () => void;
  /** Called when the shared settings change on the server. */
  onSettingsChanged: (
    listener: (settings: CleanupSettings) => void
  ) => () => void;
  /**
   * Says whether the day list should be kept up to date.
   *
   * The Read screen sets this while it is focused. It is what makes a pull
   * notice that the server has days this client has never seen.
   */
  setWantsDayCheck: (wants: boolean) => void;
  /**
   * Brings the local day list in line with the server's.
   *
   * Cheap when the two already agree, and pulls the whole history when they
   * do not.
   */
  checkDayList: () => void;
};

const SyncContext = createContext<SyncContextValue | null>(null);

/**
 * Owns the connection to the server and the sync triggers.
 *
 * Sync happens on four occasions:
 *
 *  - the app comes to the foreground
 *  - the server says the notes changed (over the WebSocket)
 *  - the WebSocket reconnects
 *  - the user adds a note (the Home screen calls `syncNow`)
 *
 * There is no polling timer. The WebSocket is the push channel; the other
 * triggers cover the cases where it is not connected.
 */
export function SyncProvider({ children }: { children: ReactNode }) {
  const listenersRef = useRef(new Set<() => void>());
  const settingsListenersRef = useRef(
    new Set<(settings: CleanupSettings) => void>(),
  );

  const notify = useCallback(() => {
    for (const listener of listenersRef.current) {
      listener();
    }
  }, []);

  const notifySettings = useCallback((settings: CleanupSettings) => {
    for (const listener of settingsListenersRef.current) {
      listener(settings);
    }
  }, []);

  const syncNow = useCallback(() => {
    void runSync().then((result) => {
      if (result.changed) {
        notify();
      }
    });
  }, [notify]);

  // Keep the latest syncNow reachable from the WebSocket callback without
  // re-creating the socket on every render.
  const syncNowRef = useRef(syncNow);
  useEffect(() => {
    syncNowRef.current = syncNow;
  }, [syncNow]);

  // Whether anything wants the day list kept up to date. Mirrored here so the
  // WebSocket callback can read it without re-subscribing.
  const dayCheckWantedRef = useRef(false);

  // The pending day-list check, if a broadcast has armed one.
  //
  // The server broadcasts once per structural change, so a seed that posts a
  // hundred notes fires a hundred broadcasts in a few seconds. Running the
  // check on every one would do a hundred full pulls of the history. The
  // debounce collapses the storm: each new broadcast resets the timer, and
  // the check only runs once the server has been quiet for the window.
  //
  // 500 ms is invisible to the user — a day that just appeared on the wheel
  // is something they did not know to look for yet — and it is comfortably
  // longer than a typical burst of seed posts, so one quiet period ends the
  // storm.
  const dayCheckTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const stopCleanup = scheduleCleanup(notify);
    return stopCleanup;
  }, [notify]);

  useEffect(() => {
    const events = createEventsClient(
      // Connected or reconnected: catch up on anything we missed.
      () => {
        debug('sync', 'trigger: websocket connected');
        syncNowRef.current();
      },
      // The server says the notes changed. Our own write is not news to us,
      // so there is nothing to fetch for it. The write id says exactly
      // whether the event was ours — a clock would only guess, and a wrong
      // guess means a missed change.
      (writeId: string) => {
        if (isOwnNoteEvent(writeId)) {
          debug('sync', 'poke was our own write, ignoring');
          return;
        }
        debug('sync', 'trigger: server says notes changed');
        syncNowRef.current();

        // The notes that changed may be on a day this client has never seen.
        // The day list only matters to the Read screen, so the check only
        // runs while that screen is focused — and only after the broadcast
        // storm has settled, so a hundred writes trigger one full pull, not
        // a hundred.
        if (dayCheckWantedRef.current) {
          if (dayCheckTimerRef.current !== null) {
            clearTimeout(dayCheckTimerRef.current);
          }
          dayCheckTimerRef.current = setTimeout(() => {
            dayCheckTimerRef.current = null;
            void checkDayList().then((result) => {
              if (result?.changed) notify();
            });
          }, 500);
        }
      },
      // The server says the shared settings changed. The new values come
      // with the event, so they are applied straight away.
      //
      // This deliberately does NOT run a note sync. A note sync runs the
      // cleanup, and a settings change must never trigger a sweep — the
      // sweep belongs to the schedule, not to the settings screen.
      (settings: CleanupSettings, writeId: string) => {
        if (isOwnSettingsEvent(writeId)) {
          debug('sync', 'settings change was our own write, ignoring');
          return;
        }

        debug('sync', 'trigger: server says settings changed', settings);
        void setCleanupSettings(settings).then(() => {
          notifySettings(settings);
        });
      }
    );

    events.start();

    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        debug('sync', 'trigger: app foregrounded');
        // The sync runs cleanup inside the lock before it pulls, so a
        // cleanup that came due while the app was in the background is
        // handled here without a second pass.
        syncNowRef.current();
      }
    });

    return () => {
      subscription.remove();
      events.stop();
      if (dayCheckTimerRef.current !== null) {
        clearTimeout(dayCheckTimerRef.current);
        dayCheckTimerRef.current = null;
      }
    };
  }, [notify, notifySettings]);

  /**
   * One sweep on app start: pull everything the server has.
   *
   * The local database is the app's state — the server is the durable replica
   * of it. A sweep makes sure the two agree, which is what fills in the list
   * of days after a reinstall or a wipe. Every other trigger only touches
   * today, because today is the only day that can still change.
   */
  useEffect(() => {
    debug('sync', 'trigger: app start');
    void runSync('all').then((result) => {
      if (result.changed) {
        notify();
      }
    });
  }, [notify]);

  const onChanged = useCallback((listener: () => void) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const onSettingsChanged = useCallback(
    (listener: (settings: CleanupSettings) => void) => {
      settingsListenersRef.current.add(listener);
      return () => {
        settingsListenersRef.current.delete(listener);
      };
    },
    [],
  );

  const setWantsDayCheckNow = useCallback((wants: boolean) => {
    dayCheckWantedRef.current = wants;
  }, []);

  const checkDayListNow = useCallback(() => {
    void checkDayList().then((result) => {
      if (result?.changed) notify();
    });
  }, [notify]);

  return (
    <SyncContext.Provider
      value={{
        syncNow,
        onChanged,
        onSettingsChanged,
        setWantsDayCheck: setWantsDayCheckNow,
        checkDayList: checkDayListNow,
      }}
    >
      {children}
    </SyncContext.Provider>
  );
}

/**
 * Gives access to the sync controls.
 *
 * Outside a SyncProvider this returns no-ops, so a screen can call it
 * without caring whether the provider is mounted.
 */
export function useSync(): SyncContextValue {
  const context = useContext(SyncContext);
  if (context) return context;

  return {
    syncNow: () => {},
    onChanged: () => () => {},
    onSettingsChanged: () => () => {},
    setWantsDayCheck: () => {},
    checkDayList: () => {},
  };
}
