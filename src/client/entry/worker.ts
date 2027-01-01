/**
 * web worker
 */

// Keep this a classic worker script even when served directly in development.
type WorkerRequest = import('../common/ws').WorkerRequest
type CreateArgs = Extract<WorkerRequest, { action: 'create' }>['args']
type WorkerResponse =
  | { action: 'worker-init' }
  | { action: 'create', id: string, persist?: boolean }
  | { action: 'close', id: string }
  | { wsId: string, id: string, data: unknown }

type ReplyCallback = (reply: unknown) => void

interface WorkerSocket extends WebSocket {
  id: string
  dup?: boolean
  s(message: object): void
  once(callback: ReplyCallback, id: string): void
  onceCbs: Map<string, ReplyCallback>
  cbs?: Partial<Record<string, (event: MessageEvent<string>) => void>>
}

const insts: Partial<Record<string, WorkerSocket>> = {}
Object.assign(self, { insts })

function createWs ([type, id, sftpId = '', config]: CreateArgs) {
  const { host, port, tokenElecterm } = config
  const wsUrl = `ws://${host}:${port}/${type}/${id}?&sftpId=${sftpId}&token=${tokenElecterm}`
  const ws: WorkerSocket = Object.assign(new WebSocket(wsUrl), {
    id,
    s (msg: object) {
      try {
        ws.send(JSON.stringify(msg))
      } catch (e) {
        console.error('ws send error', e)
      }
    },
    onceCbs: new Map<string, ReplyCallback>(),
    once (callback: ReplyCallback, id: string) {
      if (ws.onceCbs.size === 0) {
        ws.addEventListener('message', onOnceMessage)
      }
      ws.onceCbs.set(id, callback)
    }
  })
  // One shared `message` listener that dispatches by id, attached only while at
  // least one call is pending. It used to add a listener per pending call and
  // JSON.parse the payload inside each of them, so K concurrent calls made every
  // incoming message be parsed K times (O(K^2) per burst). Listing a folder fired
  // ~2 calls per directory entry (stat + lstat, see getLocalFileInfo), so a few
  // thousand entries meant tens of millions of parses and a multi-second freeze.
  // The list is now a single batched call, but any future burst benefits from
  // the linear dispatch.
  const onOnceMessage = (evt: MessageEvent<string>) => {
    const arg: { id: string } = JSON.parse(evt.data)
    const cb = ws.onceCbs.get(arg.id)
    if (!cb) {
      return
    }
    ws.onceCbs.delete(arg.id)
    if (ws.onceCbs.size === 0) {
      ws.removeEventListener('message', onOnceMessage)
    }
    cb(arg)
  }
  const dropOnces = () => {
    ws.onceCbs.clear()
    ws.removeEventListener('message', onOnceMessage)
  }
  ws.onclose = () => {
    // A dead socket will never answer its pending calls; the caller side has
    // already settled them as errors. Drop the callbacks and the shared
    // listener so a socket that is closed and revived (persist sockets) does
    // not keep parsing every incoming message for nobody.
    dropOnces()
    if (ws.dup) {
      return
    }
    send({
      id: ws.id,
      action: 'close'
    })
    delete insts[ws.id]
  }
  return new Promise<WorkerSocket | null>((resolve) => {
    ws.onopen = () => {
      if (insts[ws.id]) {
        ws.dup = true
        ws.close()
        resolve(null)
      } else {
        resolve(ws)
      }
    }
  })
}

function send (data: WorkerResponse) {
  self.postMessage(data)
}

async function onMsg ({ data }: MessageEvent<WorkerRequest>) {
  const { action } = data
  if (action === 'create') {
    const { id, persist, args } = data
    const inst = insts[id]
    if (inst instanceof WebSocket) {
      return send({
        action,
        id,
        persist
      })
    } else if (inst) {
      return false
    } else {
      const ws = await createWs(args)
      if (ws) {
        insts[id] = ws
      }
    }
    return send({
      action,
      persist,
      id
    })
  }
  const { wsId } = data
  const ws = insts[wsId]
  if (!ws) return
  if (action === 'once') {
    const { id } = data
    ws.once(data => send({ id, wsId, data }), id)
  } else if (action === 'close') {
    ws.close()
  } else if (action === 's') {
    ws.s(...data.args)
  } else if (action === 'addEventListener') {
    const { type, id } = data
    if (!ws.cbs) ws.cbs = {}
    const cb = (e: MessageEvent<string>) => {
      send({ wsId, id, data: { data: e.data } })
    }
    ws.cbs[id] = cb
    ws.addEventListener(type, cb)
  } else if (action === 'removeEventListener') {
    const { type, id } = data
    if (ws.cbs?.[id]) {
      ws.removeEventListener(type, ws.cbs[id])
      delete ws.cbs[id]
    }
  }
}

self.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  onMsg(event).catch(error => {
    // A synchronous WebSocket constructor failure never generates a close event.
    const { data } = event
    if (data.action === 'create') send({ action: 'close', id: data.id })
    else console.error('worker message failed', error)
  })
})
setTimeout(() => {
  send({
    action: 'worker-init'
  })
}, 10)
