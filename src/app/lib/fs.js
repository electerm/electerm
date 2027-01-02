const fss = require('fs/promises')
const fs = require('fs')
const log = require('../common/log')
const path = require('path')
const { isWin, isMac } = require('../common/runtime-constants')
const { promisify } = require('util')
const { exec, execFile, spawn } = require('child_process')
const execAsync = promisify(exec)
const execFileAsync = promisify(execFile)
const { getSizeCount, getSizeCountWin } = require('../common/get-folder-size-and-file-count.js')
const { readdirStat, normalizeDirPath } = require('../common/readdir-stat')
const { generateSshKeyPair } = require('../common/ssh-keygen')

const ROOT_PATH = '/'

function encodeUtf8Base64 (value) {
  return Buffer.from(String(value), 'utf8').toString('base64')
}

// Encoding function
function encodeUint8Array (uint8Arr) {
  return Buffer.from(uint8Arr).toString('base64')
}

// Decoding function
function decodeBase64String (base64String) {
  return new Uint8Array(Buffer.from(base64String, 'base64'))
}

/**
 * run cmd
 *
 * node-bash keeps its shell process alive until dispose() is called. Leaving
 * it undisposed leaked one login shell per call: on macOS ~/.bash_profile
 * commonly does `exec /bin/zsh -l`, so every local terminal info probe left a
 * `/bin/zsh -l` behind (issue #5018).
 * @param {string} cmd
 */
const run = async (cmd) => {
  const { Bash } = require('node-bash')
  const ps = new Bash({
    executableOptions: {
      '--login': true
    }
  })
  try {
    const s = await ps.invokeCommand(cmd)
    return s.stdout.toString()
  } finally {
    // Never let the shell outlive the call, whether the command worked or not.
    await ps.dispose().catch(() => {})
  }
}

/**
 * build the powershell.exe argument vector for a script.
 * the script is passed base64 encoded (UTF-16LE, powershell's -EncodedCommand)
 * as one argv entry, so powershell.exe is spawned directly with no cmd.exe
 * layer in between. that matters because a cmd.exe layer adds a double quote
 * context that no amount of escaping on the script side can control: a local
 * folder name containing `"` used to close the wrapper early and let `&`
 * reach cmd.exe as a command separator. see GHSA-ph25-cg2g-62cf
 * @param {string} cmd powershell script
 * @returns {string[]}
 */
const buildWinCmdArgs = (cmd) => {
  return [
    '-NoLogo',
    '-NonInteractive',
    '-NoProfile',
    '-EncodedCommand',
    Buffer.from(String(cmd), 'utf16le').toString('base64')
  ]
}

/**
 * run windows cmd, without a cmd.exe layer
 * @param {string} cmd powershell script
 */
const runWinCmd = (cmd) => {
  return execFileAsync('powershell.exe', buildWinCmdArgs(cmd), {
    windowsHide: true
  })
}

function spawnDetachedCommand (command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      detached: false,
      stdio: ['ignore', 'ignore', 'pipe'],
      ...options
    })
    let stderr = ''

    child.stderr.on('data', data => {
      stderr += data.toString()
    })
    child.on('error', reject)

    let settled = false
    const settle = (err) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      child.unref()
      if (err) {
        reject(err)
      } else {
        resolve()
      }
    }

    child.on('close', code => {
      if (code !== 0) {
        settle(new Error(stderr.trim() || `Command exited with code ${code}`))
      } else {
        settle(null)
      }
    })

    const timer = setTimeout(() => settle(null), 5000)
  })
}

/**
 * Escape a string for safe use inside POSIX single quotes.
 * Within single quotes the only special character is the single quote itself;
 * escape it by closing the quote, inserting an escaped quote, and reopening:
 *   '  ->  '\''
 */
