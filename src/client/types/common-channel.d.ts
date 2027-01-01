import type { DataId } from '../common/bookmark-types'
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
  { command: 'add', tunnel: TunnelResults[number]['sshTunnel'] & { sshTunnel: string } } |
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

type Gist = { description: string, files: Record<string, { content: string }> }
type GistOperation<Id> =
  | { func: 'test', args: [] }
  | { func: 'getOne', args: [Id] }
  | { func: 'update', args: [Id, Gist] }

type WebdavOperation =
  | { func: 'test', args: [] }
  | { func: 'download', args: [] }
  | { func: 'upload', args: [Record<string, string>] }

type SyncRequest =
  | ({ type: 'webdav', token: string } & WebdavOperation)
  | ({ type: 'github' | 'gitee' } & GistOperation<string>)
  | ({ type: 'cloud' | 'custom', token: string } & GistOperation<string | undefined>)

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

// Inferring the request keeps reply types precise, but a bare generic
// parameter would also accept misspelled optional fields like timeoutMS.
type ActionFields<R extends CommonRequest> = keyof Extract<CommonRequest, { action: R['action'] }>
export type CheckedRequest<R extends CommonRequest> = R & NoInfer<Record<Exclude<keyof R, ActionFields<R>>, never>>

export type CommonReply<R extends CommonRequest> =
  R extends { action: 'sync' } & SyncRequest ? SyncReply<R> :
    R extends FileRequest ? ReturnType<FileCommands[R['func']]> :
      CommonActions[R['action']]['reply']
