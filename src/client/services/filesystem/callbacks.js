function respond (request, cb) {
  request.then(data => cb(undefined, data), cb)
}

// Capture the original promise operation before exposing the callback form.
function withCallback (operation) {
  return (...args) => {
    if (typeof args.at(-1) !== 'function') return operation(...args)
    const cb = args.pop()
    respond(operation(...args), cb)
  }
}

/** @param {ReturnType<typeof import('./operations.js').createOperations> & typeof import('./encoding.js')} host */
export function createCallbacks (host) {
  const { access } = host
  return {
    stat (path, cb) {
      const request = host.statCustom(path).then(obj => {
        obj.isDirectory = () => obj.isD
        obj.isFile = () => obj.isF
        return obj
      })
      respond(request, cb)
    },
    access (...args) {
      if (typeof args.at(-1) !== 'function') return access(...args)
      const cb = args.pop()
      return access(...args).then(data => cb(null, data), cb)
    },
    open (...args) {
      const cb = args.pop()
      respond(host.openCustom(...args), cb)
    },
    read (fd, buffer, ...args) {
      const cb = args.pop()
      host.readCustom(fd, buffer.length, ...args)
        .then(({ n, newArr }) => [n, host.decodeBase64String(newArr)])
        .then(([n, bytes]) => cb(undefined, n, bytes), cb)
    },
    close (fd, cb) {
      respond(host.closeCustom(fd), cb)
    },
    write (fd, buffer, cb) {
      respond(host.writeCustom(fd, host.encodeUint8Array(buffer)), cb)
    },
    readdir: withCallback(host.readdir),
    realpath: withCallback(host.realpath)
  }
}
