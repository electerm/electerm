const { spawn } = require('child_process')
const { stat } = require('node:fs/promises')
const { win32 } = require('node:path')

function parseEditorCommand (command = '') {
  const input = String(command).trim()
  if (!input) {
    throw new Error('Editor command is required')
  }

  const args = []
  let current = ''
  let quote = ''

  for (let index = 0; index < input.length; index++) {
    const char = input[index]

    if (quote) {
      if (char === quote) {
        quote = ''
      } else if (char === '\\' && input[index + 1] === quote) {
        current += quote
        index++
      } else {
        current += char
      }
      continue
    }

    if (char === '"' || char === '\'') {
      quote = char
      continue
    }

    if (/\s/.test(char)) {
      if (current) {
        args.push(current)
        current = ''
      }
      continue
    }

    current += char
  }

  if (quote) {
    throw new Error('Editor command contains an unmatched quote')
  }

  if (current) {
    args.push(current)
  }

  if (!args.length) {
    throw new Error('Editor command is required')
  }

  return {
    command: args[0],
    args: args.slice(1)
  }
}

function spawnDetachedEditor (command, args, options = {}) {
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
        settle(new Error(stderr.trim() || `Editor exited with code ${code}`))
      } else {
        settle(null)
      }
    })

    const timer = setTimeout(() => settle(null), 5000)
  })
}

// These editors put a command wrapper in bin and the executable one level up.
const windowsEditorLaunchers = new Map([
  ['code.cmd', 'Code.exe'],
  ['code-insiders.cmd', 'Code - Insiders.exe'],
  ['cursor.cmd', 'Cursor.exe'],
  ['codium.cmd', 'VSCodium.exe'],
  ['windsurf.cmd', 'Windsurf.exe']
])

async function isFile (path) {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

function unsupportedEditor (command) {
  return new Error(`Unsupported Windows editor "${command}". Batch files (.bat and .cmd) and other scripts cannot run as editors. Enter the full path to the editor's .exe file.`)
}

async function resolveWindowsEditor (command) {
  const { dir, base, ext } = win32.parse(command)
  const nativeExtension = /^\.(exe|com)$/i
  if (ext && !nativeExtension.test(ext) && !windowsEditorLaunchers.has(base.toLowerCase())) {
    throw unsupportedEditor(command)
  }
  if (dir && nativeExtension.test(ext)) return command

  // Search PATH in order. Never pass a script to spawn or skip over one to
  // launch an unrelated editor with the same name elsewhere on PATH.
  const directories = dir ? [dir] : (process.env.PATH || '').split(';')
  const suffixes = ext ? [''] : ['.exe', '.com', '.bat', '.cmd']
  for (const entry of directories) {
    const directory = entry.replace(/^"|"$/g, '')
    if (!directory) continue
    for (const suffix of suffixes) {
      const candidate = win32.resolve(directory, base + suffix)
      if (!await isFile(candidate)) continue
      if (nativeExtension.test(ext || suffix)) return candidate

      const executable = windowsEditorLaunchers.get((base + suffix).toLowerCase())
      if (executable && win32.basename(directory).toLowerCase() === 'bin') {
        const editor = win32.resolve(directory, '..', executable)
        if (await isFile(editor)) return editor
      }
      throw unsupportedEditor(candidate)
    }
  }
  throw new Error(`Editor "${command}" not found. Configure the full path to the editor's .exe file.`)
}

function openFileWithEditor (filePath, editorCommand) {
  const parsed = parseEditorCommand(editorCommand)

  if (process.platform === 'win32') {
    return resolveWindowsEditor(parsed.command).then(command =>
      spawnDetachedEditor(command, [...parsed.args, filePath], {
        shell: false,
        windowsHide: true
      })
    )
  }

  const userShell = process.env.SHELL || '/bin/sh'

  return spawnDetachedEditor(userShell, [
    '-l',
    '-i',
    '-c',
    'exec "$0" "$@"',
    parsed.command,
    ...parsed.args,
    filePath
  ])
}

exports.openFileWithEditor = openFileWithEditor
exports.parseEditorCommand = parseEditorCommand
