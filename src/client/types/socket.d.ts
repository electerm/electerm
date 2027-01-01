export interface SocketConfig {
  host?: string
  port?: number
  tokenElecterm: string
  server?: string
  urlPath?: string
}

export interface FileSession {
  pid: string
  port?: number
  attachToken?: string
}

export type DesktopSession = FileSession & { attachToken: string }

export interface TerminalEndpoint extends FileSession {
  supportsShellIntegration?: boolean
  shareToken?: string
  supportsLocalCwd?: boolean
  supportsStartupCwd?: boolean
}

export type SendResult = void | false

export type SessionSocket = Pick<WebSocket,
  'close' | 'binaryType' | 'onerror' | 'onmessage' | 'onopen' | 'onclose' |
  'protocol' | 'readyState' | 'addEventListener' | 'removeEventListener' | 'url'> & {
  // A detached desktop session rejects the write. Do not broadcast it.
  send(data: Parameters<WebSocket['send']>[0]): SendResult
}

export type TerminalSocket = SessionSocket & {
  route?: string
  port?: MessagePort | null
  attached?: boolean
  moving?: boolean
  pendingInputBoundaries?: number
  markInputBoundary?(): void
  onTerminalDrain?: ((done: () => void) => void) | null
  canInterruptOutput?: ((incoming?: string) => boolean) | null
}

export type GraphicsRoute = 'vnc' | 'rdp' | 'spice'
export type GraphicsTarget<Route extends GraphicsRoute> = string | (Route extends 'vnc' ? SessionSocket : never)

export interface GraphicsSize {
  width: number
  height: number
}

export interface SocketError {
  message: string
  stack?: string
}

export type Reply<T, Failure = SocketError> =
  | { id?: string, data: T, error?: never }
  | { id?: string, data?: never, error: Failure }

// Worker listeners receive only the data field of a WebSocket MessageEvent.
export interface SocketMessage {
  data: string
}

export type SocketListener = (event: SocketMessage) => void

export interface CommonSocket<Failure = string | SocketError> {
  connected?: boolean
  pending?: ReadonlyMap<string, unknown>
  s(message: object): void
  once<T>(
    receive: (reply: Reply<T, Failure>) => void, id: string, reject?: (error: Error) => void
  ): void | Promise<void> | (() => void)
  addEventListener(type: 'message', listener: SocketListener): void
  removeEventListener(type: 'message', listener: SocketListener): void
  onclose?: () => void
  close(): void
}

export type FileSocket = CommonSocket<SocketError>
