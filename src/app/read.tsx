// The main "Read" page/view
import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, StyleSheet, View } from "react-native";
// for sync when view is focused in case scheduled cleanup
// or any operations on db historical notes happened. Simple. Catch all changes,
// repaint listed stuff every time
import { useFocusEffect } from "expo-router";
// 3rd party lib see @ _layout.tsx
import { useSafeAreaInsets } from "react-native-safe-area-context";

// own components and modules:
//
// using generic 3rd party: @elik56a/react-native-pickers/wheel to render custom
// picker just as I imagined rather than standard day picker
import { DayScroller } from "@/components/read/day-scroller";
import { ReadEmptyState } from "@/components/read/empty-state";
import { ScrollHint } from "@/components/read/scroll-hint";
import { NoteRow } from "@/components/note-row";
import { ThemedView } from "@/components/themed-view";
import { useSync } from "@/components/sync-provider";
import { BrandSpace, Spacing } from "@/constants/theme";
import { LAYER_HEADER_ZINDEX } from "@/constants/layers";
import { useTheme } from "@/hooks/use-theme";
import {
  listDaysWithNotes,
  listNotesForDay,
  type Note,
  type NoteDay,
} from "@/data/notes";

export default function ReadScreen() {
  // in scope vars from all the above imports
  const { onChanged, setWantsDayCheck, checkDayList } = useSync();
  const insets = useSafeAreaInsets();
  const theme = useTheme();

  // Hooks to set in memory state:
  // range of days available to display
  const [days, setDays] = useState<NoteDay[]>([]);
  // current day displayed
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  // setter hook to store grabbed notes collection
  const [notes, setNotes] = useState<Note[]>([]);

  // persistent state so that currently displayed day survives sycn and focus
  // rerenders -  the value is whatever the user last picked.
  const selectedKeyRef = useRef<string | null>(null);

  // execute when day is slected (changed)
  const selectDay = useCallback((key: string) => {
    selectedKeyRef.current = key;
    setSelectedKey(key);
  }, []);

  const refresh = useCallback(async (keep?: string | null) => {
    const available = await listDaysWithNotes();
    setDays(available);

    const current =
      keep && available.some((day) => day.key === keep)
        ? keep
        : (available[0]?.key ?? null);

    selectedKeyRef.current = current;
    setSelectedKey(current);

    if (!current) {
      setNotes([]);
      return;
    }

    const day = available.find((d) => d.key === current);
    if (!day) {
      setNotes([]);
      return;
    }

    setNotes(await listNotesForDay(day.from, day.to));
  }, []);

  // Side effects for list of notes:
  //
  // get current notes on first mount and set to get them rendered
  useEffect(() => {
    let cancelled = false;

    void (async () => {
      await refresh(null);
      if (cancelled) return;
    })();

    return () => {
      cancelled = true;
    };
  }, [refresh]);

  //  when sync provider notifies  through  onChanged then refresh
  useEffect(
    () =>
      onChanged(() => {
        void refresh(selectedKeyRef.current);
      }),
    [onChanged, refresh],
  );

  // broad sweep when re-focused
  // toggle boolean that controls if we have changes and want re-render
  useFocusEffect(
    useCallback(() => {
      setWantsDayCheck(true);
      checkDayList();

      return () => {
        setWantsDayCheck(false);
      };
    }, [checkDayList, setWantsDayCheck]),
  );

  useEffect(() => {
    if (!selectedKey) return;
    const day = days.find((d) => d.key === selectedKey);
    if (!day) return;

    let cancelled = false;
    void listNotesForDay(day.from, day.to).then((loaded) => {
      if (!cancelled) setNotes(loaded);
    });

    return () => {
      cancelled = true;
    };
  }, [selectedKey, days]);

  // falback for new user and new empty notes list
  // render invitation to add new notes
  if (days.length === 0) {
    return (
      <ThemedView style={styles.container}>
        <ReadEmptyState />
      </ThemedView>
    );
  }

  return (
    <ThemedView style={styles.container}>
      <View
        style={[
          styles.header,
          {
            paddingTop: insets.top + BrandSpace.top + BrandSpace.bottom,
          },
        ]}
      >
        {/* Scroll hint only when there's somewhere to scroll to. */}
        {days.length > 1 && (
          <View style={styles.scrollHintSlot}>
            <ScrollHint color={theme.textSecondary} />
          </View>
        )}
        <DayScroller
          days={days}
          value={selectedKey ?? days[0].key}
          onChange={selectDay}
        />
      </View>

      <FlatList
        data={notes}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => <NoteRow ts={item.ts} body={item.body} />}
        contentContainerStyle={styles.listContent}
        style={styles.list}
      />
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    paddingHorizontal: Spacing.three,
    paddingBottom: Spacing.three,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    zIndex: LAYER_HEADER_ZINDEX,
  },
  scrollHintSlot: {
    // Negative top pulls the chevron back to the date's optical centre.
    marginTop: -12,
    marginRight: 10,
  },
  list: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: Spacing.three,
    paddingBlock: Spacing.four,
    gap: Spacing.two,
  },
});
