/**
 * Stacking-order layers.
 *
 * Each value names the band it sits in so a component doesn't have to
 * reason about what number will clear it. The numbers themselves are
 * spaced far apart so a future band can slot in between without renumbering.
 */

/** The fade overlay sits over the note list, under the header. */
export const LAYER_LIST_FADE = 10;
/** The header row sits over the list fade so the logo's overlap is not dimmed. */
export const LAYER_HEADER = 20;
/** The logo is drawn once over the whole tab navigator, above everything. */
export const LAYER_LOGO = 100;
