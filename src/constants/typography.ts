/**
 * The app's typographic scale.
 *
 * `title` is a screen heading; `headline` is a date with a sub-line directly
 * under it, so its tighter line height keeps the two together.
 */
export const Typography = {
  display: { fontSize: 48, lineHeight: 52 },
  title: { fontSize: 32, lineHeight: 40 },
  headline: { fontSize: 32, lineHeight: 38 },
  body: { fontSize: 16, lineHeight: 24 },
  noteBody: { fontSize: 16, lineHeight: 22 },
  small: { fontSize: 14, lineHeight: 20 },
  noteTimestamp: { fontSize: 14, lineHeight: 22 },
  noteCount: { fontSize: 12, lineHeight: 15 },
  code: { fontSize: 12 },
  emptyTitle: { fontSize: 24, lineHeight: 30 },
  emptyBody: { fontSize: 15, lineHeight: 22 },
  emptyButton: { fontSize: 15, lineHeight: 20 },
} as const;
