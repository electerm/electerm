import type { ComponentProps } from 'react'
import type WidgetsList from '../../client/components/widgets/widgets-list'
import type WidgetControl from '../../client/components/widgets/widget-control'
import type OnlineWidgets from '../../client/components/widgets/online-widgets'

const { store, pre } = window
const items: ComponentProps<typeof WidgetsList> = {
  store,
  activeItemId: store.settingItem.id,
  onClickItem: widget => store.setSettingItem(widget)
}
items.onClickItem?.(store.widgets[0])
// @ts-expect-error Running instances go through selectWidgetInstance.
items.onClickItem?.(store.widgetInstances[0])
const control: ComponentProps<typeof WidgetControl> = {
  formData: store.settingItem,
  widgetInstancesLength: store.widgetInstances.length
}
control.widgetInstancesLength.toFixed()

declare const online: ComponentProps<typeof OnlineWidgets>
const folder = await pre.runGlobalAsync('importWidget', '/fixture', false)
const repo = await pre.runGlobalAsync('importWidgetFromSource', 'owner/repo', false)
repo.source.trim()
if (folder.success) online.onInstalled(folder)
// @ts-expect-error Folder imports do not have a repository label.
folder.source.trim()
// @ts-expect-error The overwrite decision must be explicit.
pre.runGlobalAsync('importWidget', '/fixture')
