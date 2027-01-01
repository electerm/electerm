/**
 * fetch from server
 */

import type { CheckedRequest, CommonReply, CommonRequest } from '../types/common-channel'
import initWs from './ws.ts'
import generate from './uid.ts'
import { NewPromise } from './promise-timeout.ts'

const id = 's'
window.et.wsOpened = false

let opening: Promise<void> | undefined

async function openCommonSocket () {
  const openDesktop = window.et.openCommonChannel
  let ws
  if (openDesktop) {
    const token = window.store.config.tokenElecterm
    if (typeof token !== 'string') throw new Error('Connection settings not loaded')
    ws = await openDesktop(token)
  } else {
    ws = await initWs('common', id, undefined, true)
  }
  if (!ws) {
    return
  }
  window.et.wsOpened = true
  ws.onclose = () => {
    window.et.wsOpened = false
  }
  window.et.commonWs = ws
  window.store.wsInited = true
}

export const initWsCommon = async () => {
  if (window.et.wsOpened) {
    return
  }
  // The worker indexes pending creates by socket ID. Share the handshake
  // so concurrent callers cannot replace each other's resolver for 's'.
  if (!opening) {
    opening = openCommonSocket().finally(() => {
      opening = undefined
    })
  }
  return opening
}

window.pre.ipcOnEvent('power-resume', () => {
  initWsCommon().catch(error => console.warn('Common channel resume failed', error))
})

const wsFetch = async <const R extends CommonRequest> (
  data: CheckedRequest<R>,
  options: { silent?: boolean } = {}
) => {
  type T = CommonReply<R>
  const { silent = false } = options
  if (!window.et.wsOpened) {
    await initWsCommon()
  }
  const id = generate()
  const socket = window.et.commonWs
  if (!socket || !window.et.wsOpened) throw new Error('Unable to open common channel')
  let dispose: undefined | void | Promise<void> | (() => void)
  const request = new NewPromise<T>((resolve, reject) => {
    dispose = socket.once<T>((arg) => {
      if (arg.error != null) {
        // Rejections are propagated to the caller via the returned promise, so
        // callers decide severity. Many fetches (shell detection, owner lookup,
        // folder size) are best-effort and catch gracefully; logging every one
        // at error level with a stack dump surfaces scary-but-harmless failures
        // (e.g. an SSH server rejecting an auxiliary exec channel). Default to a
        // low-key warning carrying only the message; best-effort probes pass
        // { silent: true } to suppress this and log their own clearer message.
        const message = typeof arg.error === 'string' ? arg.error : arg.error.message
        if (!silent) {
          console.warn('fetch error:', message || arg.error)
        }
        return reject(new Error(message || String(arg.error)))
      }
      resolve(arg.data)
    }, id, reject)
    if (dispose && typeof dispose !== 'function') dispose.catch(reject)
    socket.s({
      ...data,
      id
    })
  })
  try {
    return await request
  } finally {
    // The desktop peer returns a disposer for requests that time out.
    if (typeof dispose === 'function') dispose()
  }
}
window.wsFetch = wsFetch
export default wsFetch
