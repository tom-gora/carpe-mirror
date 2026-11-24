import { Appearance, useColorScheme } from "react-native";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

import {
  getThemePreferenceSync,
  setThemePreference,
  type ThemePreference,
} from "@/data/settings";

type ThemeContextValue = {
  // what the user chose: 'dark', 'light' or 'auto'
  preference: ThemePreference;
  // what is actually displayed right now: 'dark' or 'light'
  scheme: "dark" | "light";
  setPreference: (preference: ThemePreference) => void;
  // flips between dark and light, resolving 'auto' against the current scheme
  toggle: () => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  // read sync and apply the override during init so the very first frame uses right colours
  // no light flash on cold start with a stored 'dark' preference
  const [preference, setPreferenceState] = useState<ThemePreference>(() => {
    const stored = getThemePreferenceSync();
    Appearance.setColorScheme(stored === "auto" ? "auto" : stored);
    return stored;
  });

  // RN hook already follows overrides so its the source of truth for colors
  // context just adds the stored preference on top
  const effective = useColorScheme();
  const scheme: "dark" | "light" = effective === "dark" ? "dark" : "light";

  // follow the changes reactively
  // auto hands control back to system
  useEffect(() => {
    Appearance.setColorScheme(preference === "auto" ? "auto" : preference);
  }, [preference]);

  const setPreference = useCallback((next: ThemePreference) => {
    setPreferenceState(next);
    setThemePreference(next).catch(() => {});
  }, []);

  const toggle = useCallback(() => {
    setPreference(scheme === "dark" ? "light" : "dark");
  }, [scheme, setPreference]);

  // persist in memory until toggled
  const value = useMemo(
    () => ({ preference, scheme, setPreference, toggle }),
    [preference, scheme, setPreference, toggle],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

export function useThemeContext(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (!value) {
    throw new Error("useThemeContext must be used inside a ThemeProvider");
  }
  return value;
}
