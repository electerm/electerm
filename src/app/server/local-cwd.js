// Resolve the foreground job of this PTY, including a nested interactive shell.
// The renderer never supplies an OS pid. Job control can be off, or a short-
// lived foreground job can exit mid-read; in either case use the owning shell.
const { execFile } = require('node:child_process')
const { readFile, readlink } = require('node:fs/promises')
const { promisify } = require('node:util')
const run = promisify(execFile)
const supportsLocalCwd = ['darwin', 'linux'].includes(process.platform)

async function foregroundPid (pid) {
  if (process.platform === 'darwin') {
    const { stdout } = await run('/bin/ps', ['-o', 'tpgid=', '-p', String(pid)], { timeout: 1500 })
    return Number(stdout.trim())
  }
  const stat = await readFile(`/proc/${pid}/stat`, 'utf8')
  // comm is parenthesized and can contain spaces or closing parentheses.
  return Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[5])
}

async function processCwd (pid) {
  if (process.platform === 'linux') return readlink(`/proc/${pid}/cwd`)
  const { stdout } = await run('/usr/sbin/lsof', ['-anP', '-d', 'cwd', '-p', String(pid), '-Fn0'], { timeout: 2000 })
  // NUL field terminators preserve spaces and newlines in a directory name.
  return stdout.split('\0').find(field => field.startsWith('n/'))?.slice(1)
}

async function readLocalCwd (pid) {
  const foreground = await foregroundPid(pid)
  if (foreground > 0 && foreground !== pid) {
    const cwd = await processCwd(foreground).catch(() => '')
    if (cwd) return cwd
  }
  return processCwd(pid)
}

// Sample on subscribe and after terminal activity. Coalesce output bursts and
// run at most one lookup at a time, including when a command exits mid-lookup.
function watchLocalCwd (pid, publish) {
  let timer
  let reading = false
  let dirty = false
  let closed = false
  let previous = ''
  function refresh () {
    dirty = true
    if (!closed && !timer && !reading) timer = setTimeout(sample, 250)
  }
  async function sample () {
    timer = null
    dirty = false
    reading = true
    try {
      const cwd = await readLocalCwd(pid)
      if (!closed && cwd && cwd !== previous) {
        previous = cwd
        publish(cwd)
      }
    } catch {
      // The process may have exited. A later terminal write retries the lookup.
    } finally {
      reading = false
      if (dirty) refresh()
    }
  }
  refresh()
  return {
    refresh,
    close () {
      closed = true
      clearTimeout(timer)
    }
  }
}

module.exports = { supportsLocalCwd, watchLocalCwd }
