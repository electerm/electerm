/**
 * sftp through ws
 */

import generate from './uid'
import Transfer from './transfer'
import { transferTypeMap, instSftpKeys as keys } from './constants'
import initWs from './ws'

const transferKeys = Object.keys(transferTypeMap)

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
    const th = this
    keys.forEach(func => {
      th[func] = async (...args) => {
        if (this.moving) throw new Error('The FTP tab is moving. Try again after the move.')
        if (transferKeys.includes(func)) {
          return Transfer({
            sftpId: id,
            isFtp: this.type === 'ftp',
            ...args[0],
            terminalId,
            type: func,
            port,
            session
          })
        }
        const fid = generate()
        const uid = func + ':' + fid
        // let ws = await initWs()
        return new Promise((resolve, reject) => {
          ws.s({
            action: 'sftp-func',
            id,
            uid,
            func,
            args,
            terminalId,
            type: this.type
          })
          ws.once((arg) => {
            if (arg.error) {
              console.debug('sftp error', arg.error.message)
              return reject(new Error(arg.error.message))
            }
            resolve(arg.data)
          }, uid, reject)
        })
      }
    })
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

export default async (terminalId, type = 'sftp', port, session, resumeFtpId) => {
  const sftp = new Sftp()
  sftp.type = type
  await sftp.init(terminalId, port, session, resumeFtpId)
  return sftp
}
