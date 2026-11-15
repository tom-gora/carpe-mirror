import { Appearance, useColorScheme } from 'react-native';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import {
  getThemePreferenceSync,
  setThemePreference,
  type ThemePreference,
} from '@/data/settings';

type ThemeContextValue = {
  /** What the user chose: 'dark', 'light' or 'auto'. */
  preference: ThemePreference;
  /** What is actually displayed right now: 'dark' or 'light'. */
  scheme: 'dark' | 'light';
  setPreference: (preference: ThemePreference) => void;
  /** Flips between dark and light, resolving 'auto' against the current scheme. */
  toggle: () => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  // Read synchronously and apply the override during initialisation, so the
  // very first frame already uses the right colours — no light flash on a cold
  // start with a stored 'dark' preference.
  const [preference, setPreferenceState] = useState<ThemePreference>(() => {
    const stored = getThemePreferenceSync();
    Appearance.setColorScheme(stored === 'auto' ? 'auto' : stored);
    return stored;
  });

  // React Native's own hook already follows Appearance overrides, so it is the
  // single source of truth for the *effective* scheme. The context only adds
  // the stored preference on top of it.
  const effective = useColorScheme();
  const scheme: 'dark' | 'light' = effective === 'dark' ? 'dark' : 'light';

  // Keep the platform in step with later changes. 'auto' hands control back to
  // the system.
  useEffect(() => {
    Appearance.setColorScheme(preference === 'auto' ? 'auto' : preference);
  }, [preference]);

  const setPreference = useCallback((next: ThemePreference) => {
    setPreferenceState(next);
    // Persist in the background; a failure here is not worth interrupting the
    // user over.
    setThemePreference(next).catch(() => {});
  }, []);

  const toggle = useCallback(() => {
    setPreference(scheme === 'dark' ? 'light' : 'dark');
  }, [scheme, setPreference]);

  const value = useMemo(
    () => ({ preference, scheme, setPreference, toggle }),
    [preference, scheme, setPreference, toggle]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useThemeContext(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (!value) {
    throw new Error('useThemeContext must be used inside a ThemeProvider');
  }
  return value;
}
