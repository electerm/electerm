/**
 * session tabs component
 */

import { Component } from '@electerm/manate/react/class-components'
import React from 'react'
import type { ClientStore } from '../../types/platform'
import type { StoreTab } from '../../store/init-state'
import type { SplitLayout } from '../../common/constants/layout'
import runIdle from '../../common/run-idle'
import { tabsInDisplayOrder } from '../../common/tab-order'
import { throttle } from 'lodash-es'
import SessionList from './session-list'
import { refs } from '../common/ref'
import {
  LeftOutlined,
  RightOutlined
} from '@ant-design/icons'
import Tab from './tab'
import { clearTabPreview, dragOverStrip } from './tab-strip-drag.ts'
import LayoutMenu from './layout-menu'
import './tabs.styl'
import {
  tabWidth,
  tabMargin,
  extraTabWidth,
  windowControlWidth,
  getWindowControlsOverlayWidth,
  isMacJs
} from '../../common/constants'
import WindowControl from './window-control'
import AddBtn from './add-btn'
import AppDrag from './app-drag'
import NoSession from './no-session'
import classNames from 'classnames'

interface TabsProps extends Pick<ClientStore, 'config' | 'isMobile' | 'addPanelWidth' | 'tabs'> {
  batch: number
  layout: SplitLayout
  currentBatchTabId: string | undefined
  width: number
  height: number
  showLayoutMenu: boolean
  tabBarInset: number
}

interface TabBarStyle extends React.CSSProperties {
  '--wco-controls-width'?: string
  '--tab-controls-width'?: string
}

export default class Tabs extends Component<TabsProps, { overflow: boolean }> {
  domRef = React.createRef<globalThis.HTMLDivElement>()
  rowRef = React.createRef<globalThis.HTMLDivElement>()
  declare resizeObserver: globalThis.ResizeObserver
  declare observedRow?: globalThis.HTMLDivElement | null
  state = { overflow: false }

  componentDidMount () {
    refs.add(`tab-bar-${this.props.batch}`, this)
    this.resizeObserver = new ResizeObserver(this.updateOverflow)
    this.observeTabBar()
    // A restored layout can already have overflowing tabs on first mount.
    if (this.props.currentBatchTabId) this.adjustScroll()
  }

  componentDidUpdate (prevProps: TabsProps) {
    this.observeTabBar()
    if (
      prevProps.currentBatchTabId !== this.props.currentBatchTabId ||
      prevProps.width !== this.props.width ||
      (prevProps.tabs || []).length !== (this.props.tabs || []).length
    ) {
      this.adjustScroll()
    }
  }

  componentWillUnmount () {
    clearTabPreview(this.rowRef.current)
    refs.remove(`tab-bar-${this.props.batch}`)
    this.resizeObserver.disconnect()
    this.scrollByWheel.cancel()
  }

  observeTabBar () {
    const row = this.rowRef.current
    if (row === this.observedRow) return
    this.resizeObserver.disconnect()
    this.observedRow = row
    if (row && this.domRef.current) {
      this.resizeObserver.observe(row)
      this.resizeObserver.observe(this.domRef.current)
    }
    this.updateOverflow()
  }

  updateOverflow = () => {
    const row = this.rowRef.current
    const container = this.domRef.current
    const overflow = !!(row && container && this.props.tabs?.length && row.offsetWidth > container.clientWidth)
    if (overflow !== this.state.overflow) {
      this.setState({ overflow })
    }
  }

  modifier = (...args: Parameters<Tabs['setState']>) => {
    runIdle(() => this.setState(...args))
  }

  handleNewTab = () => {
    window.store.addTab(undefined, undefined, this.props.batch)
  }

  handleNewSsh = () => {
    window.store.onNewSsh()
  }

  handleAdd = (e: React.MouseEvent) => {
    if (e.target !== e.currentTarget) {
      return
    }
    window.store.addTab(
      undefined, undefined,
      this.props.batch
    )
  }

  handleTabAdd = () => {
    if (!window.store.hasNodePty) {
      window.store.onNewSsh()
      return
    }
    window.store.addTab(
      undefined, undefined,
      this.props.batch
    )
  }

  getSortedTabs = () => tabsInDisplayOrder(this.props.tabs || [], this.props.isMobile)

  adjustScroll = () => {
    if (this.props.isMobile || !this.domRef.current) {
      return
    }
    const { currentBatchTabId } = this.props
    const tabs = this.getSortedTabs()
    const index = tabs.findIndex(t => t.id === currentBatchTabId)
    const tabsDomWith = Array.from(
      this.domRef.current.querySelectorAll('.tab')
    ).slice(0, index + 2).reduce((prev, c) => {
      return prev + c.clientWidth
    }, 0)
    const w = (index + 1) * tabMargin + tabsDomWith
    const tabsInnerWidth = this.domRef.current.clientWidth
    const scrollLeft = w > tabsInnerWidth
      ? w - tabsInnerWidth
      : 0
    this.domRef.current.scrollTo({ left: scrollLeft, behavior: 'smooth' })
  }

