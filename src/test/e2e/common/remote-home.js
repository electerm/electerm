/**
 * Give every test a completely fresh remote home.
 *
 * All real-server specs log into one account (TEST_USER) and used to share its
 * home: file-manager specs created folders at the home root, 020.trzsz-rzsz
 * uploaded straight into ~, 009.5 selected *every* entry in the home listing,
 * and leftovers from earlier specs (or earlier runs) changed what those tests
 * saw. `rz` even crashes when its target file already exists.
 *
 * So before a test's first real-server connection, wipe the account's home and
 * re-seed the same entries the local isolated home gets (see ./isolated-data.js).
 * Every test then starts from an identical, pristine home.
 *
 * This is only safe because the account is disposable: CI stands up its own
 * sshd on a fresh runner per job (src/build/bin/local-ssh-test-server.sh), and
 * the suite runs with --workers=1, so no two tests share the server at once.
 * The wipe removes every entry, dotfiles included (.ssh/authorized_keys too),
 * so pointing TEST_HOST/TEST_USER at an account whose home matters destroys it:
 * set E2E_KEEP_REMOTE_HOME=1 to skip the wipe entirely in that case.
 */
const { Client } = require('@electerm/ssh2')
const { test } = require('@playwright/test')
const {
  TEST_HOST,
  TEST_PASS,
  TEST_USER,
  TEST_PORT
} = require('./env')
const { HOME_SEED_FILES } = require('./isolated-data')

// Refuse an empty $HOME and any landing on /: every path below is relative to
// the home the login shell actually gave us, never to a path we assembled.
// `cd -P` / `pwd -P` resolve symlinks first — with the logical path a home that
// links to / passes the guard and `find .` then walks the whole filesystem.
const RESEED_COMMAND = `
set -e
[ -n "$HOME" ] || exit 1
cd -P "$HOME" || exit 1
[ "$(pwd -P)" != / ] || exit 1
find . -mindepth 1 -maxdepth 1 -exec rm -rf {} +
for f in ${HOME_SEED_FILES.join(' ')}; do
  if [ -f "/etc/skel/$f" ]; then cp -f "/etc/skel/$f" "./$f"; else : > "./$f"; fi
done
mkdir -p Documents
echo "[remote-home] reset $(whoami)@$(hostname):$(pwd)"
ls -A | sed 's/^/  /'
`

const done = new Map()

function testKey () {
  try {
    return test.info().outputPath()
  } catch {
    return `worker:${process.pid}`
  }
}

function exec (command) {
  return new Promise((resolve, reject) => {
    const conn = new Client()
    let settled = false
    const finish = (err, code) => {
      if (settled) {
        return
      }
      settled = true
      conn.end()
      if (err) {
        reject(err)
      } else if (code !== 0) {
        reject(new Error(`remote home reset exited with ${code}`))
      } else {
        resolve()
      }
    }
    conn.on('ready', () => {
      conn.exec(command, (err, stream) => {
        if (err) {
          finish(err)
          return
        }
        let code = null
        let signal = null
        stream.on('data', data => process.stdout.write(data))
        stream.stderr.on('data', data => process.stderr.write(data))
        // ssh2 reports a killed command as exit(null, 'SIG...'), which would
        // otherwise leave code at 0 and resolve a half-wiped home as success
        stream.on('exit', (c, s) => {
          if (typeof c === 'number') {
            code = c
          }
          if (s) {
            signal = s
          }
        })
        stream.on('close', () => {
          if (signal) {
            finish(new Error(`remote home reset killed by ${signal}`))
          } else if (code === null) {
            // without an exit status the wipe is unconfirmed, and the test would
            // run against a home it believes is empty
            finish(new Error('remote home reset closed without an exit status'))
          } else {
            finish(null, code)
          }
        })
      })
    })
    conn.on('error', finish)
    conn.connect({
      host: TEST_HOST,
      port: Number(TEST_PORT) || 22,
      username: TEST_USER,
      password: TEST_PASS,
      hostVerifier: () => true,
      readyTimeout: 20000
    })
  })
}

/**
 * Wipe and re-seed the test account's home, once per test. Later calls in the
 * same test are no-ops: a spec that reconnects must not lose the files it just
 * created.
 */
async function ensureFreshRemoteHome () {
  if (process.env.E2E_KEEP_REMOTE_HOME === '1') {
    return
  }
  const key = testKey()
  if (!done.has(key)) {
    // store the promise, not the result: two concurrent callers in one test
    // must share a single reset
    done.set(key, exec(RESEED_COMMAND).catch(err => {
      done.delete(key)
      throw err
    }))
  }
  await done.get(key)
}

module.exports = { ensureFreshRemoteHome, RESEED_COMMAND }
