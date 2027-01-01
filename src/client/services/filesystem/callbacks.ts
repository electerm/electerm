import type { CallbackStat, FileCommands, FileOperations } from '../../types/filesystem'

type Host = Partial<FileOperations> & typeof import('./encoding.ts')
type Callback<T> = (error: unknown, data?: T) => void
type ReadCallback = (error: unknown, count?: number, bytes?: Uint8Array) => void
type AccessCallback<R> = (error: unknown, data?: void) => R

type OpenArgs = [path: string, flags: string | number, cb: Callback<number>]
  | [path: string, flags: string | number, mode: string | number, cb: Callback<number>]
type ReadArgs = [offset: number, length: number, position: number | null]

interface Access {
  (path: string, mode?: number): Promise<void>
  <R>(path: string, cb: AccessCallback<R>): Promise<Awaited<R>>
  <R>(path: string, mode: number, cb: AccessCallback<R>): Promise<Awaited<R>>
}
interface PathOperation<T> {
  (path: string): Promise<T>
  (path: string, cb: Callback<T>): void
}

export interface FileCallbacks {
  stat(path: string, cb: Callback<CallbackStat>): void
  access: Access
  open(...args: OpenArgs): void
  read(fd: number, buffer: Uint8Array, ...args: [...ReadArgs, cb: ReadCallback]): void
  close(fd: number, cb: Callback<boolean>): void
  write(fd: number, buffer: Uint8Array, cb: Callback<number>): void
  readdir: PathOperation<string[]>
  realpath: PathOperation<string>
}

function respond<T> (request: Promise<T>, cb: Callback<T>) {
  request.then(data => cb(undefined, data), cb)
}

// Capture the original promise operation before exposing the callback form.
function withCallback<T> (operation: ((path: string) => Promise<T>) | undefined) {
  return ((...args: [string, Callback<T>?]) => {
    if (typeof args.at(-1) !== 'function') return operation!(...args as [string])
    const cb = args.pop() as Callback<T>
    return respond(operation!(...args as [string]), cb)
  }) as PathOperation<T>
}

// Operations are advertised per host. Transfer callers provide the descriptor
// and callback operations they use, while older hosts may omit unrelated ones.
export function createCallbacks (host: Host): FileCallbacks {
  const { access } = host
  return {
    stat (path, cb) {
      const request = host.statCustom!(path).then(obj => {
        (obj as CallbackStat).isDirectory = () => obj.isD
        ;(obj as CallbackStat).isFile = () => obj.isF
        return obj as CallbackStat
      })
      respond(request, cb)
    },
    access (...args: unknown[]) {
      if (typeof args.at(-1) !== 'function') return access!(...args as Parameters<FileCommands['access']>)
      const cb = args.pop() as AccessCallback<void>
      return access!(...args as Parameters<FileCommands['access']>).then(data => cb(null, data), cb)
    },
    open (...args: unknown[]) {
      const cb = args.pop() as Callback<number>
      respond(host.openCustom!(...args as Parameters<FileCommands['openCustom']>), cb)
    },
    read (fd, buffer, ...args: unknown[]) {
      const cb = args.pop() as ReadCallback
      host.readCustom!(fd, buffer.length, ...args as ReadArgs)
        .then(({ n, newArr }) => [n, host.decodeBase64String(newArr)] as const)
        .then(([n, bytes]) => cb(undefined, n, bytes), cb)
    },
    close (fd, cb) {
      respond(host.closeCustom!(fd), cb)
    },
    write (fd, buffer, cb) {
      respond(host.writeCustom!(fd, host.encodeUint8Array(buffer)), cb)
    },
    readdir: withCallback(host.readdir),
    realpath: withCallback(host.realpath)
  }
}
