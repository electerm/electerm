/**
 * ws function for sftp/file transfer communication
 */

import generate from './uid.ts'
import wait from './wait.ts'
import { pick } from 'lodash-es'
import type { CommonSocket, DesktopSession, FileSession, FileSocket, Reply, SocketConfig, SocketError, SocketListener, SocketMessage } from '../types/socket'

type Channel = 'common' | 'sftp' | 'transfer'
type ChannelSocket<T extends Channel> = CommonSocket<SocketError | (T extends 'common' ? string : never)>
// Web hosts supply their own worker and may use a different subset of the
// connection settings. Keep forwarding only the fields the host provided.
export type WorkerRequest =
  | { action: 'create', type: Channel, id: string, persist?: boolean, args: [Channel, string, string, Partial<SocketConfig>] }
  | { action: 's', wsId: string, args: [object] }
  | { action: 'once', wsId: string, id: string }
  | { action: 'addEventListener' | 'removeEventListener', wsId: string, id: string, type: 'message' }
  | { action: 'close', wsId: string }

interface WorkerResponse {
  id: string
  action?: 'create' | 'close'
  persist?: boolean
  data?: unknown
}

// Each id selects either a socket creation promise or a typed RPC callback.
interface Pending {
  resolve(value: unknown): void
  reject?(error: Error): void
}

function send (data: WorkerRequest) {
  window.worker!.postMessage(data)
}

class Ws implements FileSocket {
  declare id: string
  declare persist: boolean
  connected = true
  declare closed?: boolean
  declare cb?: SocketListener
  declare eids?: Set<string>
  declare cbToId?: Map<SocketListener, string>

  constructor (id: string, persist?: boolean) {
    this.id = id
    this.persist = !!persist
  }

  // A large directory can have thousands of concurrent stat requests.
  // Removing one reply must not scan all the others.
  onceIds = new Set<string>()

  s (data: object) {
    send({
      action: 's',
      args: [data],
      wsId: this.id
    })
  }

  // `onClose` is optional: called if the socket goes away before the answer
  // arrives. Without it the caller's promise is dropped by clearOnces() and
  // never settles -- the UI shows a spinner forever.
  async once<T> (func: (reply: Reply<T>) => void, id: string, onClose?: (error: Error) => void) {
    const maxWait = 300
    let waited = 0
    while (this.closed) {
      if (++waited >= maxWait) {
        console.warn('ws once timeout waiting for reconnection', id)
        return
      }
      await wait(100)
    }
    this.onceIds.add(id)
    onces[id] = {
      resolve: (...args: [Reply<T>]) => {
        func(...args)
        delete onces[id]
        this.onceIds.delete(id)
      },
      reject: (err) => {
        onClose && onClose(err)
        delete onces[id]
        this.onceIds.delete(id)
      }
    }
    send({
      id,
      wsId: this.id,
      action: 'once'
    })
  }

  addEventListener (type: 'message' = 'message', cb = this.cb) {
    if (!cb) return
    this.cb = cb
    const id = generate()
    if (!this.eids) {
      this.eids = new Set()
    }
    if (!this.cbToId) {
      this.cbToId = new Map()
    }
    this.eids.add(id)
    this.cbToId.set(cb, id)
    persists[id] = {
      resolve: cb
    }
    send({
      id,
      wsId: this.id,
      type,
      action: 'addEventListener'
    })
  }

  removeEventListener (type: 'message', cb: SocketListener) {
    if (this.cb === cb) this.cb = undefined
    if (!this.cbToId || !this.cbToId.has(cb)) {
      return
    }
    const id = this.cbToId.get(cb)!
    this.cbToId.delete(cb)
    this.eids!.delete(id)
    delete persists[id]
    send({
      id,
      wsId: this.id,
      type,
      action: 'removeEventListener'
    })
  }

  onclose () {

  }

  clearOnces () {
    if (this.eids) {
      for (const eid of this.eids) {
        delete persists[eid]
      }
      this.eids.clear()
    }
    if (this.cbToId) {
      this.cbToId.clear()
    }
    const ids = [...this.onceIds]
    this.onceIds.clear()
    ids.forEach(k => {
      const pending = onces[k]
      // A pending request can no longer be answered on a dead socket. Settle it
      // as an error instead of deleting it: a deleted entry leaves the caller's
      // promise pending forever (the sftp panel and the AI agent both await it).
      if (pending && pending.reject) {
        pending.reject(new Error('Connection closed before the request completed'))
      }
      delete onces[k]
    })
  }

  close () {
    this.connected = false
    this.onclose()
    if (this.persist) {
      this.closed = true
      return
    }
    this.clearOnces()
    send({
      action: 'close',
      wsId: this.id
    })
    delete wss[this.id]
  }
}

const onces: Partial<Record<string, Pending>> = {}
const wss: Partial<Record<string, Ws>> = {}
const persists: Partial<Record<string, { resolve: SocketListener }>> = {}

function onEvent (e: globalThis.MessageEvent<WorkerResponse>) {
  if (!e || !e.data) {
    return false
  }
  const {
    id,
    data,
    action,
    persist
  } = e.data
  if (wss[id] && action === 'close') {
    const ws = wss[id]
    ws.connected = false
    ws.onclose()
    ws.clearOnces()
    if (ws.persist) {
      ws.closed = true
      // A retained socket can close again before its replacement opens.
      // Settle the create promise so later requests can retry.
      if (onces[id]) {
        onces[id].resolve(undefined)
        delete onces[id]
      }
    } else {
      delete wss[id]
    }
    return
  }
  if (persists[id]) {
    persists[id].resolve(data as SocketMessage)
  } else if (onces[id]) {
    if (action === 'create') {
      if (!wss[id]) {
        wss[id] = new Ws(id, persist)
      } else {
        wss[id].addEventListener()
        wss[id].closed = false
        wss[id].connected = true
      }
      onces[id].resolve(wss[id])
    } else {
      onces[id].resolve(data)
    }
    delete onces[id]
  }
  return undefined
}

window.worker?.addEventListener('message', onEvent)

function hasAttachToken (session?: FileSession): session is DesktopSession {
  return !!session?.attachToken
}

export default <T extends Channel> (
  type: T, id: string, sftpId = '', persist?: boolean, port?: number, session?: FileSession
): Promise<ChannelSocket<T> | undefined> => {
  if ((type === 'sftp' || type === 'transfer') && window.et?.openFileSocket) {
    if (!hasAttachToken(session)) return Promise.reject(new Error('Desktop file session unavailable'))
    const query = type === 'transfer' ? { sftpId } : {}
    return window.et.openFileSocket(session, { route: type, id, query, protocols: [] })
  }
  if (!window.worker) return Promise.reject(new Error('Unsupported session channel: ' + type))
  const opts = pick(window.store.config, [
    'host',
    'port',
    'tokenElecterm',
    'server',
    'urlPath'
  ])
  if (port) {
    opts.port = port
  }
  return new Promise<ChannelSocket<T> | undefined>((resolve) => {
    send({
      id,
      action: 'create',
      persist,
      type,
      args: [
        type,
        id,
        sftpId,
        opts
      ]
    })
    onces[id] = {
      resolve
    }
  })
}