  handleScrollLeft = () => {
    if (!this.domRef.current) {
      return
    }
    let { scrollLeft } = this.domRef.current
    scrollLeft = scrollLeft - tabMargin - tabWidth
    if (scrollLeft < 0) {
      scrollLeft = 0
    }
    this.domRef.current.scrollTo({ left: scrollLeft, behavior: 'smooth' })
  }

  handleScrollRight = () => {
    if (!this.domRef.current) {
      return
    }
    let { scrollLeft } = this.domRef.current
    scrollLeft = scrollLeft + tabMargin + tabWidth
    if (scrollLeft < 0) {
      scrollLeft = 0
    }
    this.domRef.current.scrollTo({ left: scrollLeft, behavior: 'smooth' })
  }

  handleWheelEvent = (e: React.WheelEvent<globalThis.HTMLDivElement>) => {
    // React bubbles events from portaled popups through the tab bar. Check
    // containment while currentTarget is still available, before throttling.
    if (!(e.target instanceof globalThis.Node) || !e.currentTarget.contains(e.target)) return
    // Leave horizontal gestures, Shift+wheel and shortcuts to their handlers.
    if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey ||
      Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return
    this.scrollByWheel(e.deltaY)
  }

  scrollByWheel = throttle((deltaY: number) => {
    if (this.state.overflow) {
      if (deltaY < 0) {
        this.handleScrollLeft()
      } else {
        this.handleScrollRight()
      }
    }
  }, 100, { leading: true, trailing: true })

  renderSessionList (tabs: StoreTab[]) {
    return (
      <SessionList
        tabs={tabs}
        isMobile={this.props.isMobile}
        config={this.props.config}
        batch={this.props.batch}
      />
    )
  }

  renderAddBtn = () => {
    const cls = classNames(
      'pointer tabs-add-btn font16',
      {
        empty: !this.props.tabs?.length
      }
    )
    return (
      <AddBtn
        className={cls}
        empty={!this.props.tabs?.length}
        batch={this.props.batch}
        addPanelWidth={this.props.addPanelWidth}
      />
    )
  }

  renderExtra (tabs: StoreTab[]) {
    return (
      <div className='tabs-extra pd1x'>
        {this.renderAddBtn()}
        <LeftOutlined
          className='mg1l iblock pointer font12 tab-scroll-icon'
          onClick={this.handleScrollLeft}
        />
        <RightOutlined
          className='mg1x iblock pointer font12 tab-scroll-icon'
          onClick={this.handleScrollRight}
        />
        {this.renderSessionList(tabs)}
      </div>
    )
  }

  renderContent (tabs: StoreTab[]) {
    const { showLayoutMenu, layout } = this.props
    const content = (
      <>
        {showLayoutMenu && <LayoutMenu key={layout} layout={layout} />}
        {this.renderContentInner(tabs)}
      </>
    )
    if (window.store.hasNativeTitleStrip) {
      return content
    }
    return <AppDrag>{content}</AppDrag>
  }

  renderContentInner (tabs: StoreTab[]) {
    const len = tabs.length
    const { overflow } = this.state
    return (
      <div
        className='tabs-inner'
        ref={this.domRef}
        data-touch-drop-group='tab'
        onDragOver={e => dragOverStrip(e, this.rowRef.current, this.props.batch)}
        onDrop={e => dragOverStrip(e, this.rowRef.current, this.props.batch)}
        onDragLeave={e => {
          if (!(e.relatedTarget instanceof globalThis.Node) || !e.currentTarget.contains(e.relatedTarget)) clearTabPreview(this.rowRef.current)
        }}
        onDragEnd={() => clearTabPreview(this.rowRef.current)}
      >
        <div
          className='tabs-wrapper relative'
          style={{ paddingRight: extraTabWidth }}
          onDoubleClick={this.handleAdd}
        >
          <div ref={this.rowRef} className={classNames('tabs-row', { overflow })}>
            {
              tabs.map((tab, i) => {
                const isLast = i === len - 1
                const tabProps = {
                  ...this.props,
                  tab,
                  isLast,
                  addTab: this.handleTabAdd,
                  tabIndex: i
                }
                return (
                  <Tab
                    {...tabProps}
                    key={tab.id}
                  />
                )
              })
            }
            {
              overflow
                ? null
                : this.renderAddBtn()
            }
          </div>
        </div>
      </div>
    )
  }

