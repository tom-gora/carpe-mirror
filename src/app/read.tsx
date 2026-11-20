import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { DayScroller } from "@/components/read/day-scroller";
import { ReadEmptyState } from "@/components/read/empty-state";
import { ScrollHint } from "@/components/read/scroll-hint";
import { NoteRow } from "@/components/note-row";
import { ThemedView } from "@/components/themed-view";
import { useSync } from "@/components/sync-provider";
import { BrandSpace, Spacing } from "@/constants/theme";
import { LAYER_HEADER } from "@/constants/layers";
import { useTheme } from "@/hooks/use-theme";
import {
  listDaysWithNotes,
  listNotesForDay,
  type Note,
  type NoteDay,
} from "@/data/notes";

/**
 * The reading view: a wheel of the days that have notes, and the notes of
 * whichever day is selected.
 *
 * Everything here comes from the local database. The server is reconciled
 * with it by the sync layer, but it is never read for display — so this
 * screen works entirely offline.
 *
 * Unlike the Home screen, the list is *not* inverted: this is a view of
 * something that already happened, so it reads top to bottom in the order
 * the notes were written.
 */
export default function ReadScreen() {
  const { onChanged, setWantsDayCheck, checkDayList } = useSync();
  const insets = useSafeAreaInsets();
  const theme = useTheme();

  const [days, setDays] = useState<NoteDay[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);

  // The selection, mirrored in a ref so the sync listener can read the
  // current value without the effect having to depend on it.
  const selectedKeyRef = useRef<string | null>(null);

  const selectDay = useCallback((key: string) => {
    selectedKeyRef.current = key;
    setSelectedKey(key);
  }, []);

  /**
   * Loads the days and the notes of the selected day in one go.
   *
   * The selection is kept on the same day if that day still exists; if it
   * does not — because the day was never there, or because a sync brought in
   * a newer day — the newest day is selected instead.
   */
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

  // Load once on mount.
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

  /**
   * Re-read when a sync changes something. The current selection is kept.
   *
   * The selection lives in a ref so this effect does not re-subscribe every
   * time the user picks a different day — and so that selecting a day never
   * re-runs the mount load, which would snap the wheel back to the newest day.
   */
  useEffect(
    () =>
      onChanged(() => {
        void refresh(selectedKeyRef.current);
      }),
    [onChanged, refresh],
  );

  /**
   * This screen is the only thing that shows the day list, so it is the only
   * thing that cares whether the list is up to date.
   *
   * While it is focused, the server's day list is compared against the local
   * one, and the whole history is pulled if they differ. That is what brings
   * in days the client has never seen — the notes themselves arrive through
   * the normal pull, but only today's.
   *
   * The flag is cleared when the screen loses focus, so a backgrounded app
   * never pulls a whole history it does not need.
   */
  useFocusEffect(
    useCallback(() => {
      setWantsDayCheck(true);
      checkDayList();

      return () => {
        setWantsDayCheck(false);
      };
    }, [checkDayList, setWantsDayCheck]),
  );

  // Load the notes when the selected day changes.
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
        {/*
          The logo is drawn over the whole tab navigator, so it is in the same
          place on every tab. The day wheel is pushed right to clear it. The
          scroll hint is shown only when there is somewhere to scroll to.
        */}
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
        renderItem={({ item }) => (
          <NoteRow ts={item.ts} body={item.body} />
        )}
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
    // The logo is out of the flow, so the wheel is pushed to the right.
    justifyContent: "flex-end",
    // Above the note list, whose fade overlay would otherwise cover the logo.
    zIndex: LAYER_HEADER,
  },
  scrollHintSlot: {
    // Sits to the left of the wheel. `alignItems: center` on the header row
    // centres the hint against the 56pt wheel slot, which is taller than the
    // 32pt date's 38pt line box, so the chevron would sit a few pixels below
    // the date's optical centre. The negative top margin pulls it back up.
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
