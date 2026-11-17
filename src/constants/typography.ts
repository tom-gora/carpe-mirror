/**
 * The app's typographic scale.
 *
 * Two sizes coexist intentionally:
 *
 * - `title` (32 / 40) — a screen heading on its own, with breathing room
 *   below. Used by the Settings title.
 * - `headline` (32 / 38) — a date headline that sits a 14pt sub-line directly
 *   underneath, so the tighter line height keeps them visually together.
 *   Used by the Home and Read headers.
 */
export const Typography = {
  display: { fontSize: 48, lineHeight: 52 },
  title: { fontSize: 32, lineHeight: 40 },
  headline: { fontSize: 32, lineHeight: 38 },
  body: { fontSize: 16, lineHeight: 24 },
  /** Note body in Home/Read lists — slightly tighter than the default body. */
  noteBody: { fontSize: 16, lineHeight: 22 },
  small: { fontSize: 14, lineHeight: 20 },
  /** Note timestamp in Home/Read lists. */
  noteTimestamp: { fontSize: 14, lineHeight: 22 },
  /** Day count under the Read wheel. */
  noteCount: { fontSize: 12, lineHeight: 15 },
  code: { fontSize: 12 },
  emptyTitle: { fontSize: 24, lineHeight: 30 },
  emptyBody: { fontSize: 15, lineHeight: 22 },
  emptyButton: { fontSize: 15, lineHeight: 20 },
} as const;
