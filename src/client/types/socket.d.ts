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

export type Reply<T> =
  | { id?: string, data: T, error?: never }
  | { id?: string, data?: never, error: { message: string, stack?: string } }

// Worker listeners receive only the data field of a WebSocket MessageEvent.
export interface SocketMessage {
  data: string
}

export type SocketListener = (event: SocketMessage) => void

export interface CommonSocket {
  connected?: boolean
  pending?: ReadonlyMap<string, unknown>
  s(message: object): void
  once<T>(
    receive: (reply: Reply<T>) => void, id: string, reject?: (error: Error) => void
  ): void | Promise<void> | (() => void)
  addEventListener(type: 'message', listener: SocketListener): void
  removeEventListener(type: 'message', listener: SocketListener): void
  onclose?: () => void
  close(): void
}

export type FileSocket = CommonSocket
