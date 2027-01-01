// Only a move between desktop windows needs the transfer checks and xterm
// snapshot. Keep this off both the startup and local reorder paths.
import { pick } from 'lodash-es'
import deepCopy from 'json-deep-copy'
import { remoteDesktopTypes, terminalFtpType, terminalWebType } from '../common/constants'
import createTitle from '../common/create-title'
import generate from '../common/id-with-stamp'
import { isTabInUse } from '../common/tab-in-use'
import wait from '../common/wait'
import message from '../components/common/message'
import Modal from '../components/common/modal'
import { pendingTabMoves, getTerminalRef, getSftpRef, getRemoteViewerRef } from '../components/common/ref'
import { serializeForMove } from '../components/terminal/terminal-move.ts'
import { hasTabEditor } from '../components/text-editor/open-text-editor'
import { canMoveDuringCommands, captureSshSessionState, reopenedStatus } from './tab'
import { offeredTabs, transferTabs } from './transfer-list'
import type { Terminal } from '@xterm/xterm'
import type { SerializeAddon } from '@xterm/addon-serialize'
import type createSftp from '../common/sftp'
import type { FileSession, TerminalSocket } from '../types/socket'
import type { FtpSnapshot, MoveEndpoint, MoveInput, MovePosition, TabMovePayload, TerminalSnapshot } from '../types/tab-move'
import type { StoreTab } from './init-state'

interface MoveSocket {
  readyState: number
  suspendForMove(): false | Promise<boolean>
  finishMove(moved: boolean): void
}

interface TransferClient {
  isActive: boolean
  pendingMcpSelection?: { files: string[] } | { saveFolder: string } | null
}

// Only the fields used for handoff belong to the move contract.
export interface TerminalPane {
  // Registration precedes the lazy xterm import.
  term?: Terminal | null
  serializeAddon?: SerializeAddon | null
  props: { tab: StoreTab, getMovePreferences(): TerminalSnapshot['preferences'] }
  state: TerminalSnapshot['logging'] & {
    loading: boolean
    sessionStopped: boolean
    terminalError: { message: string } | null
    fontSizeChanged: boolean
  }
  initialCwd?: string
  localShell?: string
  encode?: string
  nextFeedAt?: number
  userTypeExitAt?: number
  isUserTypeExit(): boolean
  isViewPaused(): boolean
  invalidateImagePaste?: (() => void) | null
  attachAddon?: { getMoveInputState(): MoveInput, canSuspendForMove(): boolean } | null
  triggerManager?: { engine: { getMoveState(): TerminalSnapshot['triggers'] } } | null
  keywordAddon?: { getMoveState(): TerminalSnapshot['highlights'] } | null
  cmdAddon?: TerminalSnapshot['tracker'] | null
  startupQueue: TerminalSnapshot['startup'] & { running: boolean, queue: readonly unknown[] }
  zmodemClient?: TransferClient | null
  trzszClient?: TransferClient | null
  xmodemClient?: TransferClient | null
  sessionEndpoint?: FileSession
  socket?: MoveSocket | TerminalSocket | null
  fileSessionLifetime?: AbortController | null
}

type FtpClient = Awaited<ReturnType<typeof createSftp>>
export interface FilePane {
  state: FtpSnapshot['files'] & { remote: FtpSnapshot['remoteFiles'] }
  editingFile: boolean
  pendingFileActions: number
  remoteEditors?: { hasEdits(): boolean, setMoving(moving: boolean): void } | null
  sessionEndpoint?: FileSession
  sftp?: FtpClient | null
  ftpBusy?: boolean | number | Promise<unknown>
  ftpLifetime?: AbortController | null
}

const terminalRef: (id: string) => TerminalPane | undefined = getTerminalRef
const fileRef: (id: string) => FilePane | undefined = getSftpRef
const movingTabs = new Set<string>()

function hasEndpoint (endpoint?: FileSession): endpoint is MoveEndpoint {
  return !!endpoint?.attachToken
}

function isLiveFtp (pane?: FilePane): pane is FilePane & { sessionEndpoint: MoveEndpoint, sftp: FtpClient } {
  return hasEndpoint(pane?.sessionEndpoint) && !!pane?.sftp?.ws.connected
}

function confirmTabMove (tab: StoreTab, reconnect: boolean) {
  const warnings: string[] = []
  if (tab.type === terminalWebType) warnings.push('Moving this tab reopens its original URL. Unsaved changes and page navigation will be lost.')
  if (reconnect) warnings.push('Moving this tab will disconnect the current session and reconnect in the other window.')
  return new Promise<boolean>(resolve => {
    Modal.confirm({
      title: createTitle(tab),
      nativeDialog: true,
      focusCancel: true,
      content: warnings.join(' '),
      okText: reconnect ? 'Reconnect' : 'Move tab',
      cancelText: window.translate('cancel'),
      onOk: () => resolve(true),
      onCancel: () => resolve(false)
    })
  })
}

