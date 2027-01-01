/**
 * Settings modal
 */

import { auto } from '@electerm/manate/react'
import { pick } from 'lodash-es'
import { Spin } from 'antd'
import { lazy, type ComponentProps, type ComponentType, type ReactNode } from 'react'
import type { ClientStore } from '../../types/platform'
import SettingModal from './setting-wrap'
import LazyBoundary, { PanelSuspense } from '../common/lazy-boundary'
import ResponsiveTabs from '../common/responsive-tabs'
import { getAIConfigsLabel, isAIDisabled } from '../../common/ai-feature'
import {
  settingMap,
  modals,
  settingPanelMobileBreakpoint
} from '../../common/constants'

type PanelKey = Exclude<Parameters<ClientStore['handleChangeSettingTab']>[0], 'workspaces'>

const Loading = () => <div style={{ padding: 20, textAlign: 'center' }}><Spin /></div>

const e = window.translate

function selectItem (item: ClientStore['settingItem'], type?: PanelKey) {
  window.store.setSettingItem(item)
  // narrow panels drill into the right col content after picking a menu
  // item — same 800px breakpoint as the setting panel media query
  if (window.store.innerWidth <= settingPanelMobileBreakpoint) {
    window.store.settingMobileView = 'content'
  }
}

function getPanelProps (store: ClientStore, settingTab: PanelKey) {
  const tabsShouldConfirmDel: PanelKey[] = [
    settingMap.bookmarks,
    settingMap.terminalThemes,
    settingMap.aiConfigs
  ]
  const { settingItem } = store
  const common = {
    store,
    activeItemId: settingItem.id,
    onClickItem: selectItem,
    shouldConfirmDel: tabsShouldConfirmDel.includes(settingTab)
  }
  const { bookmarks, bookmarkGroups, widgetInstances } = store
  const formProps = {
    store,
    formData: settingItem,
    type: settingTab,
    hide: store.hideSettingModal,
    ...pick(store, [
      'currentBookmarkGroupId',
      'config'
    ]),
    bookmarkGroups,
    bookmarks,
    widgetInstancesLength: widgetInstances.length,
    serials: store.serials,
    loaddingSerials: store.loaddingSerials
  }
  function panel<T extends PanelKey, Rows extends readonly unknown[]> (type: T, list: Rows) {
    return { store, settingTab: type, settingItem, listProps: { ...common, type, list }, formProps }
  }
  // Skip copying the full bookmark list. The tree reads the original rows.
  if (settingTab === settingMap.bookmarks) {
    const props = panel(settingTab, [])
    const treeProps = {
      ...props.listProps,
      bookmarkSelectMode: store.bookmarkSelectMode,
      bookmarkGroups,
      bookmarksMap: store.bookmarksMap,
      bookmarks,
      currentBookmarkGroupId: formProps.currentBookmarkGroupId,
      config: formProps.config,
      ...pick(store, [
        'checkedKeys',
        'expandedKeys',
        'leftSidePanelWidth',
        'initLoadingData'
      ])
    }
    return { ...props, treeProps }
  }
  // Keep each table key paired with the row type returned by the store.
  // Only the settings and widget menus prepend a draft to their rows.
  function table<T extends Exclude<PanelKey, 'setting' | 'widgets' | 'bookmarks'>> (type: T) {
    return panel(type, store.getSidebarList(type))
  }
  switch (settingTab) {
    case settingMap.setting: return panel(settingTab, store.settingSidebarList)
    case settingMap.widgets: return panel(settingTab, store.settingSidebarList)
    case settingMap.terminalThemes: return table(settingMap.terminalThemes)
    case settingMap.aiConfigs: return table(settingMap.aiConfigs)
    case settingMap.quickCommands: return table(settingMap.quickCommands)
    case settingMap.profiles: return table(settingMap.profiles)
    case settingMap.triggers: return table(settingMap.triggers)
  }
}

export type SettingsTabProps = ReturnType<typeof getPanelProps>

const panels = {
  [settingMap.quickCommands]: lazy(() => import('./tab-quick-commands')),
  [settingMap.triggers]: lazy(() => import('./tab-triggers')),
  [settingMap.bookmarks]: lazy(() => import('./tab-bookmarks')),
  [settingMap.setting]: lazy(() => import('./tab-settings')),
  [settingMap.terminalThemes]: lazy(() => import('./tab-themes')),
  [settingMap.profiles]: lazy(() => import('./tab-profiles')),
  [settingMap.widgets]: lazy(() => import('./tab-widgets')),
  [settingMap.aiConfigs]: lazy(() => import('./tab-ai-configs'))
} satisfies Record<PanelKey, ComponentType<SettingsTabProps>>

function isPanelKey (key: string): key is PanelKey {
  return Object.hasOwn(panels, key)
}

export default auto(function SettingModalWrap (props: { store: ClientStore }) {
  function renderTabs () {
    const { store } = props
    const { settingTab } = store
    function renderPanel () {
      // Even a lazy component that renders null would request its chunk.
      if (!isPanelKey(settingTab) || (settingTab === settingMap.aiConfigs && isAIDisabled())) return null
      const Panel = panels[settingTab]
      return (
        <LazyBoundary key={settingTab}>
          <PanelSuspense fallback={<Loading />}>
            <Panel {...getPanelProps(store, settingTab)} />
          </PanelSuspense>
        </LazyBoundary>
      )
    }

    const items: { key: PanelKey, label: ReactNode, children?: null }[] = [
      {
        key: settingMap.bookmarks,
        label: e(settingMap.bookmarks),
        children: null
      },
      {
        key: settingMap.setting,
        label: e(settingMap.setting),
        children: null
      },
      {
        key: settingMap.terminalThemes,
        label: e('uiThemes'),
        children: null
      },
      {
        key: settingMap.quickCommands,
        label: e(settingMap.quickCommands),
        children: null
      },
      {
        key: settingMap.triggers,
        label: <span>{e('triggers')} <sup>Beta</sup></span>,
        children: null
      },
      {
        key: settingMap.profiles,
        label: e(settingMap.profiles),
        children: null
      },
      {
        key: settingMap.widgets,
        label: <>{e(settingMap.widgets)} <sup>Beta</sup></>,
        children: null
      }
    ]
    if (!isAIDisabled()) {
      items.push({ key: settingMap.aiConfigs, label: getAIConfigsLabel() })
    }
    const tabsProps: ComponentProps<typeof ResponsiveTabs> = {
      activeKey: settingTab,
      animated: false,
      items,
      onChange: key => {
        if (isPanelKey(key)) store.handleChangeSettingTab(key)
      },
      destroyOnHidden: true,
      className: 'setting-tabs',
      type: 'line',
      // the panel turns into a phone style drill-down at 800px (same
      // breakpoint as the media query in setting-wrap.styl), collapse the tab
      // bar there too instead of letting antd hide the overflow tabs
      isMobile: store.innerWidth <= settingPanelMobileBreakpoint
    }
    return (
      <>
        <ResponsiveTabs
          {...tabsProps}
        />
        {renderPanel()}
      </>
    )
  }

  const {
    showModal,
    hideSettingModal,
    innerWidth,
    hasNativeTitleStrip
  } = props.store
  const show = showModal === modals.setting
  if (!show) {
    return null
  }
  return (
    <SettingModal
      onCancel={hideSettingModal}
      visible={show}
      hasNativeTitleStrip={hasNativeTitleStrip}
      innerWidth={innerWidth}
    >
      {renderTabs()}
    </SettingModal>
  )
})
