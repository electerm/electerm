import { auto } from '@electerm/manate/react'
import { lazy, Suspense, useEffect, useMemo, useState, type ComponentType, type CSSProperties, type ReactNode } from 'react'
import type { ClientStore } from '../../types/platform'
import { dropTab, isTabDrag, onTabDropRequest } from '../tabs/on-tab-drop.ts'
import Layout from '../layout/layout'
import { dismissLoading } from '../../common/dismiss-loading'
import FileInfoModalEntry from '../sftp/file-info-modal-entry'
import FileCompareModal from '../sftp/file-compare-modal'
import UpdateCheck from './upgrade'
import SettingModal from '../setting-panel/setting-modal'
import TextEditor from '../text-editor/text-editor-entry'
import Sidebar from '../sidebar'
import { TransferContext } from '../sidebar/transfer-modal'
import CssOverwrite from '../bg/css-overwrite'
import UiTheme from './ui-theme'
import TitleBarOverlay from './title-bar-overlay'
import CustomCss from '../bg/custom-css.tsx'
import TerminalInteractive from '../terminal/terminal-interactive'
import ConfirmModalStore from '../file-transfer/conflict-resolve.tsx'
import TransferQueue from '../file-transfer/transfer-queue'
import Remote2RemoteHandlers from '../file-transfer/remote2remote-handlers.tsx'
import TerminalCmdSuggestions from '../terminal/terminal-command-dropdown'
import TransportsActionStore from '../file-transfer/transports-action-store.tsx'
import classnames from 'classnames'
import ShortcutControl from '../shortcuts/shortcut-control.tsx'
import {
  footerHeight,
  isMac,
  isWin,
  remoteMonitorBarHeight,
  textTerminalBgValue
} from '../../common/constants'
import { isAIDisabled } from '../../common/ai-feature'
import { AgentApproval } from '../ai/agent-approval'
import { ConfigProvider } from 'antd'
import { NotificationContainer } from '../common/notification'
import RightSidePanel from '../side-panel-r/side-panel-r'
import CmdHistory from '../footer/cmd-history'
import QuickCommandsFooterBox from '../quick-commands/quick-commands-box'
import ConnectionHoppingWarning from './connection-hopping-warnning'
import SshConfigLoadNotify from '../ssh-config/ssh-config-load-notify'
import AIChat from '../ai/ai-chat-entry'
import InputContextMenu from '../common/input-context-menu'
import BookmarkFromHistoryModal from '../bookmark-form/bookmark-from-history-modal'
import '../bookmark-form/bookmark-shared.styl'
import AutoSync from '../setting-sync/auto-sync'
import { TransferConfirmation } from '../setting-sync/transfer-confirmation'
import BatchOpRunner from '../batch-op/batch-op-runner'
import UnixTimestampTooltip from '../terminal/unix-timestamp-tooltip'
import ImportProgress from '../common/import-progress.tsx'
import { pick } from 'lodash-es'
import deepCopy from 'json-deep-copy'
import { installTouchDrag } from '../../common/touch-drag.ts'
import { installPinchZoom } from '../../common/pinch-zoom.ts'
import * as appWindow from '../../services/window.ts'
import './touch-drag.styl'
import './wrapper.styl'
import TerminalInfo from '../terminal-info/terminal-info-entry'
import ShortcutBarEntry from '../terminal/shortcut-bar-entry'
import LazyBoundary, { PanelSuspense } from '../common/lazy-boundary'
import { isRemoteMonitorBarVisible } from '../remote-monitor/visibility'
import '../../common/fs.ts'
import { isMobileClient } from '../../common/mobile-client.ts'
import installAutoCapitalizeOff from '../../common/input-autocapitalize.ts'
import { initWidgetStyleHost } from '../../common/widget-style-host'
import './term-fullscreen.styl'

