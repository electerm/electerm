const test = require('node:test')
const assert = require('node:assert/strict')

const childProcess = require('child_process')
const originalSpawn = childProcess.spawn

async function withPlatform (platform, run) {
  const descriptor = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', {
    configurable: true,
    value: platform
  })

  try {
    await run()
  } finally {
    Object.defineProperty(process, 'platform', descriptor)
  }
}

test.afterEach(() => {
  childProcess.spawn = originalSpawn
  delete require.cache[require.resolve('../../../src/app/lib/open-file-with-editor')]
})

test('parseEditorCommand preserves quoted executable and args', () => {
  const { parseEditorCommand } = require('../../../src/app/lib/open-file-with-editor')
  const result = parseEditorCommand('"C:\\Program Files\\Notepad++\\notepad++.exe" -multiInst -nosession')

  assert.equal(result.command, 'C:\\Program Files\\Notepad++\\notepad++.exe')
  assert.deepEqual(result.args, ['-multiInst', '-nosession'])
})

test('openFileWithEditor passes the filename directly to a Windows executable', async () => {
  let spawnCall
  childProcess.spawn = (command, args, options) => {
    spawnCall = { command, args, options }

    return {
      stderr: {
        on: () => {}
      },
      on: (event, handler) => {
        if (event === 'close') {
          process.nextTick(() => handler(0))
        }
      },
      unref: () => {}
    }
  }

  const editor = 'C:\\Program Files\\Editor\\editor.exe'
  const file = 'C:\\Temp\\report & 100%!(draft).txt'
  await withPlatform('win32', async () => {
    const { openFileWithEditor } = require('../../../src/app/lib/open-file-with-editor')
    await openFileWithEditor(file, `"${editor}" --wait "one option"`)
  })

  assert.equal(spawnCall.command, editor)
  assert.deepEqual(spawnCall.args, ['--wait', 'one option', file])
  assert.equal(spawnCall.options.shell, false)
  assert.notEqual(spawnCall.options.windowsHide, true)
})

test('explicit batch editors are rejected before spawning a process', async () => {
  childProcess.spawn = assert.fail
  await withPlatform('win32', async () => {
    const { openFileWithEditor } = require('../../../src/app/lib/open-file-with-editor')
    for (const command of ['wrapper.Cmd', '"C:\\Program Files\\editor.BAT" --wait']) {
      await assert.rejects(openFileWithEditor('file.txt', command), /unsupported.*batch.*\.exe/i)
    }
  })
})

test('openFileWithEditor passes malicious filenames as a literal shell argument on Unix', async () => {
  let spawnCall
  childProcess.spawn = (command, args, options) => {
    spawnCall = { command, args, options }

    return {
      stderr: {
        on: () => {}
      },
      on: (event, handler) => {
        if (event === 'close') {
          process.nextTick(() => handler(0))
        }
      },
      unref: () => {}
    }
  }

  const originalShell = process.env.SHELL
  process.env.SHELL = '/bin/zsh'

  try {
    for (const platform of ['darwin', 'linux']) {
      await withPlatform(platform, async () => {
        const { openFileWithEditor } = require('../../../src/app/lib/open-file-with-editor')
        await openFileWithEditor('/tmp/poc";touch /tmp/pwn;#.txt', 'code --wait')
      })
      assert.equal(spawnCall.command, '/bin/zsh')
      assert.deepEqual(spawnCall.args, [
        '-l',
        '-i',
        '-c',
        'exec "$0" "$@"',
        'code',
        '--wait',
        '/tmp/poc";touch /tmp/pwn;#.txt'
      ])
      assert.equal(spawnCall.options.detached, false)
    }
  } finally {
    if (originalShell === undefined) delete process.env.SHELL
    else process.env.SHELL = originalShell
  }
})

test('parseEditorCommand rejects unmatched quotes', () => {
  const { parseEditorCommand } = require('../../../src/app/lib/open-file-with-editor')

  assert.throws(
    () => parseEditorCommand('"C:\\Program Files\\Notepad++\\notepad++.exe'),
    /unmatched quote/
  )
})
