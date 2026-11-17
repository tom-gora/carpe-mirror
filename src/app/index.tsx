import { useCallback, useEffect, useState } from "react";
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { NoteListFade } from "@/components/note-list-fade";
import { NoteRow } from "@/components/note-row";
import { ThemedText } from "@/components/themed-text";
import { ThemedView } from "@/components/themed-view";
import { useSync } from "@/components/sync-provider";
import { BrandSpace, Spacing } from "@/constants/theme";
import { LAYER_HEADER } from "@/constants/layers";
import {
  NOTE_INPUT_MAX_HEIGHT,
  NOTE_INPUT_MIN_HEIGHT,
} from "@/constants/layout";
import { Typography } from "@/constants/typography";
import {
  addNote,
  listNotesForDay,
  localDayBounds,
  type Note,
} from "@/data/notes";
import { debug } from "@/data/debug";
import { useTheme } from "@/hooks/use-theme";

/**
 * The two lines of the header date: 'Today is Monday' and 'November 16'.
 *
 * The headline is kept to a single line with `numberOfLines={1}` and
 * shrink-to-fit, so a long weekday never wraps it onto two lines.
 */
function formatHeaderDate(date: Date): { headline: string; sub: string } {
  const weekday = date.toLocaleDateString(undefined, { weekday: "long" });
  const month = date.toLocaleDateString(undefined, { month: "long" });
  return {
    headline: `Today is ${weekday}`,
    sub: `${month} ${date.getDate()}`,
  };
}

export default function HomeScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { syncNow, onChanged } = useSync();

  const [notes, setNotes] = useState<Note[]>([]);
  const [draft, setDraft] = useState("");

  const refresh = useCallback(async () => {
    const { from, to } = localDayBounds();
    setNotes(await listNotesForDay(from, to));
  }, []);

  useEffect(() => {
    // The database read is async, so this does not setState synchronously
    // during render. The flag guards against setting state after unmount.
    let cancelled = false;

    (async () => {
      const { from, to } = localDayBounds();
      const loaded = await listNotesForDay(from, to);
      if (!cancelled) setNotes(loaded);
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // When a sync brings in notes written elsewhere, re-read the list.
  useEffect(
    () =>
      onChanged(() => {
        void refresh();
      }),
    [onChanged, refresh],
  );

  const onAdd = useCallback(async () => {
    const body = draft.trim();
    if (body.length === 0) return;

    const note = await addNote(body);
    debug.logValues("local", "wrote note", { id: note.id, ts: note.ts });
    setDraft("");
    await refresh();
    syncNow();
  }, [draft, refresh, syncNow]);

  const onClear = useCallback(() => {
    setDraft("");
  }, []);

  const renderItem = useCallback(
    ({ item }: { item: Note }) => (
      <NoteRow ts={item.ts} body={item.body} />
    ),
    [],
  );

  return (
    <ThemedView style={styles.container}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View
          style={[
            styles.header,
            {
              paddingTop: insets.top + BrandSpace.top + BrandSpace.bottom,
            },
          ]}
        >
          {/*
            The logo itself is drawn over the whole tab navigator, so it sits
            in exactly the same place on every tab. This row only reserves the
            room for it.
          */}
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

        {/*
          Newest at the bottom, just above the input.

          The data layer returns notes oldest-first (the natural chronological
          order). `inverted` flips the list vertically, so the first item
          renders at the bottom and the list opens anchored there. Feeding it
          newest-first therefore puts the newest entry directly above the input
          box, with older notes extending upward as you scroll back.
        */}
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

          {/* Fades the top of the list into the page background. */}
          <NoteListFade />
        </View>

        <View
          style={[
            styles.composer,
            {
              borderTopColor: theme.backgroundElement,
              paddingBottom: insets.bottom + Spacing.two,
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
          <View style={styles.buttons}>
            <Pressable
              style={({ pressed }) => [
                styles.button,
                pressed && styles.buttonPressed,
              ]}
              onPress={onClear}
            >
              <ThemedText themeColor="textSecondary">Clear</ThemedText>
            </Pressable>
            <Pressable
              style={({ pressed }) => [
                styles.button,
                pressed && styles.buttonPressed,
              ]}
              onPress={onAdd}
            >
              <ThemedText type="linkPrimary">Add</ThemedText>
            </Pressable>
          </View>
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
    // The logo is out of the flow, so the date is the only flow child and
    // has to push itself to the right edge.
    justifyContent: "flex-end",
    // Above the note list, whose fade overlay would otherwise cover the
    // logo where it hangs over the top of the list.
    zIndex: LAYER_HEADER,
  },
  headerDate: {
    alignItems: "flex-end",
    // Keeps the date clear of the logo, which overlaps from the left. The
    // logo is 72pt wide and starts at Spacing.three, so 16 + 72 + a gap is
    // all that is actually needed — the old 140 starved the headline and
    // wrapped it onto two lines.
    marginLeft: 100,
    // The headline must stay on one line even when the weekday is long.
    flexShrink: 0,
    maxWidth: "100%",
  },
  headerHeadline: {
    // The same 32pt heading the Settings screen uses, so every screen's
    // header text matches in size, position and alignment.
    ...Typography.headline,
    fontWeight: "600",
    // Shrink to fit rather than wrap when the string is long.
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
  input: {
    ...Typography.noteBody,
    minHeight: NOTE_INPUT_MIN_HEIGHT,
    maxHeight: NOTE_INPUT_MAX_HEIGHT,
    borderRadius: Spacing.two,
    padding: Spacing.two,
    textAlignVertical: "top",
  },
  buttons: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: Spacing.two,
  },
  button: {
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one,
  },
  buttonPressed: {
    opacity: 0.5,
  },
});
