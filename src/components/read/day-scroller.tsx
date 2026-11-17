/**
 * The day selector for the Read screen.
 *
 * A vertical wheel of the days that have notes, newest at the top. The
 * selected day sits in the middle band, with the days around it curving away
 * above and below — a scroller through time rather than a calendar you can
 * jump around in.
 *
 * Only days that actually have notes are in the wheel, so there is no way to
 * select an empty day. The list of days comes from the local database, which
 * is the app's state; the server is only reconciled with it, never read for
 * display.
 */

import {
  WheelPicker,
  type WheelItem,
} from "@elik56a/react-native-pickers/wheel";
import { useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";

import type { NoteDay } from "@/data/notes";
import { Typography } from "@/constants/typography";
import { useTheme } from "@/hooks/use-theme";

// The row is the 32pt date (lineHeight 38) with the note count underneath
// (lineHeight 15), so the slot has to be at least 53 tall or the count gets
// clipped. 56 leaves a little air.
const ITEM_HEIGHT = 56;
const VISIBLE_ITEMS = 1;

export type DayScrollerProps = {
  days: NoteDay[];
  /** The key of the day currently shown, as 'YYYY-MM-DD'. */
  value: string;
  onChange: (key: string) => void;
};

export function DayScroller({ days, value, onChange }: DayScrollerProps) {
  const theme = useTheme();

  // The wheel's items are keyed by the day keys, so the array only changes
  // when the days themselves change. A new array with the same days would
  // make the wheel re-measure mid-scroll.
  const dayKeys = days.map((day) => day.key).join("|");

  const items = useMemo<WheelItem<string>[]>(
    () =>
      days.map((day) => ({
        key: day.key,
        label: formatDay(day.key),
        value: day.key,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dayKeys],
  );

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const day of days) map.set(day.key, day.count);
    return map;
  }, [days]);

  if (items.length === 0) return null;

  return (
    // The wheel takes the full width of the screen. Left to size itself the
    // picker clamps to its longest label and clips the text — and which label
    // is longest depends on the font, which the user can change.
    <View style={styles.wrap}>
      <WheelPicker
        items={items}
        value={value}
        onChange={(key) => onChange(key)}
        itemHeight={ITEM_HEIGHT}
        visibleItems={VISIBLE_ITEMS}
        variant="flat"
        fadeTo={-1}
        textAlign="right"
        keyboardInput={false}
        showIndicator={false}
        style={styles.wheel}
        renderItem={({ item, selected }) => {
          const count = counts.get(item.value) ?? 0;
          return (
            <View style={styles.row}>
              <Text
                numberOfLines={1}
                style={[
                  styles.label,
                  {
                    color: selected ? theme.text : theme.textSecondary,
                    fontWeight: selected ? "700" : "500",
                  },
                ]}
              >
                {item.label}
              </Text>
              <Text
                numberOfLines={1}
                style={[styles.count, { color: theme.textSecondary }]}
              >
                {count} {count === 1 ? "note" : "notes"}
              </Text>
            </View>
          );
        }}
      />
    </View>
  );
}

/** '2026-11-16' -> 'Mon 16 Nov'. */
function formatDay(key: string): string {
  const [yyyy, mm, dd] = key.split("-").map(Number);
  const date = new Date(yyyy, mm - 1, dd);
  const weekday = date.toLocaleDateString(undefined, { weekday: "short" });
  const day = date.getDate();
  const month = date.toLocaleDateString(undefined, { month: "short" });
  return `${weekday} ${day} ${month}`;
}

const styles = StyleSheet.create({
  wrap: {
    // A fixed width, so the header row's `justifyContent: flex-end` can push
    // the wheel to the right and clear the logo on the left. The wheel has no
    // intrinsic width of its own, so it has to be given one.
    width: 190,
  },
  wheel: {
    // Exactly the wrapper's width, so the date lands on the same right edge as
    // the other screens' headings. The old 102% overflowed to the right and
    // pulled the text ~10px short of it.
    width: "100%",
  },
  row: {
    alignItems: "flex-end",
    justifyContent: "center",
  },
  label: {
    ...Typography.headline,
    // The line box has to be at least as tall as the glyphs. At 22 the box was
    // smaller than the 32pt text, which crushed the row and pushed the count
    // out of the bottom.
    letterSpacing: 0,
  },
  count: {
    ...Typography.noteCount,
    letterSpacing: 0,
    opacity: 0.7,
  },
});
