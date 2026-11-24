// wires the ui to the STT logic
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { getSpeechToNote, setSpeechToNote } from "@/data/settings";

type SpeechToNoteValue = {
  speechToNote: boolean;
  setSpeechToNote: (enabled: boolean) => Promise<void>;
};

const SpeechToNoteContext = createContext<SpeechToNoteValue | null>(null);

export function SpeechToNoteProvider({ children }: { children: ReactNode }) {
  const [speechToNote, setState] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void getSpeechToNote().then((stored) => {
      if (!cancelled) setState(stored);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const set = useCallback(async (enabled: boolean) => {
    setState(enabled);
    await setSpeechToNote(enabled);
  }, []);

  const value = useMemo<SpeechToNoteValue>(
    () => ({ speechToNote, setSpeechToNote: set }),
    [speechToNote, set],
  );

  return (
    <SpeechToNoteContext.Provider value={value}>
      {children}
    </SpeechToNoteContext.Provider>
  );
}

export function useSpeechToNote(): SpeechToNoteValue {
  const ctx = useContext(SpeechToNoteContext);
  if (ctx) return ctx;
  return { speechToNote: false, setSpeechToNote: async () => {} };
}
