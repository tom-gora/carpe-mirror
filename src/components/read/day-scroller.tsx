/**
 * The day selector for the Read screen.
 *
 * A vertical wheel of the days that have notes, newest at the top. The
 * selected day sits in the middle band, with the days around it curving away
 * above and below — a scroller through time rather than a calendar you can
 * jump around in.
 *
 * Only days that actually have notes are in the wheel, so there is no way to
 * select an empty day.
 */

import { Spacing } from "@/constants/theme";
import {
  WheelPicker,
  type WheelItem,
} from "@elik56a/react-native-pickers/wheel";
import { useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";

import type { NoteDay } from "@/data/notes";
import { ScrollHint } from "@/components/read/scroll-hint";
import { Typography } from "@/constants/typography";
import { useTheme } from "@/hooks/use-theme";

// The row is the 32pt date (lineHeight 38) with the note count underneath
// (lineHeight 15), so the slot has to be at least 53 tall or the count gets
// clipped.
const ITEM_HEIGHT = 56;
const VISIBLE_ITEMS = 1;

// The gap between the scroll hint's chevrons and the date.
const HINT_GAP = 8;

// The wheel's width. The longest label is "20 May 2026" at 32pt, which is
// about 185pt wide; the rest is the hint's room.
const WHEEL_WIDTH = 190 + 24 + HINT_GAP;

export type DayScrollerProps = {
  days: NoteDay[];
  /** The key of the day currently shown, as 'YYYY-MM-DD'. */
  value: string;
  onChange: (key: string) => void;
  /** Whether there is anywhere to scroll to. */
  showHint?: boolean;
};

export function DayScroller({
  days,
  value,
  onChange,
  showHint = false,
}: DayScrollerProps) {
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
    <View style={styles.wrap}>
      {/*
        The hint is a sibling of the wheel, not a child of its rows — inside
        renderItem it would repeat for every day.

        It sits in a row with the wheel so it stays against the wheel's left
        edge. The wheel's width leaves room for it, so the date still ends on
        the same right edge as the other screens' headings.
      */}
      {showHint && (
        <View style={styles.hintSlot} pointerEvents="none">
          <ScrollHint color={theme.textSecondary} />
        </View>
      )}

      <View style={styles.wheelSlot}>
        <WheelPicker
          items={items}
          value={value}
          onChange={(key) => onChange(key)}
          itemHeight={ITEM_HEIGHT}
          visibleItems={VISIBLE_ITEMS}
          variant="flat"
          fadeTo={-1}
          textAlign="left"
          keyboardInput={false}
          showIndicator={false}
          style={styles.wheel}
          renderItem={({ item, selected }) => {
            const count = counts.get(item.value) ?? 0;
            return (
              <View style={styles.row}>
                {/*
                  The date and the weekday are in one column, so the weekday
                  lines up under the date rather than at the wheel's edge.
                */}
                <View style={styles.column}>
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.8}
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

                  <View style={styles.subLine}>
                    <Text
                      numberOfLines={1}
                      style={[styles.weekday, { color: theme.textSecondary }]}
                    >
                      {formatWeekday(item.value)}
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={[styles.count, { color: theme.textSecondary }]}
                    >
                      {count} {count === 1 ? "note" : "notes"}
                    </Text>
                  </View>
                </View>
              </View>
            );
          }}
        />
      </View>
    </View>
  );
}

/** '2026-11-16' -> '16 Nov 2026'. */
function formatDay(key: string): string {
  const [yyyy, mm, dd] = key.split("-").map(Number);
  const date = new Date(yyyy, mm - 1, dd);
  const day = date.getDate();
  const month = date.toLocaleDateString(undefined, { month: "short" });
  return `${day} ${month} ${yyyy}`;
}

/** '2026-11-16' -> 'Mon'. */
function formatWeekday(key: string): string {
  const [yyyy, mm, dd] = key.split("-").map(Number);
  const date = new Date(yyyy, mm - 1, dd);
  return date.toLocaleDateString(undefined, { weekday: "short" });
}

const styles = StyleSheet.create({
  wrap: {
    // A fixed width, so the header row's `justifyContent: flex-end` can push
    // the wheel to the right and clear the logo on the left.
    // The date is left-aligned in its slot, so the slot has to be exactly as
    // wide as the widest label or the date drifts away from the hint.
    width: WHEEL_WIDTH,
    flexDirection: "row",
    alignItems: "center",
    gap: HINT_GAP,
  },
  wheelSlot: {
    flex: 1,
  },
  wheel: {
    width: "100%",
  },
  row: {
    alignItems: "flex-end",
    justifyContent: "flex-start",
    width: "100%",
  },
  column: {
    // The column is as wide as the wheel, so the note count lands on the
    // wheel's right edge, under the end of the date.
    width: "100%",
    alignItems: "flex-start",
  },
  subLine: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-end",
    width: "100%",
  },
  weekday: {
    ...Typography.noteCount,
    marginInlineStart: Spacing.one,
    letterSpacing: 0,
    opacity: 0.7,
  },
  hintSlot: {
    // The chevrons are 24pt against a 56pt slot, so they need a lift to sit
    // on the date's optical centre.
    marginTop: -8,
  },
  label: {
    ...Typography.headline,
    letterSpacing: 0,
  },
  count: {
    ...Typography.noteCount,
    marginInlineEnd: Spacing.three,
    letterSpacing: 0,
    opacity: 0.7,
  },
});
