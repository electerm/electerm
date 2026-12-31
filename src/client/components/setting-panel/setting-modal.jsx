/**
 * hisotry/bookmark/setting modal
 */

import { auto } from 'manate/react'
import { pick } from 'lodash-es'
import { Spin } from 'antd'
import { lazy } from 'react'
import SettingModal from './setting-wrap'
import LazyBoundary, { PanelSuspense } from '../common/lazy-boundary'
import ResponsiveTabs from '../common/responsive-tabs'
import { getAIConfigsLabel, isAIDisabled } from '../../common/ai-feature'
import {
  settingMap,
  modals,
  settingPanelMobileBreakpoint
} from '../../common/constants'
const panels = {
  [settingMap.quickCommands]: lazy(() => import('./tab-quick-commands')),
  [settingMap.triggers]: lazy(() => import('./tab-triggers')),
  [settingMap.bookmarks]: lazy(() => import('./tab-bookmarks')),
  [settingMap.setting]: lazy(() => import('./tab-settings')),
  [settingMap.terminalThemes]: lazy(() => import('./tab-themes')),
  [settingMap.profiles]: lazy(() => import('./tab-profiles')),
  [settingMap.widgets]: lazy(() => import('./tab-widgets')),
  [settingMap.aiConfigs]: lazy(() => import('./tab-ai-configs'))
}

const Loading = () => <div style={{ padding: 20, textAlign: 'center' }}><Spin /></div>

const e = window.translate

export default auto(function SettingModalWrap (props) {
  const selectItem = (item) => {
    window.store.setSettingItem(item)
    // narrow panels drill into the right col content after picking a menu
    // item — same 800px breakpoint as the setting panel media query
    if (window.store.innerWidth <= settingPanelMobileBreakpoint) {
      window.store.settingMobileView = 'content'
    }
  }

  function renderTabs () {
    const { store } = props
    const tabsShouldConfirmDel = [
      settingMap.bookmarks,
      settingMap.terminalThemes,
      settingMap.aiConfigs
    ]
    const { settingTab, settingItem } = store
    // Even a lazy component that renders null would request its chunk.
    const Panel = panels[settingTab]
    // settingSidebarList deep-copies the whole collection; the bookmarks tab
    // ignores `list` (it renders from treeProps), so skip it there — with
    // thousands of bookmarks that copy is the most expensive part of the render
    const list = settingTab === settingMap.bookmarks
      ? []
      : store.settingSidebarList
    const props0 = {
      store,
      activeItemId: settingItem.id,
      type: settingTab,
      onClickItem: selectItem,
      shouldConfirmDel: tabsShouldConfirmDel.includes(settingTab),
      list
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
    const treeProps = settingTab === settingMap.bookmarks && {
      ...props0,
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
    const items = [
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
    const tabsProps = {
      activeKey: settingTab,
      animated: false,
      items,
      onChange: store.handleChangeSettingTab,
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
        {Panel && (settingTab !== settingMap.aiConfigs || !isAIDisabled()) && (
          <LazyBoundary key={settingTab}>
            <PanelSuspense fallback={<Loading />}>
              <Panel
                listProps={props0}
                treeProps={treeProps}
                settingItem={settingItem}
                formProps={formProps}
                store={store}
                settingTab={settingTab}
              />
            </PanelSuspense>
          </LazyBoundary>
        )}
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
