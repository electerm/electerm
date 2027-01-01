import type { IMarker, Terminal } from '@xterm/xterm'
import type { CommandTrackerAddon } from '../components/terminal/command-tracker-addon'
import type { BroadcastTarget } from '../components/terminal/startup-broadcast'
import type { Executables } from '../models/session-types'
import type { StoreTab } from '../store/init-state'
import type { BookmarkFormValues } from './bookmark-form'
import type { StoreConfig } from './platform'
import type { SendResult, SessionSocket } from './socket'

export type StartupInput = string | Uint8Array<ArrayBuffer>

export interface StartupSubmissions {
  marker?: IMarker
  count: number
  repaint: boolean
}

// Only the live attach addon's startup hooks cross the lazy xterm boundary.
export interface StartupAddon {
  term?: Pick<Terminal, 'registerMarker'> | null
  socket?: { readyState: number, moving?: boolean, attached?: boolean } | null
  disposed: boolean
  hasReceivedInitialData: boolean
  outputSuppressed: boolean
  onSuppressionEndCallback: ((confirmed?: boolean) => void) | null
  onInitialData(callback: () => void): void
  getLastOutputTime(): number
  getStartupOutput(): string
  waitForOutputIdle(options: { idleMs: number, timeoutMs: number }): Promise<boolean>
  startOutputSuppression(timeout: number, onEnd: (confirmed?: boolean) => void, discardOnTimeout: boolean): void
  stopOutputSuppression(discard: boolean): void
  readonly currentPromptLength: number
  matchesExpectPrompt(prompt: string, receivedChars: number): boolean | null
  _passwordPromptDetected: boolean
  _startupAuthInputActive: boolean
  _bufferChars: number
  _awaitingOutput: boolean
  _lastInputTime: number
  _pendingInputLength: number
  _pendingInputUnknown: boolean
  _pendingWrite: (() => void) | null
  _drainOutput(done: () => void): void
  _isAuthPrompt(): boolean
  _lineHasUnsubmittedInput(): boolean
  _captureStartupInput(data: StartupInput, options: { fromTerminal: boolean }): boolean
  _sendData(data: StartupInput, startupWrite?: boolean, fromTerminal?: boolean): SendResult
  sendToServer(data: StartupInput): SendResult
}

export interface StartupHost {
  props: {
    tab: StoreTab & Pick<BookmarkFormValues, 'startDirectory' | 'runScripts'>
    config: Executables & Pick<StoreConfig, 'startDirectoryLocal' | 'restoreTerminalSessionOnReload' | 'showCmdSuggestions'>
    sftpPathFollowSsh?: boolean
  }
  attachAddon?: StartupAddon | null
  cmdAddon?: Pick<CommandTrackerAddon, 'getCwd' | 'onPrompt' | 'currentCommand' | 'hasShellIntegration' | 'isAtTrackedPrompt'> | null
  term?: Pick<Terminal, 'buffer'> | null
  startupQueue?: { running: boolean }
  state?: { sessionStopped?: boolean }
  socket?: Pick<SessionSocket, 'readyState' | 'send' | 'addEventListener' | 'removeEventListener'> | null
  pid?: string
  localShell?: string
  onClose?: boolean
  onZmodem?: boolean
  supportsStartupCwd?: boolean
  supportsLocalCwd?: boolean
  sessionEndpoint?: { supportsShellIntegration?: boolean }
  sendingBatchInput?: boolean
  sendControl?(data: string): SendResult
  broadcastSocketData(data: StartupInput, targets: BroadcastTarget[]): void
  setInitialCwd?(cwd: string): void
  isLocal?(): boolean
  isSsh?(): boolean
  isSerial?(): boolean
  isTelnet?(): boolean
  isShellTerminal?(): boolean
}
