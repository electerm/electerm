type Wasm = typeof import('ironrdp-wasm')

export type IronRdp = Pick<Wasm,
  'SessionBuilder' | 'DesktopSize' | 'InputTransaction' | 'DeviceEvent' | 'Extension' | 'ClipboardData'
> & {
  wasmInit: Wasm['default']
  wasmSetup: Wasm['setup']
}

// The WASM binding leaves Extension payloads untyped. Incoming callbacks and
// outgoing commands use different field names on the two sides of the bridge.
export interface RemoteFile {
  name?: string
  size?: number
  path?: string
  isDirectory?: boolean
}

export interface ContentsRequest {
  index: number
  streamId: number
  flags: number
  position: number
  size: number
  dataId?: number | null
}

export type ContentsResponse = { streamId: number } & (
  | { isError: true }
  | { isError: false, data: Uint8Array }
)

export interface FileCommands {
  initiate_file_copy: Pick<File, 'name' | 'size' | 'lastModified'>[]
  submit_file_contents: { stream_id: number, is_error: boolean, data: Uint8Array }
  request_file_contents: {
    stream_id: number
    file_index: number
    flags: number
    position: number
    size: number
    clip_data_id?: number | null
  }
}

declare global {
  export interface Window {
    ironRdp?: IronRdp
  }
}