function escapePosixShellArg (value) {
  return String(value).replace(/'/g, "'\\''")
}

/**
 * Build the local Windows folder-size script for a path.
 * The path travels base64-encoded and is decoded inside the script, so no
 * character of the folder name is ever seen by the PowerShell parser. That
 * matters because PowerShell treats the typographic quotes U+2018/U+2019/
 * U+201A/U+201B as ordinary single-quote delimiters, so escaping only the ASCII
 * apostrophe let a folder name close the literal and run the rest of its name
 * as code. See GHSA-h4v2-5hq4-wc2g.
 * @param {string} folderPath
 * @returns {string}
 */
function buildFolderSizeWinScript (folderPath) {
  const encoded = encodeUtf8Base64(folderPath)
  return `$p=[System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${encoded}'));Get-ChildItem -LiteralPath $p -Recurse | Where-Object { ! $_.PSIsContainer } | Measure-Object -Property Length -Sum`
}

function getFolderSizeWin (folderPath) {
  return runWinCmd(
    buildFolderSizeWinScript(folderPath)
  ).then(res => getSizeCountWin(res.stdout))
}

function getFolderSize (folderPath) {
  if (isWin) {
    return getFolderSizeWin(folderPath)
  }
  const safePath = escapePosixShellArg(folderPath)
  return run(`du -sh '${safePath}' && find '${safePath}' -type f | wc -l`)
    .then(getSizeCount)
}

/**
 * rm -rf directory
 * @param {string} localFolderPath absolute path of directory
 */
const rmrf = (localFolderPath) => {
  return fss.rm(localFolderPath, { recursive: true, force: true })
}

/**
 * Recursive copy helper for Node.js < 16.7.0 (where fs.cp doesn't exist)
 */
async function cpRecursive (src, dest) {
  const stat = await fss.stat(src)
  if (stat.isDirectory()) {
    await fss.mkdir(dest, { recursive: true })
    const entries = await fss.readdir(src)
    for (const entry of entries) {
      await cpRecursive(path.join(src, entry), path.join(dest, entry))
    }
  } else {
    await fss.copyFile(src, dest)
  }
}

/**
 * cp from to
 * @param {string} from absolute source path
 * @param {string} to absolute destination path
 */
const cp = async (from, to) => {
  if (typeof fss.cp === 'function') {
    return fss.cp(from, to, { recursive: true, force: true })
  }
  return cpRecursive(from, to)
}

/**
 * mv from to
 * @param {string} from absolute source path
 * @param {string} to absolute destination path
 */
const mv = async (from, to) => {
  try {
    await fss.rename(from, to)
  } catch (error) {
    if (!error || error.code !== 'EXDEV') {
      throw error
    }
    // Cross-device move: copy then remove
    await cp(from, to)
    await fss.rm(from, { recursive: true, force: true })
  }
  return true
}

/**
 * create an empty file, fails when the name is already taken
 * @param {string} localFolderPath absolute path
 */
const touch = (localFilePath) => {
  return fss.writeFile(localFilePath, '', { flag: 'wx' })
}

/**
 * open file
 * @param {string} localFolderPath absolute path
 */
const openFile = (localFilePath) => {
  if (isWin) {
    const script = '$path = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($env:ELECTERM_OPEN_FILE_PATH_B64)); Invoke-Item -LiteralPath $path'
    return spawnDetachedCommand('powershell.exe', [
      '-NoLogo',
      '-NonInteractive',
      '-Command',
      script
    ], {
      windowsHide: true,
      env: {
        ...process.env,
        ELECTERM_OPEN_FILE_PATH_B64: encodeUtf8Base64(localFilePath)
      }
    })
  }
  return spawnDetachedCommand(isMac ? 'open' : 'xdg-open', [localFilePath])
}

async function listWindowsRootPath () {
  const drives = await new Promise((resolve, reject) => {
    const { exec } = require('child_process')
    const command = 'powershell.exe -Command "Get-PSDrive -PSProvider FileSystem | Select-Object -ExpandProperty Root"'

    exec(command, { encoding: 'utf8' }, (error, stdout, stderr) => {
      if (error) {
        reject(error)
        return
      }
      if (stderr) {
        reject(new Error(stderr))
        return
      }
      const drives = stdout.split('\r\n')
        .map(line => line.trim())
        // Accept any valid Windows path that ends with backslash
        .filter(line => /^[^<>:"/\\|?*]+:\\$/.test(line))
        .map(drive => drive.slice(0, -1)) // Remove trailing backslash
      resolve(drives)
    })
  })
  const distros = await listWslDistros()
  return [...drives, ...distros]
}

async function listWslDistros () {
  try {
    const { stdout } = await execAsync('wsl.exe -l -q', { encoding: 'buffer' })
    const output = Buffer.from(stdout).toString('utf16le').replace(/^\uFEFF/, '')
    const distros = output.split(/\r?\n/)
      .map(line => line.trim())
      .filter(Boolean)
      .map(name => '\\\\wsl.localhost\\' + name)
    return distros
  } catch {
    return []
  }
}

const readCustom = (p1, len, ...args) => {
  return new Promise((resolve, reject) => {
    fs.read(p1, new Uint8Array(len), ...args, (err, n, buffer) => {
      if (err) {
        return reject(err)
      }
      return resolve({ n, newArr: encodeUint8Array(buffer) })
    })
  })
}

const writeCustom = (p1, arr) => {
  return new Promise((resolve, reject) => {
    const narr = decodeBase64String(arr)
    // A single fs.write may only write part of a transfer chunk. With an
    // open descriptor writeFile writes all bytes at the current position.
    fs.writeFile(p1, narr, (err) => {
      if (err) {
        return reject(err)
      }
      return resolve(1)
    })
  })
}

// Publish a completed download without replacing a file that was created
// during the transfer. FAT and some network shares lack hard links.
async function publishFile (source, destination) {
  try {
    await fss.link(source, destination)
  } catch (err) {
    if (!['EPERM', 'EXDEV', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EINVAL'].includes(err.code)) throw err
    await fss.copyFile(source, destination, fs.constants.COPYFILE_EXCL)
  }
}

const openCustom = async (...args) => {
  return new Promise((resolve, reject) => {
    fs.open(...args, (err, n) => {
      if (err) {
        return reject(err)
      }
      return resolve(n)
    })
  })
}

const closeCustom = async (...args) => {
  return new Promise((resolve, reject) => {
    fs.close(...args, (err) => {
      if (err) {
        return reject(err)
      }
      return resolve(true)
    })
  })
}

const statCustom = async (...args) => {
  const st = await fss.stat(...args)
  st.isD = st.isDirectory()
  st.isF = st.isFile()
  return st
}

/**
 * Directory listing with per-entry info in a single round trip, see
 * src/app/common/readdir-stat.js
 */
async function readdirStatAsync (_path) {
  return readdirStat(_path, await readdirNames(_path))
}

async function readdirNames (_path) {
  if (_path === ROOT_PATH && isWin) {
    return listWindowsRootPath()
  }
  return fss.readdir(normalizeDirPath(_path))
}

const fsExport = Object.assign(
  {},
  fss,
  {
    getFolderSize,
    run,
    runWinCmd,
    rmrf,
    touch,
    cp,
    mv,
    openFile,
    readCustom,
    writeCustom,
    publishFile,
    openCustom,
    closeCustom,
    statCustom,
    readdirStatAsync,
    generateSshKeyPair,
    // download an icon into <data dir>/icons, see lib/icon-download.js
    saveIconFromUrl: (...args) => require('./icon-download').saveIconFromUrl(...args)
  },
  {
    readdirAsync: readdirNames,
    statAsync: (...args) => {
      return fss.stat(...args)
        .then(res => {
          return {
            ...res,
            isDirectory: res.isDirectory()
          }
        })
    },
    lstatAsync: (...args) => {
      return fss.lstat(...args)
        .then(res => {
          return {
            ...res,
            isDirectory: res.isDirectory(),
            isSymbolicLink: res.isSymbolicLink()
          }
        })
    },
    readFile: (...args) => {
      return fss.readFile(...args, 'utf8')
    },
    readFileAsBase64: (...args) => {
      return fss.readFile(...args)
        .then(res => {
          return res.toString('base64')
        })
    },
    writeFile: (path, txt, mode) => {
      return fss.writeFile(path, txt, { mode })
        .then(() => true)
        .catch((e) => {
          log.error('fs.writeFile', e)
          return false
        })
    }
  }
)

module.exports = {
  fsExport,
  // not part of fsExport: this is not something the renderer may call
  buildWinCmdArgs,
  buildFolderSizeWinScript
}
