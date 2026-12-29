const fs = require('original-fs')
const _ = require('./lodash.js')

// Each editor owns its subscription, even when another window gains focus.
const watches = new Map()

exports.watchFile = (path, owner) => {
  const previous = watches.get(owner)
  if (previous?.path === path) return
  previous?.stop()

  const onWatch = _.debounce(() => {
    if (watches.get(owner)?.onWatch !== onWatch || owner.isDestroyed()) return
    try {
      if (fs.existsSync(path)) {
        owner.send('file-change', fs.readFileSync(path, 'utf8'))
      } else {
        owner.send('file-deleted')
      }
    } catch (e) {
      owner.send('file-read-error', e.message)
    }
  }, 300)
  function stop () {
    watches.delete(owner)
    fs.unwatchFile(path, onWatch)
    owner.removeListener('destroyed', stop)
    owner.removeListener('did-navigate', stop)
  }
  fs.watchFile(path, onWatch)
  watches.set(owner, { path, onWatch, stop })
  owner.once('destroyed', stop)
  owner.once('did-navigate', stop)
}

exports.unwatchFile = (path, owner) => {
  const watch = watches.get(owner)
  // An earlier launch can fail after another editor has taken over the watch.
  if (watch?.path === path) watch.stop()
}

exports.cleanWatchFile = () => {
  for (const watch of watches.values()) watch.stop()
}

process.on('exit', exports.cleanWatchFile)
