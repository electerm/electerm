// Desktop pinning changes the order in the strip without moving tabs in the
// store. The mobile session list keeps the original order.
export function tabsInDisplayOrder (tabs, isMobile) {
  if (isMobile) return tabs
  return [
    ...tabs.filter(t => t.isPinned),
    ...tabs.filter(t => !t.isPinned)
  ]
}