function lazyModal<Props extends object> (load: () => Promise<{ default: ComponentType<Props> }>) {
  return function LazyModal ({ onLoadError, ...props }: Props & { onLoadError?: (error: Error) => void }) {
    // React.lazy caches rejections, so give each opening a fresh component.
    const Modal = useMemo(() => lazy(load), [])
    return (
      <LazyBoundary onError={onLoadError}>
        <PanelSuspense>
          <Modal {...props as Props} />
        </PanelSuspense>
      </LazyBoundary>
    )
  }
}

const RemoteHost = lazyModal(() => import('../electerm-remote/remote-host'))
const LoadSshConfigs = lazyModal(() => import('../ssh-config/load-ssh-configs'))
const MoveItemModal = lazyModal(() => import('../tree-list/move-item-modal'))
const WorkspaceSaveModal = lazyModal(() => import('../tabs/workspace-save-modal'))
const ExportBookmarksModal = lazyModal(() => import('../bookmark-export/export-bookmarks-modal'))
const Resolutions = lazy(() => import('../rdp/resolution-edit'))
const InfoModal = lazy(() => import('../sidebar/info-modal'))
// window opacity is electron-only: lazy so the web app never loads the chunk
const Opacity = lazy(() => import('../common/opacity'))

export default auto(function Index (props: { store: ClientStore, startupFallback?: ReactNode }) {
  useEffect(installTouchDrag, [])
  useEffect(installPinchZoom, [])

  useEffect(() => {
    const { store } = props
    window.addEventListener('resize', store.onResize)
    setTimeout(store.triggerResize, 200)
    const { ipcOnEvent } = window.pre
    // widgets that restyle the app: their css is applied here, in the document
    // the user is looking at, on desktop and in the web app alike
    initWidgetStyleHost()
    ipcOnEvent('checkupdate', () => store.onCheckUpdate(true))
    ipcOnEvent('open-about', store.openAbout)
    ipcOnEvent('new-ssh', store.onNewSsh)
    ipcOnEvent('add-tab-from-command-line', store.addTabFromCommandLine)
    ipcOnEvent('open-tab', (e, parsed) => store.ipcOpenTab(parsed))
    ipcOnEvent('openSettings', store.openSetting)
    ipcOnEvent('selectall', store.selectall)
    appWindow.onFocus(store.focus)
    appWindow.onBlur(store.onBlur)
    appWindow.onZoomReset(store.onZoomReset)
    appWindow.onZoomIn(store.onZoomIn)
    appWindow.onZoomOut(store.onZoomout)
    appWindow.onConfirmExit(store.beforeExitApp)

    if (!window.et.isWebApp) {
      ipcOnEvent('tab-drop', onTabDropRequest)
    }
    document.addEventListener('drop', function (e) {
      if (!window.et.isWebApp && !e.defaultPrevented && isTabDrag(e.dataTransfer)) {
        dropTab(e)
      }
      e.preventDefault()
      e.stopPropagation()
    })
    document.addEventListener('dragover', function (e) {
      if (!window.et.isWebApp && e.dataTransfer && isTabDrag(e.dataTransfer)) {
        e.dataTransfer.dropEffect = 'move'
      }
      e.preventDefault()
      e.stopPropagation()
    })
    if (window.et.isWebApp) {
      window.onbeforeunload = store.beforeExit
    }
    store.isSecondInstance = appWindow.isSecondInstance()
    store.initData()
    store.checkForDbUpgrade()
    if (window.et.isWebApp) {
      store.checkPendingDeepLink()
      store.checkPendingVvFile()
    }
  }, [])

  // Track the actual input modality rather than a static capability probe:
  // a touch-capable laptop is a mouse machine until a real touch happens,
  // and a tablet stays touch even though it can also pair a mouse. Stored in
  // `store.isTouchDevice` (seeded false — no upfront probe, which only says
  // the screen *can* be touched, not what the user operates with); the
  // `is-touch-device` class drives always-visible hover-only action icons, so
  // it must follow the device the user is actually operating.
  useEffect(() => {
    const { store } = window
    const handlePointer = (e: globalThis.PointerEvent) => {
      const touch = e.pointerType === 'touch' || e.pointerType === 'pen'
      if (!touch && e.pointerType !== 'mouse') return
      // Scrolling and dragging can produce several pointermoves per frame.
      if (store.isTouchDevice === touch) return
      if (touch) {
        // same modality switch that sets store.isTouchDevice: install here,
        // before a tap on an input focuses it and iOS picks its keyboard mode
        installAutoCapitalizeOff()
      }
      store.isTouchDevice = touch
    }
    document.addEventListener('pointerdown', handlePointer)
    document.addEventListener('pointermove', handlePointer)
    return () => {
      document.removeEventListener('pointerdown', handlePointer)
      document.removeEventListener('pointermove', handlePointer)
    }
  }, [])

  const { store } = props
  const {
    configLoaded,
    showSshConfigModal,
    config,
    fullscreen,
    pinned,
    isSecondInstance,
    pinnedQuickCommandBar,
    quickCommandsInRightPanel,
    installSrc,
    fileTransfers,
    uiThemeConfig,
    transferToConfirm,
    openResolutionEdit,
    rightPanelTab,
    widgetInstances
  } = store
  // Keep the SSH preview alive after first use so closing it during Reload
  // cannot re-enable Import before the pending read finishes.
  const [sshConfigRequested, setSshConfigRequested] = useState(false)
  useEffect(() => {
    if (showSshConfigModal) setSshConfigRequested(true)
  }, [showSshConfigModal])
  const upgradeInfo: ClientStore['upgradeInfo'] = deepCopy(store.upgradeInfo)
  const remoteMonitorBarVisible = isRemoteMonitorBarVisible(store)
  const cls = classnames({
    loaded: configLoaded,
    'not-webapp': !window.et.isWebApp,
    // the frame is the system one (macOS traffic lights, Linux/Windows title
    // bar). Also true in Windows WCO mode, where the caption buttons are drawn
    // over the tab bar and there is no title strip: the UI asks "is there a
    // strip?" via store.hasNativeTitleStrip, not via this class.
    'system-ui': store.isSystemTitleBar,
    'not-system-ui': !store.isSystemTitleBar,
    wco: store.isWindowControlsOverlay,
    'is-mac': isMac,
    'not-mac': !isMac,
    'is-win': isWin,
    // The left sidebar dock is desktop-only (see sidebar/index.tsx). This
    // class drives the docked-layout CSS, so it has to follow the same gate as the
    // layout maths in layout.tsx, or a pin persisted from a desktop session
    // would restyle the mobile layout.
    pinned: pinned && !store.isMobile,
    'not-win': !isWin,
    // the pinned quick-command box only shapes the layout while it is actually
    // in the footer — docked in the right panel it renders there instead
    'qm-pinned': pinnedQuickCommandBar && !quickCommandsInRightPanel,
    fullscreen,
    'fs-with-footer': fullscreen && (store.inActiveFileManager
      ? store.transferCount > 0 || store.transferHistory.length > 0
      : store.inActiveTerminal),
    'is-main': !isSecondInstance,
    'mobile-client': isMobileClient(),
    'is-mobile': store.isMobile,
    'is-desktop': !store.isMobile,
    'is-touch-device': store.isTouchDevice,
    'remote-monitor-bar-on': remoteMonitorBarVisible
  })
  const ext1: { className: string, style: CSSProperties & Record<`--${string}`, string> } = {
    className: cls,
    style: {
      '--tabs-height': store.tabsHeight + 'px',
      '--left-side-bar-width': store.leftSideBarWidth + 'px',
      '--footer-stack-height': `${footerHeight + (remoteMonitorBarVisible ? remoteMonitorBarHeight : 0)}px`
    }
  }
  // Get active tab IDs
  const activeTabIds = [
    store.activeTabId0,
    store.activeTabId1,
    store.activeTabId2,
    store.activeTabId3
  ].filter(Boolean) // Remove empty strings

  const bgTabs = config.terminalBackgroundImagePath === 'index' ||
                  config.terminalBackgroundImagePath === 'randomShape' ||
                  config.terminalBackgroundImagePath === textTerminalBgValue
    ? store.getTabs().filter(tab => activeTabIds.includes(tab.id))
    : store.getTabs().filter(tab =>
      activeTabIds.includes(tab.id) && tab.terminalBackground?.terminalBackgroundImagePath
    )
  const confsCss = {
    ...pick(config, Object.keys(config).filter(key => key.startsWith('terminalBackground'))),
    activeTabIds,
    tabs: bgTabs.map(tab => {
      return {
        tabCount: tab.tabCount,
        terminalBackground: tab.terminalBackground,
        id: tab.id
      }
    })
  }
  const themeProps = {
    themeConfig: store.getUiThemeConfig()
  }
  const copiedTransfer: ClientStore['fileTransfers'] = deepCopy(fileTransfers)
  const sidebarProps = {
    ...pick(store, [
      'showModal',
      'showInfoModal',
      'openedSideBar',
      'settingTab',
      'settingItem',
      'isSyncingSetting',
      'leftSidePanelWidth',
      'maxLeftSidePanelWidth',
      'leftSideBarWidth',
      'sidebarPanelTab',
      'openWidgetsModal'
    ]),
    zoom: config.zoom,
    upgradeInfo,
    pinned,
    isMobile: store.isMobile,
    leftSideBarIcons: config.leftSideBarIcons,
    remoteConnectionCount: store.remoteSessions.length,
    remoteHostStep: store.remoteHost.step,
    widgetInstancesLength: widgetInstances.length
  }

  const infoModalProps = {
    ...pick(store, [
      'infoModalTab',
      'commandLineHelp'
    ]),
    installSrc,
    upgradeInfo: store.upgradeInfo
  }
  const conflictStoreProps = {
    fileTransferChanged: JSON.stringify(copiedTransfer),
    fileTransfers: copiedTransfer
  }
  const resProps = {
    resolutions: deepCopy(store.resolutions),
    openResolutionEdit
  }

  // Hidden panels don't need snapshots of the terminal or chat history on
  // each unrelated render. Keep the chat mounted across panel tab changes.
  const { rightPanelVisible } = store
  const rightPanelProps = {
    rightPanelVisible,
    rightPanelPinned: store.rightPanelPinned,
    rightPanelWidth: store.rightPanelWidth,
    maxRightPanelWidth: store.maxRightPanelWidth,
    title: rightPanelVisible ? store.rightPanelTitle : '',
    rightPanelTab,
    isMobile: store.isMobile
  }
  const sshConfigProps = {
    ...pick(store, [
      'settingTab',
      'showModal',
      'sshConfigs'
    ])
  }
  const warningProps = {
    hasOldConnectionHoppingBookmark: store.hasOldConnectionHoppingBookmark,
    configLoaded
  }
  const aiChatProps = rightPanelVisible && !isAIDisabled() && {
    aiChatHistory: store.aiChatHistory,
    activeAIConfig: store.activeAIConfig,
    selectedTabIds: store.batchInputSelectedTabIds,
    tabs: store.getTabs(),
    activeTabId: store.activeTabId,
    rightPanelTab,
    agentRunning: store.agentRunning,
    aiContextInfo: store.aiContextInfo,
    aiAutoCompress: store.aiAutoCompress,
    currentChatSessionId: store.currentChatSessionId,
    showChatSessions: store.showChatSessions
  }
  return (
    <ConfigProvider
      theme={uiThemeConfig}
    >
      <div {...ext1} ref={configLoaded || window.et.isWebApp ? dismissLoading : null}>
        <InputContextMenu />
        {!window.et.isWebApp && configLoaded && !isSecondInstance && <RemoteHost />}
        <ShortcutControl config={config} />
        <CssOverwrite
          {...confsCss}
          configLoaded={configLoaded}
        />
        {window.et.isWebApp
          ? null
          : (
            <LazyBoundary>
              <Suspense fallback={null}>
                <Opacity opacity={config.opacity} background={themeProps.themeConfig.main ?? ''} />
              </Suspense>
            </LazyBoundary>
            )}
        {(window.et.isWebApp || store.wsInited) && <TerminalInteractive />}
        <UiTheme
          {...themeProps}
        />
        {store.isWindowControlsOverlay && (
          <TitleBarOverlay {...themeProps} />
        )}
        <CustomCss customCss={config.customCss} configLoaded={configLoaded} />
        {store.textEditorRequested && (
          <TextEditor />
        )}
        <UpdateCheck
          skipVersion={config.skipVersion}
          upgradeInfo={upgradeInfo}
          installSrc={installSrc}
        />
        <FileInfoModalEntry />
        <FileCompareModal />
        <SettingModal store={store} />
        {store.openMoveModal && (
          <MoveItemModal store={store} onLoadError={() => { store.openMoveModal = false }} />
        )}
        <div
          id='outside-context'
        >
          {/* Wait for launch arguments before mounting terminals. Login has
              already dismissed the splash, so keep its window controls. */}
          {(window.et.isWebApp || configLoaded || store.startupFailed)
            ? (
              <TransferContext.Provider value={copiedTransfer}>
                <Sidebar {...sidebarProps} />
                <Layout store={store} />
              </TransferContext.Provider>
              )
            : props.startupFallback}
        </div>
        <ConfirmModalStore
          transferToConfirm={transferToConfirm}
        />
        <TransportsActionStore
          {...conflictStoreProps}
          config={config}
        />
        <Remote2RemoteHandlers />
        {openResolutionEdit && (
          <LazyBoundary>
            <PanelSuspense>
              <Resolutions {...resProps} />
            </PanelSuspense>
          </LazyBoundary>
        )}
        {store.showInfoModal && (
          <LazyBoundary>
            <PanelSuspense>
              <InfoModal {...infoModalProps} />
            </PanelSuspense>
          </LazyBoundary>
        )}
        <RightSidePanel {...rightPanelProps}>
          {aiChatProps && <AIChat {...aiChatProps} />}
          {rightPanelVisible && rightPanelTab === 'info' && (
            <TerminalInfo key={store.activeTabId} store={store} {...deepCopy(store.terminalInfoProps)} />
          )}
          {/* the cmd history panel has two homes; the footer popover is the
              other one, and both are the same component (see cmd-history.tsx) */}
          <CmdHistory store={store} inline />
          {/* same for the quick command panel: the footer box is the other home
              (see quick-commands-box.tsx) */}
          <QuickCommandsFooterBox store={store} inline />
        </RightSidePanel>
        <SshConfigLoadNotify {...sshConfigProps} />
        {sshConfigRequested && (
          <LoadSshConfigs
            showSshConfigModal={showSshConfigModal}
            sshConfigs={store.sshConfigs}
            onLoadError={() => {
              store.showSshConfigModal = false
              setSshConfigRequested(false)
            }}
          />
        )}
        <ConnectionHoppingWarning {...warningProps} />
        <TerminalCmdSuggestions activeTabId={store.activeTabId} />
        <TransferQueue />
        <TransferConfirmation />
        {!isAIDisabled() && <AgentApproval />}
        <AutoSync config={config} />
        {store.workspaceSaveModalVisible && (
          <WorkspaceSaveModal
            store={store}
            onLoadError={() => { store.workspaceSaveModalVisible = false }}
          />
        )}
        <BookmarkFromHistoryModal />
        {/* opened by the AI agent's export_bookmarks tool, see
            components/bookmark-export */}
        {store.bookmarkExport && (
          <ExportBookmarksModal
            request={store.bookmarkExport}
            onLoadError={() => { store.bookmarkExport = null }}
          />
        )}
        <NotificationContainer />
        <BatchOpRunner />
        <ImportProgress />
        <ShortcutBarEntry store={store} />
        <UnixTimestampTooltip />
      </div>
    </ConfigProvider>
  )
})
