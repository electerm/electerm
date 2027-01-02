import type { Terminal } from '@xterm/xterm'
import type { CommandTrackerAddon } from '../components/terminal/command-tracker-addon'
import type { TransferDirection } from './sftp'

export interface TransferHost {
  term?: Pick<Terminal, 'write' | 'cols' | 'focus' | 'onWriteParsed'> | null
  cmdAddon?: Pick<CommandTrackerAddon, 'onPrompt'> | null
  sendControl?(data: string): void
}

// XMODEM receives have no size until the final block arrives.
interface TransferFile<Size> {
  name: string
  size: Size
  transferred: number
  type: TransferDirection
  path: string | null
}

export interface CurrentTransfer<Size> extends TransferFile<Size> {
  serverSpeed?: number
}

export interface TransferProgress<Size = number> extends TransferFile<Size> {
  speed: number
  percent?: number
}

export type TransferEvent<Size = number> =
  | { event: 'receive-start', message?: string, receiveId?: string }
  | { event: 'send-start', message?: string, directory?: boolean }
  | { event: 'file-start', name: string, size: Size }
  | ({ event: 'progress' } & TransferProgress<Size>)
  | { event: 'file-complete', name: string, path: string | null }
  | { event: 'session-end' }

export type ZmodemEvent =
  | TransferEvent
  | { event: 'file-prepared', name: string, path: string, size: number }
  | { event: 'file-skipped', name: string, message: string }
  | { event: 'transfer-error' | 'session-timeout', message: string }

export type XmodemEvent =
  | TransferEvent<number | null>
  | { event: 'session-error', error: string }
  | { event: 'auto-trigger-receive', name: string }
  | { event: 'auto-trigger-send' }

export interface TrzszCompletion {
  message?: string
  files?: string[]
  savePath?: string
  completedFiles?: { name: string, size: number, path?: string }[]
  totalBytes?: number
  totalElapsed?: number
  avgSpeed?: number
}

export type TrzszEvent =
  | TransferEvent
  | { event: 'file-count', count: number }
  | { event: 'file-size', name: string, size: number }
  | ({ event: 'session-complete' } & TrzszCompletion)
  | { event: 'session-error', error: string }
