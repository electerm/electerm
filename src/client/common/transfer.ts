/**
 * transfer through ws
 */

import generate from './uid.ts'
import initWs from './ws.ts'

import type { FileSession, SocketMessage } from '../types/socket'
import type { TransferDirection, TransferHandle, TransferOptions } from '../types/sftp'

type Result = Parameters<TransferOptions['onEnd']>[0]
interface TransferRequest extends TransferOptions {
  sftpId: string
  isFtp: boolean
  terminalId?: string
  type: TransferDirection
  session?: FileSession
  port?: number
}

const keys = window.pre.transferKeys

class Transfer implements TransferHandle {
  declare id: string
  declare finished?: boolean
  declare destroy: TransferHandle['destroy']
  declare pause: TransferHandle['pause']
  declare resume: TransferHandle['resume']

  async init ({
    onData,
    onEnd,
    onError,
    session,
    ...rest
  }: TransferRequest) {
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
    const reportProgress = (evt: SocketMessage) => {
      const arg = JSON.parse(evt.data)
      if (did === arg.id) {
        onData(arg.data)
      }
    }
    ws.addEventListener('message', reportProgress)

    // Both the file panel and its subtransfers call destroy() inside their
    // end/error callbacks. Claim completion before handing control to them.
    const finish = (notify: () => void) => {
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
      const send = (args: unknown[]) => ws.s({ action: 'transfer-func', id, isFtp, func, sftpId, args })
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
    const end = ws.once<Result | null>(arg => finish(() => {
      // Older adapters can pass the bare completion result.
      const result = arg?.id === endId ? arg.data : arg as Result
      onEnd(result ?? {})
    }), endId, onClose)
    const error = ws.once(arg => finish(() => {
      console.debug('sftp transfer error')
      console.debug(arg.error!.stack)
      onError(new Error(arg.error!.message))
    }), 'transfer:err:' + id, onClose)
    Promise.all([end, error]).catch(onClose)
  }
}

export default async (props: TransferRequest) => {
  const transfer = new Transfer()
  await transfer.init(props)
  return transfer
}
