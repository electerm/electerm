// Surfaces used by the bundled noVNC client and Electerm's multi-monitor adapter.
declare module '@novnc/novnc' {
  export type Credentials = Partial<Record<string, string>>

  export interface Options {
    clipViewport: boolean
    scaleViewport: boolean
    viewOnly: boolean
    qualityLevel: number
    compressionLevel: number
    shared: boolean
    credentials: Credentials
  }

  export interface RemoteScreen {
    id?: number | string
    name?: string
    x: number
    y: number
    height: number
    width: number
    flags?: number
  }

  export interface Events {
    connect: undefined
    disconnect: { clean: boolean }
    credentialsrequired: { types: string[] }
    securityfailure: { reason?: string }
    clipboard: { text: string }
    bell: undefined
    desktopname: { name: string }
    capabilities: unknown
    screens: RemoteScreen[]
    desktopsize: unknown
    serververification: { type: string }
  }

  type Channel = Pick<WebSocket, 'send' | 'close' | 'binaryType' | 'onerror' | 'onmessage' | 'onopen' | 'protocol' | 'readyState'>

  export default class RFB {
    constructor(target: globalThis.HTMLElement, channel: string | Channel, options: Options)
    scaleViewport: boolean
    clipViewport: boolean
    qualityLevel: number
    compressionLevel: number
    viewOnly: boolean
    showDotCursor: boolean
    screens?: RemoteScreen[]
    capabilities?: { screens?: RemoteScreen[] }
    addEventListener<K extends keyof Events>(name: K, listener: (event: CustomEvent<Events[K]>) => void): void
    dispatchEvent(event: CustomEvent): boolean
    sendCtrlAltDel(): void
    disconnect(): void
    approveServer(): void
    sendCredentials(credentials: Credentials): void
    clipboardPasteFrom(text: string): void
    _fail(details: string): boolean
    _handleExtendedDesktopSize(): boolean
    _resize(width: number, height: number): void
    _requestRemoteResize(): void
    _supportsSetDesktopSize: boolean
    _screenID: Uint8Array
    _screenFlags: Uint8Array
    _FBU: { x: number, y: number, width: number, height: number }
    _display: {
      scale: number
      autoscale(width: number, height: number): void
      _rescale(ratio: number): void
    }

    _sock: {
      rQwait(message: string, length: number): boolean
      rQpeek8(): number
      rQshift8(): number
      rQshift16(): number
      rQskipBytes(length: number): void
      rQshiftBytes(length: number): Uint8Array
    }
  }
}
