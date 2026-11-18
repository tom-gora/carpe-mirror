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
import { isOwnPoke, sync as runSync } from '@/data/sync';
import { scheduleCleanup } from '@/sync/cleanup';

type SyncContextValue = {
  /** Runs a sync pass now. Safe to call at any time. */
  syncNow: () => void;
  /** Called after a sync pass that changed something. */
  onChanged: (listener: () => void) => () => void;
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

  const notify = useCallback(() => {
    for (const listener of listenersRef.current) {
      listener();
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
      // so there is nothing to fetch for it.
      () => {
        if (isOwnPoke()) {
          debug('sync', 'poke was our own write, ignoring');
          return;
        }
        debug('sync', 'trigger: server says notes changed');
        syncNowRef.current();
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
    };
  }, [notify]);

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

  return (
    <SyncContext.Provider value={{ syncNow, onChanged }}>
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
  };
}
