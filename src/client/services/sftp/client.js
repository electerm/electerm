import generate from '../../common/uid.js'
import Transfer from '../../common/transfer.js'
import initWs from '../../common/ws.js'
import { createOperations } from './operations.js'

class Sftp {
  async init (terminalId, port, session, resumeFtpId) {
    const id = resumeFtpId || generate()
    const ws = await initWs('sftp', id, terminalId, undefined, port, session)
    this.ws = ws
    this.id = id
    this.terminalId = terminalId
    this.port = port
    if (resumeFtpId) {
      const uid = generate()
      this.account = await new Promise((resolve, reject) => {
        ws.once(reply => resolve(reply.data), uid, reject)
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
    const call = (func, args) => new Promise((resolve, reject) => {
      checkMoving()
      const uid = func + ':' + generate()
      ws.s({ action: 'sftp-func', id, uid, func, args, terminalId, type: this.type })
      ws.once(({ data, error }) => {
        if (error) {
          console.debug('sftp error', error.message)
          return reject(new Error(error.message))
        }
        resolve(data)
      }, uid, reject)
    })
    const transfer = async (type, options) => {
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

export default function createSftp (terminalId, type = 'sftp', port, session, resumeFtpId) {
  const sftp = new Sftp()
  sftp.type = type
  return sftp.init(terminalId, port, session, resumeFtpId)
}
