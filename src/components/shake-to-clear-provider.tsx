import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import { getShakeToClear, setShakeToClear } from '@/data/settings';

type ShakeToClearValue = {
  shakeToClear: boolean;
  setShakeToClear: (enabled: boolean) => Promise<void>;
};

const ShakeToClearContext = createContext<ShakeToClearValue | null>(null);

export function ShakeToClearProvider({ children }: { children: ReactNode }) {
  const [shakeToClear, setState] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void getShakeToClear().then((stored) => {
      if (!cancelled) setState(stored);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const set = useCallback(async (enabled: boolean) => {
    setState(enabled);
    await setShakeToClear(enabled);
  }, []);

  const value = useMemo<ShakeToClearValue>(
    () => ({ shakeToClear, setShakeToClear: set }),
    [shakeToClear, set],
  );

  return (
    <ShakeToClearContext.Provider value={value}>
      {children}
    </ShakeToClearContext.Provider>
  );
}

export function useShakeToClear(): ShakeToClearValue {
  const ctx = useContext(ShakeToClearContext);
  if (ctx) return ctx;
  return { shakeToClear: false, setShakeToClear: async () => {} };
}
