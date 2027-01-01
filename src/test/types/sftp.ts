import createSftp from '../../client/common/sftp.js'

const client = await createSftp('term')
const { readFile, listPage, upload } = client
readFile('/note') satisfies Promise<string>
// @ts-expect-error The server needs a remote path.
readFile()
const page = await listPage('/', null, true)
// @ts-expect-error An expired cursor returns a restart request without items.
page.items.at(0)
if (!page.restart) {
  page.items[0].name.trim()
  client.acceptDirectory(page.cursor) satisfies Promise<boolean>
}
const account = await client.connect({ terminalId: 'term' }, { returnAccount: true })
if (account !== 'ok') account.username.trim()
client.uploadClipboardImage('png') satisfies Promise<string | null>

const ftp = await createSftp(undefined, 'ftp', 21, { pid: 'pid', attachToken: 'token' }, 'saved')
ftp.account?.username.trim()
ftp.moving = true
ftp.destroy() satisfies Promise<void>

const transfer = await upload({
  localPath: '/local',
  remotePath: '/remote',
  onData: data => (typeof data === 'number' ? data : data.transferred).toFixed(),
  onEnd: result => result.warnings?.join(),
  onError: error => error.message.trim()
})
transfer.pause()
transfer.resume()
transfer.destroy()
// @ts-expect-error Transfers use path and callback options.
client.download('/remote')

const metadata = await client.stat('/a')
// @ts-expect-error An SSH server may omit the SIZE attribute.
metadata.size.toFixed()
// @ts-expect-error An SSH server may omit the PERMISSIONS attribute.
metadata.mode.toFixed()

client.upload({
  localPath: '/local',
  remotePath: '/remote',
  isDirectory: true,
  // @ts-expect-error Folder progress includes transferred and total byte counts.
  onData: (progress: number) => progress.toFixed(),
  onEnd: () => {},
  onError: error => error.message.trim()
})