function getMoveSnapshot (pane: TerminalPane, tabId: string): TerminalSnapshot | undefined {
  if (!pane.term || !pane.serializeAddon || !pane.cmdAddon) return
  // The same shell (including a full-screen application) will continue
  // writing, so preserve both buffers and modes, irrespective of reload prefs.
  return {
    ...serializeForMove(pane.term, pane.serializeAddon),
    preferences: pane.props.getMovePreferences(),
    zoom: pane.state.fontSizeChanged ? pane.term.options.fontSize : null,
    files: pick(fileRef(pane.props.tab.id)?.state, ['localPath', 'remotePath']),
    initialCwd: pane.initialCwd,
    localShell: pane.localShell,
    encode: pane.encode,
    input: pane.attachAddon && {
      ...pane.attachAddon.getMoveInputState(),
      feedAt: window.store.tabActivity.get(pane.props.tab.id)?.at,
      nextFeedAt: pane.nextFeedAt,
      exitAt: pane.isUserTypeExit() ? pane.userTypeExitAt ?? 0 : 0
    },
    triggers: pane.triggerManager?.engine.getMoveState(),
    highlights: pane.keywordAddon?.getMoveState(),
    tracker: pick(pane.cmdAddon, ['cwd', 'shellIntegrationActive', 'powerShellVersion']),
    startup: pick(pane.startupQueue, ['shellInjected', 'shellType']),
    logging: pick(pane.state, ['saveTerminalLogToFile', 'addTimeStampToTermLog', 'logPath', 'logFileName', 'recording', 'recordingFilePath']),
    backgroundTasks: window.store.getMcpBackgroundTasks(tabId)
  }
}

