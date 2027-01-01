import { createElement, type ComponentProps } from 'react'
import type { AIConfig } from '../../client/components/ai/ai-config-props'
import type { NewAIConfig } from '../../client/types/platform'
import SettingModal, { type SettingsTabProps } from '../../client/components/setting-panel/setting-modal.tsx'
import SettingCol from '../../client/components/setting-panel/col.tsx'
import ItemList from '../../client/components/setting-panel/list.tsx'
import TabAIConfigs from '../../client/components/setting-panel/tab-ai-configs.tsx'
import BookmarkTreeList from '../../client/components/setting-panel/bookmark-tree-list.tsx'

const { store } = window
createElement(SettingModal, { store })
const columns: ComponentProps<typeof SettingCol> = {
  children: ['menu', 'editor'],
  mobileView: 'content',
  onBack: store.backToSettingMenu
}
createElement(SettingCol, columns)
// @ts-expect-error The mobile view alternates between menu and content.
createElement(SettingCol, { ...columns, mobileView: 'editor' })

declare const props: SettingsTabProps
if (props.settingTab === 'bookmarks') {
  createElement(BookmarkTreeList, props.treeProps)
  props.treeProps.onClickItem(store.bookmarks[0])
}
if (props.settingTab === 'triggers') {
  createElement(ItemList, props.listProps)
  props.listProps.list[0].match.value.trim()
  // @ts-expect-error A list of themes cannot be passed to the trigger list.
  createElement(ItemList, { ...props.listProps, list: store.terminalThemes })
}
if (props.settingTab === 'aiConfigs') {
  createElement(TabAIConfigs, props)
  props.listProps.list[0].modelAI?.trim()
  // @ts-expect-error Only the bookmarks tab has a tree.
  createElement(BookmarkTreeList, props.treeProps)
}

// The standalone AI editor maintains its own selection and mobile navigation.
createElement(TabAIConfigs, {
  store,
  settingItem: store.activeAIConfig || store.newAIConfig(),
  listProps: {
    store,
    type: 'aiConfigs',
    list: store.getSidebarList('aiConfigs'),
    shouldConfirmDel: true,
    onClickItem: (item: AIConfig | NewAIConfig) => item.modelAI?.trim()
  },
  colProps: { mobileView: 'menu', onBack: () => {}, hidePlaceholder: true, resizable: false },
  setSelection: item => item.modelAI?.trim()
})
