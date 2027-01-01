import fetch from '../../client/common/fetch-from-server.ts'
import fs from '../../client/common/fs.ts'
import testConnection from '../../client/common/test-connection.ts'
import { getDownloadUrl, getLatestReleaseInfo } from '../../client/common/update-check.ts'

fetch({ action: 'fetch' }, { silent: true }) satisfies Promise<unknown>
// @ts-expect-error A request must specify an action.
fetch({ url: 'example' })
// @ts-expect-error The wire response is unknown until the caller supplies a contract.
fetch({ action: 'custom' }).then(reply => reply.name)
testConnection({ type: 'ssh' }) satisfies Promise<boolean>
fs.readdir('/').then(list => list.map(name => name.trim()))
fs.readFile?.('/notes').then(text => text.trim())
fs.stat('/notes', (_error, stat) => stat?.isFile())
getLatestReleaseInfo().then(info => getDownloadUrl(info?.browserDownloadUrl, 'github'))
// @ts-expect-error The transport reserves the reply ID.
fetch({ action: 'ssh-algorithms', id: 'caller-id' })
