/**
 * A single row in a note list — the timestamp on the left, the body on the
 * right.
 *
 * Used by both the Home screen (newest at the bottom) and the Read screen
 * (oldest at the top). The two screens render the same data the same way;
 * the only difference is which order the rows are sorted in, which the
 * FlatList handles.
 *
 * The timestamp column has a fixed width so the bodies of two rows line up
 * with each other regardless of how many digits the timestamp has.
 */

import { StyleSheet, Text, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { Typography } from '@/constants/typography';
import { NOTE_TIMESTAMP_WIDTH } from '@/constants/layout';
import { useTheme } from '@/hooks/use-theme';

export type NoteRowProps = {
  /** Epoch ms. */
  ts: number;
  /** The note body. */
  body: string;
};

/** '2026-11-17T10:32:00Z' -> '10:32'. */
export function formatNoteTime(ts: number): string {
  const date = new Date(ts);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function NoteRow({ ts, body }: NoteRowProps) {
  const theme = useTheme();

  return (
    <View style={styles.row}>
      <Text
        style={[
          styles.timestamp,
          { color: theme.textSecondary },
        ]}
      >
        {formatNoteTime(ts)}
      </Text>
      <Text style={[styles.body, { color: theme.text }]}>{body}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    gap: Spacing.two,
    alignItems: "flex-start",
  },
  timestamp: {
    ...Typography.noteTimestamp,
    fontVariant: ["tabular-nums"],
    opacity: 0.6,
    minWidth: NOTE_TIMESTAMP_WIDTH,
  },
  body: {
    flex: 1,
    ...Typography.noteBody,
  },
});
