export interface HostPreferences {
  network: 'lan' | 'official' | 'custom'
  customServer: string
  host: string
  port: number
  autoStart: boolean
}

export interface PasswordOptions {
  // Omit to keep the existing password, or pass null to remove it.
  password?: string | null
  allowTemporary: boolean
}

export interface TrustedServer {
  server: string
  fingerprint: string
}

export type PasswordMode = 'temporary' | 'static' | 'both'

interface HostState {
  preferences: Partial<HostPreferences> | null
  passwordMode: PasswordMode
  secondary?: boolean
  otherHostStep: 'starting' | 'listening' | 'connecting' | 'connected' | null
}

type Lan = { host: string, port: number, server?: never }
type Internet = { server: string, host?: never, port?: never }
export type ListenOptions = (Lan | Internet) & { autoStart?: boolean, retryOf?: string }
type ConnectOptions = { password: string } & (
  | (Lan & { sdp: string })
  | (Internet & { room: string, remoteFingerprint?: string })
)

export type RemoteInput =
  | { type: 'release' }
  | { type: 'key', code: string, down: boolean }
  | { type: 'move', x: number, y: number }
  | { type: 'button', x: number, y: number, button: number, clicks?: number, down: boolean }
  | { type: 'wheel', x: number, y: number, dx: number, dy: number }

export interface RemotePeer {
  listen(options: ListenOptions): Promise<void>
  connect(options: ConnectOptions): Promise<void>
  trustServer(fingerprint: string): Promise<void>
  offer(sdp: string): Promise<void>
  answer(sdp: string): Promise<void>
  candidate(value: globalThis.RTCIceCandidateInit): Promise<void>
  input(message: RemoteInput): Promise<void>
  layout(keys: Record<string, string>): Promise<void>
  focus(active: boolean): Promise<void>
  active(): Promise<void>
  stop(options?: { retry?: boolean }): Promise<void>
}

export type RemoteDesktopReplies = Record<keyof RemotePeer, void> & {
  hostState: HostState
  showHost: void
  addresses: string[]
  trustedServers: TrustedServer[]
  savePreferences: void
  staticLink: string | null
  temporaryPassword: { password: string, expiresAt: number }
  setPassword: PasswordMode
  forgetServer: void
}

export interface RemoteLimit {
  limit: string
  amount?: number
}

export interface RemoteInvitation {
  link: string
  seconds: number
  mode: PasswordMode
  password?: string
}

export interface ActiveRemoteSession {
  id: string
  incoming: boolean
  address?: string
  tabId?: string
  connectedAt: number
  expiresAt?: number
}

export type RemoteStep = NonNullable<HostState['otherHostStep']> | 'idle' | 'error'
type IceServers = globalThis.RTCIceServer[]
type PeerEvent<Name extends string, Payload = undefined> = {
  type: Name
  id: string
  value: Payload
  stopped?: boolean
}

export type RemoteDesktopEvent =
  | { type: 'hostChanged' | 'serverKeysChanged' | 'showHost', id?: never, value?: never, stopped?: never }
  | PeerEvent<'notice', RemoteLimit>
  // Stopping a LAN listener closes it without a diagnostic.
  | PeerEvent<'closed', string | RemoteLimit | { messageKey: string } | undefined>
  | PeerEvent<'offerNeeded', IceServers>
  | PeerEvent<'candidate', globalThis.RTCIceCandidateInit>
  | PeerEvent<'lease', number>
  | PeerEvent<'authenticated', { viewer?: string, sdp: string, iceServers?: IceServers }>
  | PeerEvent<'answer', string>
  | PeerEvent<'verifyServer', TrustedServer>
  | PeerEvent<'paired'>
  | PeerEvent<'invitation', RemoteInvitation>
  | PeerEvent<'listening', PasswordMode>
