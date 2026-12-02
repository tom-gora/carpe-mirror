// The main "Write" page/view
import { useCallback, useEffect, useState } from "react";
import {
  FlatList,
  KeyboardAvoidingView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
// 3rd party lib see @ _layout.tsx
import { useSafeAreaInsets } from "react-native-safe-area-context";
// for shake-to-clear-input feature
import { Accelerometer } from "expo-sensors";

import { ComposerButtons } from "@/components/composer-buttons";
import { HeaderVignette } from "@/components/header-vignette";
import { NoteRow } from "@/components/note-row";
import { SpeechRecorder } from "@/components/speech-recorder";
import { useShakeToClear } from "@/components/shake-to-clear-provider";
import { useSpeechToNote } from "@/components/speech-to-note-provider";
import { ThemedText } from "@/components/themed-text";
import { ThemedView } from "@/components/themed-view";
import { useSync } from "@/components/sync-provider";
import { BrandSpace, Spacing } from "@/constants/theme";
import { LAYER_HEADER_ZINDEX } from "@/constants/layers";
// constants
import {
  NOTE_INPUT_MAX_HEIGHT,
  NOTE_INPUT_MIN_HEIGHT,
} from "@/constants/layout";
import { Typography } from "@/constants/typography";
// db interface module functions
import {
  addNote,
  listNotesForDay,
  getLocalDayBounds,
  type Note,
} from "@/data/notes";
// simple logger for all custom logic without filtering logcat
import { debug } from "@/log/debug";
// get keyboard state as boolean to shift layout dynamically here precisely as I need
import { useKeyboardVisible } from "@/hooks/use-keyboard-visible";
// and dynamic theme getter hook
import { useTheme } from "@/hooks/use-theme";

// Format date nicely from Date obj
function formatHeaderDate(date: Date): { headline: string; sub: string } {
  const weekday = date.toLocaleDateString(undefined, { weekday: "long" });
  const paddedDay = String(date.getDate()).padStart(2, "0");
  const shortMonth = date.toLocaleDateString(undefined, { month: "short" });
  const shortYear = date.toLocaleDateString("en-GB", { year: "2-digit" });
  return {
    headline: `Today is ${weekday}`,
    sub: `${paddedDay} ${shortMonth} ${shortYear}`,
  };
}

export default function WriteScreen() {
  // in scope vars from all the above imports
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { syncNow, onChanged } = useSync();
  const isKeyboardVisible = useKeyboardVisible();
  const { shakeToClear } = useShakeToClear();
  const { speechToNote } = useSpeechToNote();

  // reactive state - in memory store grabbed notes and current draft text
  const [notes, setNotes] = useState<Note[]>([]);
  const [draft, setDraft] = useState("");

  // async callback to set notes when data changes
  // wrapped in a hook because react
  const refresh = useCallback(async () => {
    const { from, to } = getLocalDayBounds();
    setNotes(await listNotesForDay(from, to));
  }, []);

  useEffect(() => {
    // if disabled in settings render nothing and execute nothing
    if (!shakeToClear) return;
    // hate polling anywhere but fine, polling it is as
    // a minimum viable solution if this is the way to commonly do it
    Accelerometer.setUpdateInterval(50);
    // It is personal preference to implement this much gate: I did not want accidental triggers AT ALL
    // so need to count 3 separate peaks (because initial swing of a hand to gain momenum often gets detected as a peak
    // already I found in testing) so I need 3 peaks counted and pretty high treshhold. Gotta shake like Kratos or something
    // impl found on github tweaked to my liking
    let lastFire = 0;
    let peakCount = 0;
    let firstPeakAt = 0;
    let disarmTimer: ReturnType<typeof setTimeout> | null = null;
    const reset = () => {
      peakCount = 0;
      if (disarmTimer) {
        clearTimeout(disarmTimer);
        disarmTimer = null;
      }
    };
    const sub = Accelerometer.addListener(({ x, y, z }) => {
      // I am not a physics man. COpied the formula from the internet
      const g = Math.sqrt(x * x + y * y + z * z);
      if (g <= 3.2) return;
      const now = Date.now();
      if (now - lastFire < 800) return;
      if (peakCount === 0) firstPeakAt = now;
      peakCount += 1;
      // if haven't reached 3 acc peaks within timeout reset watching machinery
      if (peakCount < 3) {
        disarmTimer = setTimeout(reset, 700);
        return;
      }
      // also gate against random slow movement that isn't deliberate shake initiation
      if (now - firstPeakAt < 1000) {
        lastFire = now;
        reset();
        setDraft("");
        // and by default just gate like reallly slow repeated motion like walking etc
      } else {
        firstPeakAt = now;
        peakCount = 1;
        disarmTimer = setTimeout(reset, 700);
      }
    });
    return () => {
      sub.remove();
      reset();
    };
  }, [shakeToClear]);

  // Side effects for list of notes:
  //
  // get todays notes on first mount and set to get them rendered
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { from, to } = getLocalDayBounds();
      const loaded = await listNotesForDay(from, to);
      if (!cancelled) setNotes(loaded);
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  //  when sync provider notifies  through  onChanged then refresh
  useEffect(
    () =>
      onChanged(() => {
        void refresh();
      }),
    [onChanged, refresh],
  );

  // when note added
  const onAdd = useCallback(async () => {
    const body = draft.trim();
    if (body.length === 0) return;

    // in order:
    // add to db, print log, reset input field string, async refresh list and call sync
    const note = await addNote(body);
    debug("write", "note added", { id: note.id, ts: note.ts });
    setDraft("");
    await refresh();
    syncNow();
  }, [draft, refresh, syncNow]);

  const onClear = useCallback(() => {
    setDraft("");
  }, []);

  const renderItem = useCallback(
    ({ item }: { item: Note }) => <NoteRow ts={item.ts} body={item.body} />,
    [],
  );

  return (
    <ThemedView style={styles.container}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior="padding"
        keyboardVerticalOffset={0}
      >
        <View
          style={[
            styles.header,
            {
              paddingTop: insets.top + BrandSpace.top + BrandSpace.bottom,
            },
          ]}
        >
          <View style={styles.headerDate}>
            <ThemedText
              style={styles.headerHeadline}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.6}
            >
              {formatHeaderDate(new Date()).headline}
            </ThemedText>
            <ThemedText themeColor="textSecondary" style={styles.headerSub}>
              {formatHeaderDate(new Date()).sub}
            </ThemedText>
          </View>
        </View>

        {
          // Inverted so new notes appear on the bottom directly over the input building like a reverse tower */
        }
        <View style={styles.flex}>
          <FlatList
            style={styles.flex}
            data={[...notes].reverse()}
            inverted
            keyExtractor={(item) => item.id}
            renderItem={renderItem}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.listContent}
          />

          <HeaderVignette />
        </View>

        <View
          style={[
            styles.composer,
            {
              borderTopColor: theme.backgroundElement,
              // if keybouard up offset a bit up to show buttons etc + some "breathing space"
              paddingBottom:
                (isKeyboardVisible ? 0 : insets.bottom) + Spacing.two,
            },
          ]}
        >
          <TextInput
            style={[
              styles.input,
              {
                backgroundColor: theme.backgroundElement,
                color: theme.text,
              },
            ]}
            placeholder="what are you doing right now?"
            placeholderTextColor={theme.textSecondary}
            value={draft}
            onChangeText={setDraft}
            multiline
          />

          <View style={styles.controlsRow}>
            {speechToNote && (
              // as per library provided callback, when we receive transcript push it into the input field
              <SpeechRecorder
                onTranscript={(text) =>
                  setDraft((prev) => (prev ? `${prev} ${text}` : text))
                }
              />
            )}
            <ComposerButtons
              onAdd={onAdd}
              onClear={onClear}
              showClear={!shakeToClear}
              canAdd={draft.trim().length > 0}
            />
          </View>

          {
            // BRAINROT: I used one emoji to disturb the calm interface intentionally.
            // The user is meant to be shaken by the feature themselves ;)
            shakeToClear && (
              <ThemedText themeColor="textSecondary" style={styles.shakeHint}>
                Shake to clear 🫨
              </ThemedText>
            )
          }
        </View>
      </KeyboardAvoidingView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  flex: {
    flex: 1,
  },
  header: {
    paddingHorizontal: Spacing.three,
    paddingBottom: Spacing.two,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    zIndex: LAYER_HEADER_ZINDEX,
  },
  headerDate: {
    alignItems: "flex-end",
    // Logo is 72pt wide starting at Spacing.three; 16 + 72 + a gap clears it.
    marginLeft: 100,
    flexShrink: 0,
    maxWidth: "100%",
  },
  headerHeadline: {
    ...Typography.headline,
    fontWeight: "600",
    flexShrink: 0,
  },
  headerSub: {
    ...Typography.small,
  },
  listContent: {
    paddingHorizontal: Spacing.three,
    paddingBlock: Spacing.two,
    gap: Spacing.two,
  },
  composer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.two,
    gap: Spacing.two,
  },
  controlsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: Spacing.two,
  },
  input: {
    ...Typography.noteBody,
    minHeight: NOTE_INPUT_MIN_HEIGHT,
    maxHeight: NOTE_INPUT_MAX_HEIGHT,
    borderRadius: Spacing.two,
    padding: Spacing.two,
    textAlignVertical: "top",
  },
  shakeHint: {
    ...Typography.small,
    opacity: 0.7,
    alignSelf: "flex-end",
  },
});
