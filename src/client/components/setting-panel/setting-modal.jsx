/**
 * hisotry/bookmark/setting modal
 */

import { auto } from 'manate/react'
import { pick } from 'lodash-es'
import { Spin } from 'antd'
import { lazy, Suspense } from 'react'
import SettingModal from './setting-wrap'
import LazyBoundary from '../common/lazy-boundary'
import ResponsiveTabs from '../common/responsive-tabs'
import { getAIConfigsLabel, isAIDisabled } from '../../common/ai-feature'
import {
  settingMap,
  modals,
  settingPanelMobileBreakpoint
} from '../../common/constants'
const TabBookmarks = lazy(() => import('./tab-bookmarks'))
const TabQuickCommands = lazy(() => import('./tab-quick-commands'))
const TabSettings = lazy(() => import('./tab-settings'))
const TabThemes = lazy(() => import('./tab-themes'))
const TabProfiles = lazy(() => import('./tab-profiles'))
const TabWidgets = lazy(() => import('./tab-widgets'))
const TabAIConfigs = lazy(() => import('./tab-ai-configs'))
const TabTriggers = lazy(() => import('./tab-triggers'))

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
    const { settingTab, settingItem, bookmarkSelectMode } = store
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
      isMobile: store.isMobile,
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
    const treeProps = {
      ...props0,
      bookmarkSelectMode,
      bookmarkGroups,
      bookmarkGroupTree: store.bookmarkGroupTree,
      bookmarksMap: store.bookmarksMap,
      bookmarks,
      ...pick(store, [
        'currentBookmarkGroupId',
        'config',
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
        <LazyBoundary>
          <Suspense fallback={<Loading />}>
            <TabQuickCommands
              listProps={props0}
              settingItem={settingItem}
              formProps={formProps}
              store={store}
              settingTab={settingTab}
            />
            <TabTriggers
              listProps={props0}
              settingItem={settingItem}
              store={store}
              settingTab={settingTab}
            />
            <TabBookmarks
              treeProps={treeProps}
              settingItem={settingItem}
              formProps={formProps}
              settingTab={settingTab}
            />
            <TabSettings
              listProps={props0}
              settingItem={settingItem}
              settingTab={settingTab}
              store={store}
            />
            <TabThemes
              listProps={props0}
              settingItem={settingItem}
              formProps={formProps}
              store={store}
              settingTab={settingTab}
            />
            <TabProfiles
              listProps={props0}
              settingItem={settingItem}
              formProps={formProps}
              store={store}
              settingTab={settingTab}
            />
            <TabWidgets
              listProps={props0}
              settingItem={settingItem}
              formProps={formProps}
              store={store}
              settingTab={settingTab}
            />
            {settingTab === settingMap.aiConfigs && !isAIDisabled() && (
              <TabAIConfigs
                listProps={props0}
                settingItem={settingItem}
                store={store}
              />
            )}
          </Suspense>
        </LazyBoundary>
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
