interface TitleTab {
  host?: string
  type?: string
  title?: string
  autoTitle?: boolean
  oscTitle?: string
}

/**
 * OSC 0/2 window title displayed beside the tab name (#4731). A local
 * terminal without a user-set title shows it by default — the auto-generated
 * placeholder (autoTitle) counts as no title, so detection survives a language
 * change. Every other tab needs the useTerminalControlledTitle setting.
 */
export function getOscTitle (tab: TitleTab, enabled?: boolean, hideIP?: boolean) {
  const local = !tab.host && (!tab.type || tab.type === 'local')
  const untitled = !tab.title || tab.autoTitle
  // read oscTitle only when it can be shown, so tabs with the feature off
  // do not re-render on every title change
  // The program controls this free-form text, so masking the bookmark host
  // cannot also mask everything the program might have put in its title.
  if (hideIP || (!enabled && !(local && untitled))) {
    return ''
  }
  return tab.oscTitle || ''
}
