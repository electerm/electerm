/**
 * Promise support timeout
 */

export class NewPromise<T = unknown> extends Promise<T> {
  constructor (executor: (resolve: (value: T | PromiseLike<T>) => void, reject: (reason?: unknown) => void) => void, timeout = 120000) {
    let timeoutId: ReturnType<typeof setTimeout>

    super((resolve, reject) => {
      const wrappedResolve = (value: T | PromiseLike<T>) => {
        clearTimeout(timeoutId)
        resolve(value)
      }

      const wrappedReject = (reason?: unknown) => {
        clearTimeout(timeoutId)
        reject(reason)
      }

      timeoutId = setTimeout(() => {
        wrappedReject(new Error('Promise timed out'))
      }, timeout)

      executor(wrappedResolve, wrappedReject)
    })
  }
}
