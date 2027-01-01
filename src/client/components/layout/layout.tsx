import type { ClientStore } from '../../types/platform'
import type { StoreTab } from '../../store/init-state'
import { auto } from 'manate/react'
import Layouts from './layouts'
import TabsWrap from '../tabs/index'
import { isMac } from '../../common/platform.ts'
import {
  splitConfig, type SplitLayout,
  quickCommandBoxHeight,
  footerHeight,
  remoteMonitorBarHeight,
  shortcutBarHeight
} from '../../common/constants/layout.ts'
import layoutAlg from './layout-alg'
import { sessionSizes } from './session-size-alg'
import { getPaneRects, getTabBarLayout } from './layout-splits'
import Footer from '../footer/footer-entry'
import RemoteMonitorBar from '../remote-monitor/remote-monitor-bar-entry'
import { isRemoteMonitorBarVisible } from '../remote-monitor/visibility'
import SessionsWrap from '../session/sessions'
import QuickCommandsFooterBox from '../quick-commands/quick-commands-box'
import pixed from './pixed'
import { pick } from 'lodash-es'
import './layout.styl'

function supportedLayout (layout: string): layout is SplitLayout {
  return Object.hasOwn(splitConfig, layout)
}

export default auto(function Layout (props: { store: ClientStore }) {
  const { store } = props
  // A stored layout key can outlive a layout. Match the geometry fallback.
  const layout = supportedLayout(store.layout) ? store.layout : 'c1'
  const calcLayoutStyle = () => {
    const {
      width,
      height,
      isMobile,
      pinnedQuickCommandBar,
      quickCommandsInRightPanel,
      leftSidePanelWidth,
      leftSideBarWidth,
      pinned,
      rightPanelVisible,
      rightPanelPinned,
      rightPanelWidth,
      resizeTrigger,
      inActiveTerminal,
      shortcutBarVisible,
      shortcutBarKbOffset
    } = props.store
    const monitorHeight = isRemoteMonitorBarVisible(props.store) ? remoteMonitorBarHeight : 0
    // a pin left on while the panel is docked in the right side panel reserves
    // nothing: the footer box is not rendered then (quick-commands-box.tsx)
    const qmPinnedHeight = inActiveTerminal &&
      pinnedQuickCommandBar &&
      !quickCommandsInRightPanel
      ? quickCommandBoxHeight
      : 0
    const h = height - footerHeight - monitorHeight - qmPinnedHeight - (shortcutBarVisible ? shortcutBarHeight + shortcutBarKbOffset : 0) + resizeTrigger
    const l = pinned && !isMobile ? leftSideBarWidth + leftSidePanelWidth : leftSideBarWidth
    const r = rightPanelVisible && rightPanelPinned && !isMobile ? rightPanelWidth : 0
    return {
      height: h,
      top: 0,
      left: l,
      width: Math.max(0, width - l - r)
    }
  }

  const layoutSize = calcLayoutStyle()
  const {
    width,
    height
  } = layoutSize
  const pixedLayoutStyle = pixed(layoutSize)
  const splits = store.layoutSplits[layout]
  // Tab bars and session sizes need the same normalized pane boundaries.
  const panes = getPaneRects(layout, width, height, splits)
  const styles = layoutAlg(layout, width, height, splits, panes)
  const layoutProps = {
    store,
    layout,
    ...styles,
    splits,
    layoutStyle: { ...pixedLayoutStyle, '--sidebar-inset': pixedLayoutStyle.left }
  }
  const sizes = sessionSizes(panes)
  const leftControls = isMac && !store.isSystemTitleBar && !store.isMobile
    ? (window.et.isWebApp ? 42 : 72)
    : 0
  const tabBars = getTabBarLayout(styles.wrapStyles, layoutSize, leftControls)

  function renderSessions () {
    const {
      store
    } = props
    const { tabs } = store
    const tabsBatch: StoreTab[][] = []
    for (const tab of tabs) {
      let { batch } = tab
      // Guard against tabs with missing/invalid batch (e.g. created by
      // MCP/AI operations before sanitization). Route them to pane 0
      // instead of crashing or disappearing.
      batch = Number(batch)
      if (!Number.isInteger(batch) || batch < 0 || batch >= sizes.length) {
        batch = 0
      }
      if (!tabsBatch[batch]) {
        tabsBatch[batch] = []
      }
      tabsBatch[batch].push(tab)
    }
    return sizes.map((v, i) => {
      const sessProps = {
        batch: i,
        layout,
        currentBatchTabId: store[`activeTabId${i}`],
        ...v,
        ...tabBars[i],
        tabs: tabsBatch[i] || [],
        ...pick(store, [
          'isMaximized',
          'config',
          'resolutions',
          'fileOperation',
          'pinnedQuickCommandBar',
          'tabsHeight',
          'appPath',
          'leftSidePanelWidth',
          'addPanelWidth',
          'pinned',
          'openedSideBar',
          'isMobile'
        ])
      }
      return (
        <TabsWrap
          key={'sess' + i}
          {...sessProps}
        />
      )
    })
  }

  const footerProps = {
    store
  }
  const qmProps = {
    store
  }
  const sessionsProps = {
    styles: styles.wrapStyles,
    sizes,
    width,
    height,
    layoutStyle: pixedLayoutStyle,
    ...pick(store, [
      'activeTabId',
      'activeTabId0',
      'activeTabId1',
      'activeTabId2',
      'activeTabId3',
      'batch',
      'resolutions',
      'fileOperation',
      'file',
      'pinnedQuickCommandBar',
      'tabsHeight',
      'appPath',
      'leftSidePanelWidth',
      'pinned',
      'openedSideBar',
      'config',
      'fullscreen'
    ]),
    tabs: store.tabs,
    layout
  }
  return [
    <Layouts {...layoutProps} key='layouts'>
      {renderSessions()}
    </Layouts>,
    <SessionsWrap key='SessionsWrap' {...sessionsProps} />,
    <QuickCommandsFooterBox
      key='QuickCommandsFooterBox'
      {...qmProps}
    />,
    <RemoteMonitorBar
      key='RemoteMonitorBar'
      store={store}
      style={{ left: layoutSize.left, width, height: remoteMonitorBarHeight }}
    />,
    <Footer
      key='Footer'
      {...footerProps}
    />
  ]
})
