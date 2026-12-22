const { Readable } = require('node:stream')
const fs = require('node:fs')
const { randomUUID } = require('node:crypto')

// Pass the path as a single positional argument, never as shell source.
function quote (value) {
  return "'" + value.replaceAll("'", "'\\''") + "'"
}

// Work in the destination directory so publishing is a same-filesystem rename.
// Only the SSH channel carries the file contents, including binary data.
const writer = `set -eu
PATH=/usr/bin:/bin:/usr/sbin:/sbin
export PATH
umask 077
target=$1
case "$target" in /*) ;; *) exit 2 ;; esac
parent=\${target%/*}
cd -P "\${parent:-/}"
file=./\${target##*/}
if stat -c '%i' . >/dev/null 2>&1; then
  metadata() { stat -c '%u %g %a %h %d %i %s %Y %Z' "$file"; }
else
  metadata() { stat -f '%u %g %Lp %l %d %i %z %m %c' "$file"; }
fi
snapshot() {
  [ ! -L "$file" ] || return 2
  if [ -e "$file" ]; then
    [ -f "$file" ] && [ ! -u "$file" ] && [ ! -g "$file" ] || return 2
    metadata
  fi
}
old=$(snapshot)
size=$2
ready=$3
done=$4
if [ -n "$old" ]; then
  set -- $old
  [ "$4" = 1 ] || exit 2
  owner=$1:$2
  mode=$3
fi
stage=$(mktemp -d ./.electerm.XXXXXXXXXX)
trap 'rm -f "$stage/data"; rmdir "$stage"' EXIT
trap 'exit 1' HUP INT TERM
echo "$ready"
cat > "$stage/data"
actual=$(wc -c < "$stage/data")
[ "$actual" -eq "$size" ] || exit 3
if [ -n "$old" ]; then
  chown "$owner" "$stage/data"
  chmod "$mode" "$stage/data"
fi
current=$(snapshot)
[ "$current" = "$old" ] || exit 4
mv -f "$stage/data" "$file"
echo "$done"`

function elevatedUpload (transfer, password) {
  const { conn, dstPath, fsize } = transfer
  const prompt = randomUUID()
  const ready = randomUUID()
  const done = randomUUID()
  const auth = password ? '-S -p ' + prompt : '-n'
  const cmd = `sudo ${auth} -- /bin/sh -c ${quote(writer)} electerm ${quote(dstPath)} ${fsize} ${ready} ${done}`
  const failure = new Error('sudo upload failed. Check sudo access, password and destination permissions.')
  let channel, source
  let finished = false
  let output = ''
  let diagnostic = ''
  const timeout = setTimeout(() => finish(false), 30000)
  function finish (success) {
    if (finished) return
    finished = true
    clearTimeout(timeout)
    password = ''
    source?.destroy()
    channel?.close()
    if (transfer.onDestroy) return
    if (success) transfer.onEnd({ transferred: fsize })
    else transfer.onError(failure)
  }
  transfer.activeTransfer = {
    destroy: () => finish(false),
    pause: () => source?.pause(),
    resume: () => source?.resume()
  }
  conn.exec(cmd, (error, stream) => {
    if (error) return finish(false)
    if (finished) return stream.close()
    channel = stream
    stream.on('error', () => finish(false))
    stream.on('close', code => finish(code === 0 && output.includes(done)))
    stream.stderr.on('data', chunk => {
      diagnostic = (diagnostic + chunk).slice(-4096)
      if (!source && diagnostic.includes(prompt)) {
        if (!password) return finish(false)
        diagnostic = ''
        stream.write(password + '\n')
        password = ''
      }
    })
    stream.on('data', chunk => {
      output = (output + chunk).slice(-4096)
      if (finished || source || !output.includes(ready)) return
      clearTimeout(timeout)
      password = ''
      source = transfer.editorText !== undefined
        ? Readable.from([Buffer.from(transfer.editorText)])
        : fs.createReadStream(null, { fd: transfer.srcHandle, start: 0 })
      transfer.srcHandle = null
      source.on('error', () => finish(false))
      source.on('data', () => transfer.onData(source.bytesRead ?? fsize))
      source.pipe(stream)
      if (transfer.pausing) source.pause()
    })
  })
}

module.exports = { elevatedUpload }
