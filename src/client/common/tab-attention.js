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
  // Keep the same icon on a hidden tab until the user views its output.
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

// The lock shares the icon's position. Keep the unread flag independent
// of the temporary feed state that MCP reads.
export function showOutputIcon ({ mode, terminalOnData, unseen }) {
  if (terminalOnData === 'password') return false
  switch (unseenOutputMode(mode)) {
    case unseenOutputModes.off: return false
    case unseenOutputModes.untilViewed: return unseen
    default: return terminalOnData === 'feed'
  }
}

export function shouldMarkUnseenOutput ({ mode, visible }) {
  return mode === unseenOutputModes.untilViewed && !visible
}
