import generate from '../../common/uid.ts'
import Transfer from '../../common/transfer.js'
import initWs from '../../common/ws.js'
import { createOperations } from './operations.ts'
import type { SftpAccount, SftpCall, SftpCommands, TransferDirection, TransferHandle, TransferOptions } from '../../types/sftp'

type FileProtocol = 'sftp' | 'ftp'

// transfer.js installs the control methods dynamically from pre.transferKeys.
type TransferWithControls = Awaited<ReturnType<typeof Transfer>> & TransferHandle

interface FileSession {
  pid: string
  port?: number
  attachToken?: string
}

type Reply<T> = { data: T, error?: never } | { data?: never, error: { message: string } }

interface FileSocket {
  connected?: boolean
  pending?: ReadonlyMap<string, unknown>
  s(message: object): void
  once<T>(receive: (reply: Reply<T>) => void, id: string, reject: (error: Error) => void): void
  close(): void
}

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
    const ws: FileSocket = await initWs('sftp', id, terminalId, undefined, port, session)
    this.ws = ws
    this.id = id
    this.terminalId = terminalId
    this.port = port
    if (resumeFtpId) {
      const uid = generate()
      this.account = await new Promise<SftpAccount | undefined>((resolve, reject) => {
        ws.once<SftpAccount>(reply => resolve(reply.data), uid, reject)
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

    const checkMoving = () => {
      if (this.moving) throw new Error('The FTP tab is moving. Try again after the move.')
    }
    const call: SftpCall = (func, args) => new Promise((resolve, reject) => {
      checkMoving()
      const uid = func + ':' + generate()
      ws.s({ action: 'sftp-func', id, uid, func, args, terminalId, type: this.type })
      ws.once<ReturnType<SftpCommands[typeof func]>>(({ data, error }) => {
        if (error) {
          console.debug('sftp error', error.message)
          return reject(new Error(error.message))
        }
        resolve(data)
      }, uid, reject)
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
      }) as Promise<TransferWithControls>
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
