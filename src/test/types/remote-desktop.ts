import * as remote from '../../client/services/remote-desktop.ts'
import type { RemoteDesktopEvent } from '../../client/types/remote-desktop'

const stopped = { type: 'closed', id: 'session', stopped: true, value: undefined } satisfies RemoteDesktopEvent
stopped.value satisfies undefined

const unsubscribe = remote.onRemoteDesktop(({ id, value }) => {
  id?.toUpperCase()
  // @ts-expect-error Peer event payloads need narrowing.
  value.sdp.trim()
})
unsubscribe()

const host = await remote.hostState()
host.preferences?.port?.toFixed()
host.passwordMode satisfies 'temporary' | 'static' | 'both'
remote.savePreferences({ network: 'custom', autoStart: false })
// @ts-expect-error Remote ports are numbers.
remote.savePreferences({ port: '7445' })
remote.setPassword({ password: null, allowTemporary: true })
remote.setPassword({ allowTemporary: false })
remote.forgetServer((await remote.trustedServers())[0])
// @ts-expect-error Forgetting a server requires its fingerprint.
remote.forgetServer({ server: 'example.org:443' })
const link = await remote.staticLink('official')
// @ts-expect-error Temporary-only hosts have no static link.
link.trim()

const peer = remote.peer('session')
peer.listen({ server: 'official', retryOf: 'previous' })
peer.connect({ host: '127.0.0.1', port: 7445, sdp: 'offer', password: 'password' })
peer.connect({ server: 'official', room: 'room', password: 'password' })
// @ts-expect-error Internet sessions require a room.
peer.connect({ server: 'official', sdp: 'offer', password: 'password' })
peer.input({ type: 'release' })
// @ts-expect-error A key transition needs its direction.
peer.input({ type: 'key', code: 'KeyA' })
peer.active() satisfies Promise<void>
peer.stop({ retry: true })
