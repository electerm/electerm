/**
 * fetch from server
 */

import initWs from './ws'
import generate from './uid'
import { NewPromise } from './promise-timeout'

const id = 's'
window.et.wsOpened = false

let opening

async function openCommonSocket () {
  const openDesktop = window.et.openCommonChannel
  const ws = await (openDesktop
    ? openDesktop(window.store.config.tokenElecterm)
    : initWs('common', id, undefined, true))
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

window.pre.ipcOnEvent('power-resume', initWsCommon)

const wsFetch = async (data, options = {}) => {
  const { silent = false } = options
  if (!window.et.wsOpened) {
    await initWsCommon()
  }
  const id = generate()
  const socket = window.et.commonWs
  let dispose
  const request = new NewPromise((resolve, reject) => {
    dispose = socket.once((arg) => {
      if (arg.error) {
        // Rejections are propagated to the caller via the returned promise, so
        // callers decide severity. Many fetches (shell detection, owner lookup,
        // folder size) are best-effort and catch gracefully; logging every one
        // at error level with a stack dump surfaces scary-but-harmless failures
        // (e.g. an SSH server rejecting an auxiliary exec channel). Default to a
        // low-key warning carrying only the message; best-effort probes pass
        // { silent: true } to suppress this and log their own clearer message.
        if (!silent) {
          console.warn('fetch error:', arg.error.message || arg.error)
        }
        return reject(new Error(arg.error.message || arg.error))
      }
      resolve(arg.data)
    }, id, reject)
    socket.s({
      id,
      ...data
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
