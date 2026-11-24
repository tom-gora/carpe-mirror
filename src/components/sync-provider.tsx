import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  type ReactNode,
} from "react";
import { AppState } from "react-native";

// simple logger for all custom logic without filtering logcat
import { debug } from "@/log/debug";
import { createEventsClient } from "@/remote/events";
import { isOwnNoteEvent, isOwnSettingsEvent } from "@/remote/skip-own";
import {
  setCleanupSettings,
  type CleanupSettings,
} from "@/remote/synced-settings";
import { checkDayList, sync as runSync } from "@/remote/engine";
import { scheduleCleanup } from "@/remote/cleanup";

type SyncContextValue = {
  syncNow: () => void;
  onChanged: (listener: () => void) => () => void;
  onSettingsChanged: (
    listener: (settings: CleanupSettings) => void,
  ) => () => void;
  /** Read screen sets this while focused; gates the day-list check. */
  setWantsDayCheck: (wants: boolean) => void;
  /** Pulls the whole history when the local day list lags the server's. */
  checkDayList: () => void;
};

const SyncContext = createContext<SyncContextValue | null>(null);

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

  // Debounced day-list check: a burst of N broadcasts triggers one full pull,
  // not N.
  const dayCheckTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const stopCleanup = scheduleCleanup(notify);
    return stopCleanup;
  }, [notify]);

  useEffect(() => {
    const events = createEventsClient(
      () => {
        debug("sync", "trigger: websocket connected");
        syncNowRef.current();
      },
      (writeId: string) => {
        if (isOwnNoteEvent(writeId)) {
          debug("sync", "poke was our own write, ignoring");
          return;
        }
        debug("sync", "trigger: server says notes changed");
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
      // Settings events must NOT trigger a sync — a sync runs cleanup, and
      // touching the slider must never trigger a sweep.
      (settings: CleanupSettings, writeId: string) => {
        if (isOwnSettingsEvent(writeId)) {
          debug("sync", "settings change was our own write, ignoring");
          return;
        }

        debug("sync", "trigger: server says settings changed", settings);
        void setCleanupSettings(settings).then(() => {
          notifySettings(settings);
        });
      },
    );

    events.start();

    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        debug("sync", "trigger: app foregrounded");
        // sync() runs cleanup before pulling, so a cleanup that came due
        // while backgrounded is handled in the same pass.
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

  // App start: full sweep to repopulate the cache from the server.
  useEffect(() => {
    debug("sync", "trigger: app start");
    void runSync("all").then((result) => {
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

/** Returns no-ops outside a SyncProvider, so a screen can call it without caring whether the provider is mounted. */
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
