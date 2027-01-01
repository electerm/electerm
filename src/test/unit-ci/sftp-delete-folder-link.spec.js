/**
 * Without exec the remote delete falls back from `rm -rf` to SFTP calls. A link
 * to a folder was listed there like the folder itself, which deleted the files
 * of the linked folder and kept the link.
 */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { promisify } = require('util')
const { Client } = require('@electerm/ssh2')
const { Sftp } = require('../../app/server/session-sftp')
const { widgetRun } = require('../../app/widgets/widget-ssh-server')

test('deleting a link to a folder keeps the files of that folder', { skip: process.platform === 'win32' }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-folder-link-'))
  const password = 'ett_a1b2c3d4e5f6'
  const widget = widgetRun({ host: '127.0.0.1', port: 0, directory, password }, { log: () => {}, event: () => {} })
  const client = new Client()
  const session = new Sftp({}, null, true)
  try {
    fs.mkdirSync(path.join(directory, 'site/img'), { recursive: true })
    fs.writeFileSync(path.join(directory, 'site/index.html'), 'index')
    fs.writeFileSync(path.join(directory, 'site/img/logo.png'), 'logo')
    fs.symlinkSync('site', path.join(directory, 'current'))

    const { serverInfo } = await widget.start()
    await new Promise((resolve, reject) => {
      client.once('ready', resolve).once('error', reject).connect({
        host: '127.0.0.1',
        port: Number(new URL(serverInfo.url).port),
        username: 'test',
        password
      })
    })
    Object.assign(session, { client, enableSsh: true, initOptions: {} })
    session.sftp = await promisify(client.sftp.bind(client))()

    const result = await session.rmdir('/current').catch(error => error)
    assert.deepEqual(fs.readdirSync(directory, { recursive: true }).sort(), [
      'site',
      path.join('site', 'img'),
      path.join('site', 'img', 'logo.png'),
      path.join('site', 'index.html')
    ])
    assert.equal(result, 1)
  } finally {
    client.end()
    await widget.stop()
    fs.rmSync(directory, { recursive: true, force: true })
  }
})
