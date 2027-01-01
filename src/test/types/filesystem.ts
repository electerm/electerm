import { createOperations } from '../../client/services/filesystem/operations.ts'
import { createCallbacks } from '../../client/services/filesystem/callbacks.ts'
import * as encoding from '../../client/services/filesystem/encoding.ts'

const commands = createOperations(async message => {
  if (message.func === 'openCustom') {
    message.args[0].toLowerCase()
  }
}, window.pre.fsFunctions)
commands.readdirStatAsync?.('/').then(rows => rows[0].mtimeMs.toFixed())
// @ts-expect-error Bulk reads are unavailable on some web hosts.
commands.readdirStatAsync('/')
// @ts-expect-error Descriptor writes take encoded bytes.
commands.writeCustom?.(9, new Uint8Array(1))

const fs = createCallbacks({ ...commands, ...encoding })
fs.readdir('/').then(entries => entries[0].trim())
fs.realpath('.', (_error, result) => result?.trim()) satisfies void
fs.access('/a', 0) satisfies Promise<void>
fs.access('/a', 0, err => !err) satisfies Promise<boolean>
fs.stat('/a', (_error, stat) => stat?.isFile())
fs.open('/a', 'wx', 0o600, (_error, fd) => fd?.toFixed())
fs.read(9, new Uint8Array(8), 0, 8, null, (_error, count, bytes) => bytes?.slice(0, count))
// @ts-expect-error A descriptor read requires a callback.
fs.read(9, new Uint8Array(8), 0, 8, null)
// @ts-expect-error A string is not a binary transfer buffer.
fs.write(9, 'data', () => {})

commands.mv?.('/a', '/b') satisfies Promise<boolean> | undefined
commands.generateSshKeyPair?.().then(pair => pair.passphraseProtected satisfies boolean)
// @ts-expect-error Binary bytes must be encoded for the shared wire format.
commands.writeFile?.('/a', new Uint8Array(1))
