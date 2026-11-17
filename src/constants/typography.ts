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
 *
 * Everything else is the scale that the rest of the app picks from. Sizes
 * that appear in only one place (empty-state title, button text) live here
 * too so a future change can be made once.
 */

export const Typography = {
  /** ThemedText 'title' — display size, reserved for future use. */
  display: { fontSize: 48, lineHeight: 52 },
  /** Screen title with breathing room below. Settings uses this. */
  title: { fontSize: 32, lineHeight: 40 },
  /** Date headline with a 14pt sub-line tight underneath. Home + Read. */
  headline: { fontSize: 32, lineHeight: 38 },
  /** ThemedText 'default' — body text on Settings. */
  body: { fontSize: 16, lineHeight: 24 },
  /** Note body in Home/Read lists — slightly tighter than the default body. */
  noteBody: { fontSize: 16, lineHeight: 22 },
  /** ThemedText 'small' — sub-lines under headlines, Settings section header. */
  small: { fontSize: 14, lineHeight: 20 },
  /** Note timestamp in Home/Read lists. */
  noteTimestamp: { fontSize: 14, lineHeight: 22 },
  /** Day count under the Read wheel. */
  noteCount: { fontSize: 12, lineHeight: 15 },
  /** ThemedText 'code'. */
  code: { fontSize: 12 },
  /** Read empty-state title. */
  emptyTitle: { fontSize: 24, lineHeight: 30 },
  /** Read empty-state body. */
  emptyBody: { fontSize: 15, lineHeight: 22 },
  /** Read empty-state button text. */
  emptyButton: { fontSize: 15, lineHeight: 20 },
} as const;
