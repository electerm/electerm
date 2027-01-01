import type { DataId } from '../common/bookmark-types'
import type { SyncType } from '../common/constants/sync'
import type { Endpoint } from '../models/profile'
import type { StoreTab } from '../store/init-state'
import type { FileCommands, FileRequest } from './filesystem'
import type { TerminalEndpoint } from './socket'

export interface ExecOutput {
  stdout: string
  stderr: string
  exitCode: number | null
  timedOut: boolean
}

type TunnelResults = NonNullable<StoreTab['sshTunnelResults']>
export type TunnelRequest = { command: 'list' } |
  { command: 'add', tunnel: TunnelResults[number]['sshTunnel'] } |
  { command: 'start' | 'stop' | 'remove', tunnelId: DataId }

type AlgorithmLists = Record<'kex' | 'serverHostKey' | 'cipher' | 'hmac' | 'compress', string[]>
export interface AlgorithmChoices {
  defaults: AlgorithmLists
  supported: AlgorithmLists
}

export interface SyncResponse {
  id?: string
  html_url?: string
  files?: Record<string, { content: string }>
  error?: unknown
  storageWarning?: { kb: number, maxKb: number }
}

type GistProvider = Exclude<SyncType, 'webdav'>
type Gist = { description: string, files: Record<string, { content: string }> }

type SyncRequest =
  | { type: SyncType, func: 'test', args: [] }
  | { type: 'webdav', func: 'download', args: [] }
  | { type: 'webdav', func: 'upload', args: [Record<string, string>] }
  | { type: GistProvider, func: 'getOne', args: [string | undefined] }
  | { type: GistProvider, func: 'update', args: [string | undefined, Gist] }

type SyncReply<R extends SyncRequest> =
  R extends { func: 'test' } ? unknown :
    R extends { func: 'upload' } ? { success: true, error?: never } | { error: unknown } :
      R extends { func: 'update' } ? 'ok' | SyncResponse : SyncResponse

interface HttpRequest {
  options: {
    url: string
    action?: string
    method?: string
    headers?: Record<string, string>
    timeout?: number
  }
  proxy?: string
}

type Action<Request, Reply> = { request: Request, reply: Reply }
type Session = { pid: string }
type Command = Session & { cmd: string }

// The common socket and desktop port share the dispatch-center handlers.
// HTTP payloads and provider-specific token probes need decoding by the consumer.
interface CommonActions {
  fetch: Action<HttpRequest, unknown>
  fs: Action<FileRequest, unknown>
  sync: Action<SyncRequest & { token?: string, proxy?: string }, unknown>
  'create-terminal': Action<{ body: Endpoint & { uid: string }, sshPageOwner: string }, TerminalEndpoint>
  'test-terminal': Action<{ body: Endpoint }, boolean>
  'ssh-algorithms': Action<unknown, AlgorithmChoices>
  'supported-encodings': Action<{ labels: readonly string[] }, string[]>
  'manage-ssh-tunnel': Action<Session & { request: TunnelRequest, sshPageOwner: string }, TunnelResults>
  'resize-terminal': Action<Session & { cols: number, rows: number }, 'ok'>
  'toggle-terminal-log': Action<Session, 'ok'>
  'toggle-terminal-log-timestamp': Action<Session, 'ok'>
  'set-terminal-log-path': Action<Session & { logPath: string }, 'ok'>
  'start-terminal-log-file': Action<Session & { logFilePath: string, addTimeStampToTermLog: boolean }, 'ok'>
  'run-cmd': Action<Command, string>
  'exec-cmd': Action<Command & { timeoutMs?: number }, ExecOutput>
}

type CommonAction = keyof CommonActions
export type CommonRequest = {
  [K in CommonAction]: { action: K, id?: never } & CommonActions[K]['request']
}[CommonAction]
export type CommonReply<R extends CommonRequest> =
  R extends { action: 'sync' } & SyncRequest ? SyncReply<R> :
    R extends FileRequest ? ReturnType<FileCommands[R['func']]> :
      CommonActions[R['action']]['reply']
