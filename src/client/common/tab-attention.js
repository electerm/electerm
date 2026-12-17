/**
 * Decides how a tab shows that its terminal printed output.
 *
 * Kept free of React and the store so the rules can be unit tested.
 *
 * "visible" means the tab is the current tab of its pane: with a split
 * layout every pane shows its own current tab, so a tab shown in another
 * pane is visible too.
 */

// Values of the unseenTabOutput setting.
export const unseenOutputModes = {
  // No output indicator on tabs.
  off: 'off',
  // The output icon for 4 seconds after the last output (electerm's
  // long-standing behaviour, the default).
  temporary: 'temporary',
  // As temporary, plus a small dot on a tab that printed output while it was
  // not visible; the dot stays until the user views the tab.
  untilViewed: 'untilViewed'
}

export const defaultUnseenOutputMode = unseenOutputModes.temporary

// Unknown or missing values fall back to the default, so an old or
// hand-edited config keeps the long-standing behaviour.
export function unseenOutputMode (value) {
  return Object.values(unseenOutputModes).includes(value)
    ? value
    : defaultUnseenOutputMode
}

// Show the 4 s output icon?
export function showOutputIcon (mode) {
  return unseenOutputMode(mode) !== unseenOutputModes.off
}

// Output arrived on a tab: keep the unseen-output dot until it is viewed?
export function shouldMarkUnseenOutput ({ mode, visible }) {
  return unseenOutputMode(mode) === unseenOutputModes.untilViewed && !visible
}