export default async function moveTabToWindow (tabId: string, ticket: string | null, position?: MovePosition): Promise<boolean> {
  const { store, pre } = window
  const source = store.tabs.find(tab => tab.id === tabId)
  const cancel = () => ticket ? pre.runGlobalAsync('offerTab', ticket, null) : false
  if (!source || movingTabs.has(tabId) || pendingTabMoves.has(source)) return cancel()

  const files = () => fileRef(tabId)
  const isFtp = source.type === terminalFtpType
  const liveFtp = () => {
    const pane = isFtp ? files() : undefined
    return isLiveFtp(pane) ? pane : null
  }
  const canMove = () => {
    if (!canMoveDuringCommands(tabId)) return false
    const pane = files()
    if (hasTabEditor(tabId) || pane?.editingFile) {
      message.warning('Finish editing files before moving this tab.')
      return false
    }
    if (pane?.remoteEditors?.hasEdits()) {
      message.warning('Save and close files in external editors, then reload the remote pane before moving this tab.', 6)
      return false
    }
    // WebRTC peers and active file transfers have renderer-local state.
    if (getRemoteViewerRef(tabId)) {
      message.warning('Disconnect Electerm Remote before moving this tab to another window.')
      return false
    }
    const term = terminalRef(tabId)
    // A paused view can be the last copy of lines already scrolled out
    // of the live terminal. Keep that view and its selection intact.
    if (term?.isViewPaused()) {
      message.warning('Resume the paused terminal view before moving this tab.')
      return false
    }
    // The selected files already belong to this renderer while it waits
    // for the remote command to start the transfer handshake.
    const clients = [term?.zmodemClient, term?.trzszClient, term?.xmodemClient]
    if (pane?.pendingFileActions || term?.invalidateImagePaste || store.fileTransfers.some(t => transferTabs(t).includes(tabId)) ||
        clients.some(c => c?.isActive || c?.pendingMcpSelection)) {
      message.warning('Wait for file transfers to finish before moving this tab.')
      return false
    }
    return store.tabs.includes(source)
  }
  let socket: MoveSocket | undefined
  let ftpClient: FtpClient | undefined
  let editors: FilePane['remoteEditors']
  let moved = false
  movingTabs.add(tabId)
  try {
    // A fresh tab can still be negotiating login or running a startup
    // script. Never open a second connection or discard its queued input.
    const starting = () => {
      if (isFtp) return files()?.ftpBusy
      const term = terminalRef(tabId)
      return term && !term.state.sessionStopped && !term.state.terminalError &&
        (term.state.loading || term.startupQueue.running || term.startupQueue.queue.length)
    }
    if (!canMove()) return cancel()
    if (starting()) {
      for (let i = 0; i < 40 && starting(); i++) await wait(50)
      if (!canMove()) return cancel()
      if (starting()) {
        message.warning(isFtp
          ? 'Wait for FTP operations to finish before moving this tab.'
          : 'Wait for terminal startup to finish before moving this tab.')
        return cancel()
      }
    }
    // These viewers cannot detach from their renderer. Ask before ending
    // a live connection, including one that finishes login during the drag.
    const needsReconnect = () => (remoteDesktopTypes.has(source.type ?? '') || (isFtp && !liveFtp())) &&
      isTabInUse(source)
    const reconnect = needsReconnect()
    const confirm = reconnect || source.type === terminalWebType
    if (confirm) {
      if (ticket && !await pre.runGlobalAsync('setTabMoveConfirming', ticket, true)) return cancel()
      if (!await confirmTabMove(source, reconnect)) return cancel()
      if (ticket && !await pre.runGlobalAsync('setTabMoveConfirming', ticket, false)) return cancel()
      if (!canMove() || (isFtp && (starting() || (!reconnect && needsReconnect())))) return cancel()
    }
    if (!ticket) {
      ticket = await pre.runGlobalAsync('moveTabToNewWindow', position) || null
      // Login can take arbitrarily long. Keep typing and receiving output
      // in the original window until the destination actually asks for it.
      if (!ticket || !canMove() || starting() || (!reconnect && needsReconnect())) return cancel()
    }
    const term = terminalRef(tabId)
    const ftp = liveFtp()
    const endpoint = term?.sessionEndpoint
    const live = term && hasEndpoint(endpoint) && (source.enableSsh === false || term.socket?.readyState === WebSocket.OPEN)
    if (live && source.enableSsh !== false) {
      if (!term.attachAddon) return cancel()
      // Flush held input and finish the current character or ANSI command
      // before suspending. Recheck after draining data already in flight.
      for (let i = 0; i < 40 && term.attachAddon && !term.attachAddon.canSuspendForMove(); i++) await wait(50)
      const ready = () => {
        if (!canMove() || !term.attachAddon || term.sessionEndpoint !== endpoint) return false
        if (term.attachAddon.canSuspendForMove()) return true
        message.warning('The terminal is still processing input or output. Try moving the tab again.')
        return false
      }
      if (!ready() || !term.socket || !('suspendForMove' in term.socket)) return cancel()
      socket = term.socket
      if (!await socket.suspendForMove() || !ready()) return cancel()
    }
    const tab: StoreTab = deepCopy(source)
    delete tab._reloadState
    delete tab.isTransporting
    // The source window owns the timer for transient command badges.
    delete tab.mcpStatus
    tab.status = reopenedStatus(source)
    let offer: TabMovePayload
    if (ftp) {
      // LIST itself would authenticate again. Move the committed listing
      // with its paths and leave the account in the worker.
      const snapshot: FtpSnapshot = {
        files: pick(ftp.state, [
          'localPath', 'localKeyword', 'localShowHiddenFile', 'sortProp.local', 'sortDirection.local',
          'remotePath', 'remoteKeyword', 'remoteShowHiddenFile', 'sortProp.remote', 'sortDirection.remote',
          'searchType'
        ]),
        remoteFiles: ftp.state.remote
      }
      offer = { tab, endpoint: { ...ftp.sessionEndpoint, ftpId: ftp.sftp.id }, snapshot }
      // A late file operation would lose its reply when the claim closes
      // the source port. Keep the old client paused even after success.
      ftpClient = ftp.sftp
      ftpClient.moving = true
    } else if (live) {
      const snapshot = getMoveSnapshot(term, tabId)
      if (!snapshot) return cancel()
      offer = { tab, endpoint, snapshot }
    } else {
      // A stopped terminal or a renderer-owned viewer has no live port.
      tab.id = generate()
      const state = captureSshSessionState(source, store.config)
      if (state) tab._reloadState = state
      offer = { tab }
    }
    editors = files()?.remoteEditors
    editors?.setMoving(true)
    offeredTabs.add(tabId)
    moved = await pre.runGlobalAsync('offerTab', ticket, offer)
    if (!moved && confirm) message.warning('The tab could not be moved. The original session is still open.')
    if (moved) socket?.finishMove(true)
    if (moved && live) store.releaseMcpBackgroundTasks(tabId)
    if (moved && store.tabs.includes(source) && !getRemoteViewerRef(tabId)) {
      // A file-only tab's lifetime now belongs to the receiving window.
      if (ftp) ftp.ftpLifetime = null
      if (live) term.fileSessionLifetime = null
      store.delTab(tabId)
    }
    return !!moved
  } catch (err) {
    store.onError(err)
    return cancel()
  } finally {
    offeredTabs.delete(tabId)
    if (!moved) editors?.setMoving(false)
    if (!moved && ftpClient) ftpClient.moving = false
    if (!moved) socket?.finishMove(false)
    movingTabs.delete(tabId)
  }
}
