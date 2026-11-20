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
  syncNow: () => void;
  onChanged: (listener: () => void) => () => void;
  onSettingsChanged: (
    listener: (settings: CleanupSettings) => void
  ) => () => void;
  /** Read screen sets this while focused; it gates the day-list check. */
  setWantsDayCheck: (wants: boolean) => void;
  /** Pulls the whole history when the local day list lags the server's. */
  checkDayList: () => void;
};

const SyncContext = createContext<SyncContextValue | null>(null);

/**
 * Sync triggers: app start, foreground, post-add, WebSocket data_changed,
 * WebSocket connect/reconnect. No polling — the socket is the push channel,
 * the other triggers cover the cases where it is not connected.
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

  // Mirror the latest syncNow so the WebSocket callback can read it without
  // re-creating the socket on every render.
  const syncNowRef = useRef(syncNow);
  useEffect(() => {
    syncNowRef.current = syncNow;
  }, [syncNow]);

  // Read screen flips this while focused; the WebSocket callback reads it
  // without re-subscribing.
  const dayCheckWantedRef = useRef(false);

  // Debounced day-list check. The server broadcasts once per structural
  // change, so a seed that posts a hundred notes fires a hundred broadcasts
  // in a few seconds; running the check on each one would do a hundred full
  // pulls. Each new broadcast resets the timer; the check runs once 500 ms
  // after the last one.
  const dayCheckTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const stopCleanup = scheduleCleanup(notify);
    return stopCleanup;
  }, [notify]);

  useEffect(() => {
    const events = createEventsClient(
      () => {
        debug('sync', 'trigger: websocket connected');
        syncNowRef.current();
      },
      (writeId: string) => {
        if (isOwnNoteEvent(writeId)) {
          debug('sync', 'poke was our own write, ignoring');
          return;
        }
        debug('sync', 'trigger: server says notes changed');
        syncNowRef.current();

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
      // The settings event must NOT trigger a sync: a sync runs the
      // cleanup, and touching the slider must never trigger a sweep. The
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
        // sync() runs cleanup before pulling, so a cleanup that came due
        // while backgrounded is handled without a second pass.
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

  // App start: one full sweep so the local cache matches the server's
  // replica — fills in days after a reinstall or wipe.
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
