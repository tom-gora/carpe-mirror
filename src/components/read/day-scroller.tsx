// vertical day wheel, only days with notes appear so empty days are never selectable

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

// row = 32pt date (lineHeight 38) + 15pt count, 56 fits both
const ITEM_HEIGHT = 56;
const VISIBLE_ITEMS = 1;
const HINT_GAP = Spacing.four * -1;
// longest label "20 May 2026" is ~185pt at 32pt, rest is hint room
const WHEEL_WIDTH = 190 + 24 + HINT_GAP;

export type DayScrollerProps = {
  days: NoteDay[];
  // key of currently shown day as 'YYYY-MM-DD'
  value: string;
  onChange: (key: string) => void;
  // whether there is anywhere to scroll to
  showHint?: boolean;
};

export function DayScroller({
  days,
  value,
  onChange,
  showHint = false,
}: DayScrollerProps) {
  const theme = useTheme();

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

// '2026-11-16' -> '16 Nov 2026'
function formatDay(key: string): string {
  const [yyyy, mm, dd] = key.split("-").map(Number);
  const date = new Date(yyyy, mm - 1, dd);
  const paddedDay = String(date.getDate()).padStart(2, "0");
  const month = date.toLocaleDateString(undefined, { month: "short" });
  const shortYear = date.toLocaleDateString("en-GB", { year: "2-digit" });
  return `${paddedDay} ${month} ${shortYear}`;
}

// '2026-11-16' -> 'Mon'
function formatWeekday(key: string): string {
  const [yyyy, mm, dd] = key.split("-").map(Number);
  const date = new Date(yyyy, mm - 1, dd);
  return date.toLocaleDateString(undefined, { weekday: "short" });
}

const styles = StyleSheet.create({
  wrap: {
    // fixed width: header row flex-end pushes wheel right to clear the logo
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
    width: "100%",
    alignItems: "flex-end",
  },
  subLine: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-end",
    width: "100%",
  },
  weekday: {
    ...Typography.noteCount,
    marginInlineStart: Spacing.five,
    letterSpacing: 0,
    opacity: 0.7,
  },
  hintSlot: {
    marginBlockStart: -8,
  },
  label: {
    ...Typography.headline,
    letterSpacing: 0,
  },
  count: {
    ...Typography.noteCount,
    marginInlineEnd: Spacing.one,
    letterSpacing: 0,
    opacity: 0.7,
  },
});
