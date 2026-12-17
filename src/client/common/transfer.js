/**
 * transfer through ws
 */

import generate from './uid.js'
import initWs from './ws.js'

const keys = window.pre.transferKeys

class Transfer {
  async init ({
    onData,
    onPermissionDenied,
    onEnd,
    onError,
    session,
    ...rest
  }) {
    const id = generate()
    this.id = id
    const {
      sftpId,
      isFtp,
      port
    } = rest
    const ws = await initWs('transfer', id, sftpId, undefined, port, session)
    // A web worker can report close before it has acknowledged socket creation.
    if (!ws) throw new Error('Unable to open transfer channel')
    try {
      ws.s({ action: 'transfer-new', ...rest, id })
    } catch (error) {
      ws.close()
      throw error
    }
    const did = 'transfer:data:' + id
    const reportProgress = (evt) => {
      const arg = JSON.parse(evt.data)
      if (arg.id === 'transfer:permission:' + id && !this.finished && onPermissionDenied) {
        onPermissionDenied(password => {
          if (!this.finished) ws.s({ id: 'sudo:' + id, approved: password !== null, password })
        })
      }
      if (did === arg.id) {
        onData(arg.data)
      }
    }
    ws.addEventListener('message', reportProgress)

    // Both the file panel and its subtransfers call destroy() inside their
    // end/error callbacks. Claim completion before handing control to them.
    const finish = (notify) => {
      if (this.finished) return
      this.finished = true
      try {
        notify()
      } finally {
        ws.removeEventListener('message', reportProgress)
        ws.close()
      }
    }
    keys.forEach(func => {
      const send = args => ws.s({ action: 'transfer-func', id, isFtp, func, sftpId, args })
      if (func === 'destroy') {
        this.destroy = (...args) => finish(() => {
          if (ws.connected === false) return
          try {
            send(args)
          } catch {
            // A port can fail before its close event. Closing the channel
            // also destroys the remote transfer and lets cancellation finish.
          }
        })
      } else {
        this[func] = (...args) => {
          if (!this.finished) send(args)
        }
      }
    })
    const onClose = () => finish(() => onError(new Error('Connection lost')))
    const endId = 'transfer:end:' + id
    ws.once(arg => finish(() => {
      const result = arg?.id === endId ? arg.data : arg
      onEnd(result ?? {})
    }), endId, onClose)
    ws.once(arg => finish(() => {
      console.debug('sftp transfer error')
      console.debug(arg.error.stack)
      onError(new Error(arg.error.message))
    }), 'transfer:err:' + id, onClose)
  }
}

export default async (props) => {
  const transfer = new Transfer()
  await transfer.init(props)
  return transfer
}
