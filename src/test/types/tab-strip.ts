import type { ComponentProps, DragEvent } from 'react'
import type Tabs from '../../client/components/tabs'
import type Tab from '../../client/components/tabs/tab'
import { dropTab, endTabDrag, isTabDrag, onTabDropRequest, startTabDrag } from '../../client/components/tabs/on-tab-drop.ts'
import { clearTabPreview, dragOverStrip } from '../../client/components/tabs/tab-strip-drag.ts'
import isDragOutsideWindow from '../../client/components/tabs/detach-tab.ts'

const { store } = window
const { tabs, config, isMobile, addPanelWidth, currentLayoutBatch: batch } = store
const bar: ComponentProps<typeof Tabs> = {
  tabs,
  config,
  isMobile,
  addPanelWidth,
  batch,
  layout: 'c2',
  currentBatchTabId: store[`activeTabId${batch}`],
  width: 500,
  height: 400,
  tabBarInset: 0,
  showLayoutMenu: true
}
const item: ComponentProps<typeof Tab> = {
  ...bar, tab: tabs[0], tabIndex: 0, isLast: false, addTab () {}
}
item.tab.titleTemp?.trim()
item.tab.sshTunnelResults?.[0].sshTunnel.name?.trim()
// @ts-expect-error The tab's icon originates in extensible bookmark data.
item.tab.icon?.trim()
// @ts-expect-error A tab strip always belongs to a numbered pane.
bar.batch = '0'

declare const strip: DragEvent<globalThis.HTMLDivElement>
declare const row: globalThis.HTMLDivElement | null
declare const session: DragEvent<globalThis.HTMLButtonElement>
declare const native: globalThis.DragEvent
startTabDrag(session, item.tab)
dropTab(session, batch, item.tab)
dropTab(strip, batch)
dropTab(strip, batch, item.tab, true, false)
dragOverStrip(strip, row, batch)
clearTabPreview(row)
if (isTabDrag(native.dataTransfer)) dropTab(native)
endTabDrag(strip, item.tab)
isDragOutsideWindow(native, { x: -20, y: 0, width: 900, height: 600 }) satisfies boolean
window.pre.ipcOnEvent('tab-drop', onTabDropRequest)
// @ts-expect-error A local drag must identify the pane as well as the tab.
startTabDrag(strip, { id: 'tab' })
// @ts-expect-error A native document drop has no tab anchor.
dropTab(native, batch, item.tab)
// @ts-expect-error A request must include the window's transfer ticket.
onTabDropRequest(null, { dragId: 'drag' })
