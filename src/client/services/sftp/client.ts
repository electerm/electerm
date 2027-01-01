import generate from '../../common/uid.ts'
import Transfer from '../../common/transfer.ts'
import initWs from '../../common/ws.ts'
import { createOperations } from './operations.ts'
import type { SftpAccount, SftpCall, SftpCommands, TransferDirection, TransferOptions } from '../../types/sftp'
import type { FileSession, FileSocket } from '../../types/socket'

type FileProtocol = 'sftp' | 'ftp'

class Sftp {
  declare type: FileProtocol
  declare ws: FileSocket
  declare id: string
  declare terminalId?: string
  declare port?: number
  declare account?: SftpAccount
  declare moving?: boolean
  declare canDiscardDirectory?: boolean
  declare canOpenFile?: boolean

  async init (terminalId?: string, port?: number, session?: FileSession, resumeFtpId?: string) {
    const id = resumeFtpId || generate()
    const ws = await initWs('sftp', id, terminalId, undefined, port, session)
    if (!ws) throw new Error('Unable to open SFTP channel')
    this.ws = ws
    this.id = id
    this.terminalId = terminalId
    this.port = port
    try {
      if (resumeFtpId) {
        const uid = generate()
        this.account = await new Promise<SftpAccount | undefined>((resolve, reject) => {
          Promise.resolve(ws.once<SftpAccount>(reply => resolve(reply.data), uid, reject)).catch(reject)
          ws.s({ action: 'ftp-resume', uid })
        })
      } else {
        ws.s({
          action: 'sftp-new',
          id,
          type: this.type,
          terminalId
        })
      }
    } catch (error) {
      // No client is returned on an initialization failure. Release this
      // channel before the pane can retry attaching to the same session.
      ws.close()
      throw error
    }

    const checkMoving = () => {
      if (this.moving) throw new Error('The FTP tab is moving. Try again after the move.')
    }
    const call: SftpCall = (func, args) => new Promise((resolve, reject) => {
      checkMoving()
      const uid = func + ':' + generate()
      ws.s({ action: 'sftp-func', id, uid, func, args, terminalId, type: this.type })
      const listening = ws.once<ReturnType<SftpCommands[typeof func]>>(({ data, error }) => {
        if (error) {
          console.debug('sftp error', error.message)
          return reject(new Error(error.message))
        }
        resolve(data)
      }, uid, reject)
      Promise.resolve(listening).catch(reject)
    })
    const transfer = async (type: TransferDirection, options: TransferOptions) => {
      checkMoving()
      return Transfer({
        sftpId: id,
        isFtp: this.type === 'ftp',
        ...options,
        terminalId,
        type,
        port,
        session
      })
    }
    return Object.assign(this, createOperations(call, transfer))
  }

  async destroy () {
    const { ws } = this
    if (ws.connected !== false) {
      ws.s({
        action: 'sftp-destroy',
        id: this.id,
        terminalId: this.terminalId
      })
    }
    ws.close()
  }
}

export default function createSftp (
  terminalId: string | undefined, type: FileProtocol = 'sftp', port?: number, session?: FileSession, resumeFtpId?: string
) {
  const sftp = new Sftp()
  sftp.type = type
  return sftp.init(terminalId, port, session, resumeFtpId)
}
