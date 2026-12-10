/**
 * OSC 0/2 window title shown in front of the tab name (#4731). A local
 * terminal without a user-set title shows it by default — the auto
 * "new terminal" placeholder counts as no title. Every other tab needs the
 * useTerminalControlledTitle setting.
 */
export function oscTitlePrefix (tab, enabled, placeholder) {
  const local = !tab.host && (!tab.type || tab.type === 'local')
  const untitled = !tab.title || tab.title === placeholder
  // read oscTitle only when it can be shown, so tabs with the feature off
  // do not re-render on every title change
  if (!enabled && !(local && untitled)) {
    return ''
  }
  return tab.oscTitle ? `${tab.oscTitle} - ` : ''
}