  shouldRenderWindowControl = () => {
    const { layout, batch } = this.props
    const batchToRender: Record<SplitLayout, number> = {
      c1: 0,
      c2: 1,
      c3: 2,
      r2: 0,
      r3: 0,
      c2x2: 1,
      c1r2: 1,
      r1c2: 0
    }
    return batch === batchToRender[layout]
  }

  // The pane whose tab bar sits under Windows' native caption buttons is the
  // same pane that owns the window controls; only it has to clear that strip.
  // The pinned right panel takes that role over: it is a full-height dock
  // owning the right column (layout.tsx reserves rightPanelWidth), so the
  // buttons land on the strip the panel reserves (side-panel-r/
  // right-side-panel.styl) and the tab bar stops at the panel's left edge.
  // Clearing the strip there protects nothing — it just leaves a dead gap the
  // width of the caption buttons at the end of the tab bar.
  wcoBarNeedsClearance = () => {
    const {
      isMobile,
      isWindowControlsOverlay,
      rightPanelPinned,
      rightPanelVisible
    } = window.store
    if (!isWindowControlsOverlay || !this.shouldRenderWindowControl()) {
      return false
    }
    const pinnedRightPanel = !isMobile && rightPanelVisible && rightPanelPinned
    return !pinnedRightPanel
  }

  tabBarProps (extra?: string) {
    const clearsOverlay = this.wcoBarNeedsClearance()
    const ownsTitleBar = this.shouldRenderWindowControl()
    const hasWindowControls = !isMacJs && !window.store.isSystemTitleBar && ownsTitleBar
    const style: TabBarStyle = { paddingLeft: this.props.tabBarInset }
    if (clearsOverlay) {
      style['--wco-controls-width'] = `${getWindowControlsOverlayWidth()}px`
    } else if (hasWindowControls) {
      style['--tab-controls-width'] = `${windowControlWidth}px`
    }
    return {
      className: classNames('tabs', extra, {
        'wco-bar': clearsOverlay,
        'has-drag-area': ownsTitleBar && !window.et.isWebApp && !window.store.hasNativeTitleStrip,
        'has-layout-menu': this.props.showLayoutMenu && !this.props.isMobile
      }),
      style,
      // React prop instead of a listener on the mount-time node: the tab bar
      // swaps its root DOM node when tabs go from empty to non-empty (the
      // .tabs-outer wrapper), which silently dropped the wheel handler.
      onWheel: this.handleWheelEvent
    }
  }

  renderWindowControl = () => {
    if (this.shouldRenderWindowControl()) {
      return (
        <WindowControl
          store={window.store}
        />
      )
    }
    return null
  }

  renderMobileTabsExtra (tabs: StoreTab[]) {
    return (
      <div className='mobile-tabs-extra'>
        {this.renderAddBtn()}
        {
          tabs.length
            ? this.renderSessionList(tabs)
            : null
        }
      </div>
    )
  }

  renderMobileTabsInner (currentTabEl: React.ReactNode) {
    const inner = (
      <div className='tabs-inner mobile-tabs-inner'>
        {currentTabEl}
      </div>
    )
    if (window.store.hasNativeTitleStrip) {
      return inner
    }
    return (
      <AppDrag>
        {inner}
      </AppDrag>
    )
  }

  renderMobileTabs () {
    const { tabs = [], currentBatchTabId } = this.props
    const tabIndex = tabs.findIndex(t => t.id === currentBatchTabId)
    const currentTab = tabs[tabIndex]
    const tabProps = {
      ...this.props,
      tab: currentTab,
      isLast: true,
      addTab: this.handleTabAdd,
      tabIndex
    }
    const currentTabEl = currentTab
      ? <Tab {...tabProps} key={currentTab.id} />
      : null
    return (
      <div {...this.tabBarProps('mobile-tabs')}>
        {this.renderMobileTabsInner(currentTabEl)}
        {this.renderMobileTabsExtra(tabs)}
        {this.renderWindowControl()}
      </div>
    )
  }

  renderTabs () {
    const { overflow } = this.state
    if (this.props.isMobile) {
      return this.renderMobileTabs()
    }
    const tabs = this.getSortedTabs()
    return (
      <div {...this.tabBarProps()}>
        {this.renderContent(tabs)}
        {
          this.renderWindowControl()
        }
        {overflow && this.renderExtra(tabs)}
      </div>
    )
  }

  renderNoSession = () => {
    return (
      <NoSession
        height={this.props.height}
        onNewTab={this.handleNewTab}
        onNewSsh={this.handleNewSsh}
        batch={this.props.batch}
      />
    )
  }

  render () {
    const {
      tabs
    } = this.props
    if (!tabs || !tabs.length) {
      return (
        <div className='tabs-outer'>
          {this.renderTabs()}
          {this.renderNoSession()}
        </div>
      )
    }
    return this.renderTabs()
  }
}
