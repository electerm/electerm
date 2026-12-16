const { mkdtempSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { spawn } = require('node:child_process')
const { ROOT_PREFIX } = require('./launch-options')

// One X server per slot isolates keyboard focus and the system clipboard.
// Xvfb writes the chosen display number only once it is ready for clients.
function startDisplay (servers) {
  return new Promise((resolve, reject) => {
    const server = spawn('Xvfb', ['-displayfd', '1', '-screen', '0', '1280x1024x24', '-nolisten', 'tcp'],
      { stdio: ['ignore', 'pipe', 'pipe'] })
    servers.push(server)
    // Xvfb also writes harmless keyboard warnings on every client disconnect.
    let stderr = ''
    server.stderr.on('data', data => { stderr = (stderr + data).slice(-4096) })
    server.once('error', reject)
    server.once('close', code => reject(new Error(`Xvfb exited with ${code}: ${stderr}`)))
    server.stdout.once('data', data => resolve(':' + data.toString().trim()))
  })
}

/**
 * One parent directory for every isolated root of this run. Playwright workers
 * are child processes of this one and inherit its env, so exporting the path is
 * enough for ./launch-options.js to find it — and unlike a marker file on disk it
 * cannot be overwritten by, or delete the roots of, a second run happening at the
 * same time.
 */
module.exports = async function globalSetup ({ workers }) {
  const slots = Number(process.env.E2E_WORKERS || 1)
  if (!Number.isInteger(slots) || slots < 1 || slots > 4 || workers > slots) {
    throw new Error('Parallel E2E needs a local SSH fixture per worker. Provision --workers N and set E2E_WORKERS=N.')
  }
  // Electron installs its binary on first require. Resolve it once before
  // workers can race to extract or execute the same binary on a fresh runner.
  if (workers > 1) require('electron')
  process.env.E2E_RUN_ROOT = mkdtempSync(join(tmpdir(), `${ROOT_PREFIX}run-`))
  if (!process.env.E2E_WORKERS) return
  const servers = []
  const stop = () => {
    for (const server of servers) server.kill()
  }
  try {
    const displays = await Promise.all(Array.from({ length: workers }, () => startDisplay(servers)))
    process.env.E2E_DISPLAYS = JSON.stringify(displays)
    return stop
  } catch (err) {
    stop()
    throw err
  }
}
