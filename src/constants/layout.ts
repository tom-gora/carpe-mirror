/**
 * Layout dimensions that are not part of the spacing scale.
 *
 * `Spacing` is for the rhythm between elements. These are sizes of elements
 * themselves: the width of a timestamp column, the height of a text area.
 * Keeping them in one place means the answer to "how wide is the timestamp
 * column?" is a single import, not a number buried in a style sheet.
 */

/** Width of the timestamp column in note rows — enough for "00:00" tabular. */
export const NOTE_TIMESTAMP_WIDTH = 44;

/** Minimum height of the note input — about 3 lines. */
export const NOTE_INPUT_MIN_HEIGHT = 72;

/** Maximum height of the note input — about 7 lines before it scrolls. */
export const NOTE_INPUT_MAX_HEIGHT = 140;

/** Height of the fade vignette over the top of a note list. */
export const NOTE_LIST_FADE_HEIGHT = 30;

/** Height of the Material-styled segmented control row. */
export const SEGMENTED_ROW_HEIGHT = 48;
