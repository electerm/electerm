/**
 * sftp through ws
 */

import generate from './uid'
import Transfer from './transfer'
import { transferTypeMap, instSftpKeys as keys } from './constants'
import initWs from './ws'

const transferKeys = Object.keys(transferTypeMap)

class Sftp {
  async init (terminalId, port, session) {
    const id = generate()
    const ws = await initWs('sftp', id, terminalId, undefined, port, session)
    this.ws = ws
    this.id = id
    this.terminalId = terminalId
    this.port = port
    ws.s({
      action: 'sftp-new',
      id,
      type: this.type,
      terminalId
    })
    const th = this
    this.ws = ws
    keys.forEach(func => {
      th[func] = async (...args) => {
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
              return reject(Object.assign(new Error(arg.error.message), { allowSudo: arg.error.allowSudo }))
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

export default async (terminalId, type = 'sftp', port, session) => {
  const sftp = new Sftp()
  sftp.type = type
  await sftp.init(terminalId, port, session)
  return sftp
}
