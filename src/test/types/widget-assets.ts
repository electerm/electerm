import { applyWidgetStyle, applyWidgetStyles, getWidgetStyle } from '../../client/common/widget-style-host.ts'
import { widgetTabChannel } from '../../client/common/widget-tab-events.ts'
import type { WidgetAsset } from '../../client/types/ipc'

const { pre } = window
pre.ipcOnEvent('widget-css', (_, { id, css }) => applyWidgetStyle(id, css))
pre.ipcOnEvent('widget-assets', (_, list) => {
  for (const asset of list) widgetTabChannel(asset.settings).dispose()
})
const assets = pre.runSync('getWidgetAssetInstances')
// @ts-expect-error A web host can resolve the initial list asynchronously.
assets satisfies WidgetAsset[]
const current = await assets
current?.[0].tokens.join(' ')
applyWidgetStyles(await pre.runSync('getWidgetStyles'))
getWidgetStyle('demo').trim()
// @ts-expect-error Asset snapshots are separate from CSS dictionaries.
applyWidgetStyles(current)
// @ts-expect-error A CSS update carries a string.
applyWidgetStyle('demo', 1)
