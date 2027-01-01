import type { Dictionary, SyncHelpers } from './ipc'
import type { ClientEnvironment, ClientStore, HostApi, Preload } from './platform'

type PathHelpers = Pick<SyncHelpers, 'resolve' | 'join' | 'basename'>

declare global {
  export interface Navigator {
    readonly windowControlsOverlay?: {
      getTitlebarAreaRect(): globalThis.DOMRect
    }
  }

  export interface Window {
    api?: HostApi
    pre: Preload
    et: ClientEnvironment
    store: ClientStore
    worker?: globalThis.Worker
    initLanguage: string
    getLang(language?: string): Dictionary
    translate(key: string): string
    capitalizeFirstLetter(text: string): string
    reqs: { path: PathHelpers }
    require: {
      (name: 'path'): PathHelpers
      resolve(name: string): string
    }
  }
}
