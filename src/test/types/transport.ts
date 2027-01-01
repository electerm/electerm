import fetch from '../../client/common/fetch-from-server.ts'
import fs from '../../client/common/fs.ts'
import testConnection from '../../client/common/test-connection.ts'
import { getDownloadUrl, getLatestReleaseInfo } from '../../client/common/update-check.ts'

const http = fetch({ action: 'fetch', options: { url: 'example' } }, { silent: true })
// @ts-expect-error External HTTP payloads need narrowing.
http.then(reply => reply.name)
fetch({ action: 'resize-terminal', pid: 'p', cols: 80, rows: 24 }) satisfies Promise<'ok'>
fetch({ action: 'exec-cmd', pid: 'p', cmd: 'pwd' }).then(result => result.stdout.trim())
fetch({ action: 'supported-encodings', labels: ['utf8'] }) satisfies Promise<string[]>
// @ts-expect-error The host requires both dimensions.
fetch({ action: 'resize-terminal', pid: 'p', cols: 80 })
// @ts-expect-error Session IDs are strings and dimensions are numbers.
fetch({ action: 'resize-terminal', pid: 99, cols: 'invalid', rows: 24 })
// @ts-expect-error The caller cannot pick the reply type.
fetch<number>({ action: 'resize-terminal', pid: 'p', cols: 80, rows: 24 })
// @ts-expect-error A run-cmd reply is text.
fetch({ action: 'run-cmd', pid: 'p', cmd: 'pwd' }) satisfies Promise<number>
// @ts-expect-error A method may not mix command arguments.
fetch({ action: 'fs', func: 'readdir', args: [true] })
// @ts-expect-error A union action still needs the command-specific payload.
fetch({ action: Math.random() ? 'run-cmd' : 'resize-terminal', pid: 'p', cmd: 'pwd' })
// @ts-expect-error A request must specify an action.
fetch({ url: 'example' })
// @ts-expect-error Unknown actions do not reach the common dispatcher.
fetch({ action: 'resize-termnial', pid: 'p', cols: 80, rows: 24 })
testConnection({ type: 'ssh' }) satisfies Promise<boolean>
fs.readdir('/').then(list => list.map(name => name.trim()))
fs.readFile?.('/notes').then(text => text.trim())
fs.stat('/notes', (_error, stat) => stat?.isFile())
getLatestReleaseInfo().then(info => getDownloadUrl(info?.browserDownloadUrl, 'github'))
// @ts-expect-error The transport reserves the reply ID.
fetch({ action: 'ssh-algorithms', id: 'caller-id' })

const update = await fetch({
  action: 'sync', type: 'cloud', token: 'fixture', func: 'update', args: [undefined, { description: 'sync', files: {} }]
})
// @ts-expect-error A cloud upload can return plain 'ok'.
update.storageWarning?.kb.toFixed()
if (update !== 'ok') update.storageWarning?.kb.toFixed()
fetch({ action: 'sync', type: 'webdav', func: 'download', args: [], token: 'test' }).then(reply => reply.files)
// @ts-expect-error WebDAV does not support Gist operations.
fetch({ action: 'sync', type: 'webdav', func: 'getOne', args: ['id'], token: 'test' })
// @ts-expect-error The reply to a provider's test depends on the server.
fetch({ action: 'sync', type: 'github', func: 'test', args: [] }).then(reply => reply.files)
fetch({ action: 'fs', func: 'readdir', args: ['/'] }) satisfies Promise<string[]>
// @ts-expect-error A session must have an identifier before it reaches the host.
fetch({ action: 'create-terminal', body: { type: 'ftp' }, sshPageOwner: 'page' })
// @ts-expect-error The host echoes the string uid as the returned pid.
fetch({ action: 'create-terminal', body: { type: 'ftp', uid: 23 }, sshPageOwner: 'page' })
fetch({ action: 'create-terminal', body: { type: 'ftp', uid: '23' }, sshPageOwner: 'page' })
  .then(session => session.pid.trim())
// @ts-expect-error A typo in an optional timeout must not silently disable it.
fetch({ action: 'exec-cmd', pid: 'p', cmd: 'pwd', timeoutMS: 100 })
// @ts-expect-error A tunnel add must include a forwarding mode.
fetch({ action: 'manage-ssh-tunnel', pid: 'p', sshPageOwner: 'page', request: { command: 'add', tunnel: {} } })
// @ts-expect-error WebDAV requires credentials.
fetch({ action: 'sync', type: 'webdav', func: 'download', args: [] })
// @ts-expect-error A GitHub read requires a Gist ID.
fetch({ action: 'sync', type: 'github', func: 'getOne', args: [undefined] })
// @ts-expect-error The cloud and custom adapters parse a provider token.
fetch({ action: 'sync', type: 'cloud', func: 'getOne', args: [undefined] })
// @ts-expect-error The custom provider also needs the token when testing.
fetch({ action: 'sync', type: 'custom', func: 'test', args: [] })
