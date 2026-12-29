const { describe, it, before, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const Module = require('node:module')

const originalLoad = Module._load
let cli
const argv = process.argv
let dir
let file
const dialogs = []
const exits = []

describe('MCP launch config', () => {
  before(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'electerm-mcp-'))
    file = path.join(dir, 'settings with spaces.vv')
    process.argv = [process.execPath, 'electerm', '--mcp', '--mcp-config-file', file]
    Module._load = function (id, ...args) {
      if (id === 'electron') {
        return {
          ipcMain: {},
          app: { exit: code => exits.push(code) },
          dialog: { showErrorBox: (title, message) => dialogs.push(message) }
        }
      }
      if (id === '../common/app-props') return { packInfo: { version: '1' } }
      return originalLoad.call(this, id, ...args)
    }
    try {
      require('../../app/lib/mcp-launch-config')
      cli = require('../../app/lib/command-line')
    } finally {
      Module._load = originalLoad
      process.argv = argv
    }
    await fs.writeFile(file, JSON.stringify({ port: 31000, apiKey: 'fixture', enableTasks: false }))
  })

  after(async () => fs.rm(dir, { recursive: true, force: true }))

  it('retains a failed launch and shares a successful retry across callers', async () => {
    const launch = cli.initCommandLine()
    assert.equal(launch.options.mcp, true)
    assert.deepEqual(launch.argv, [])
    assert.equal(launch.vvFile, null)
    cli.configureMcpLaunch(false)
    assert.deepEqual(await cli.prepareMcpLaunch(false), { needsKey: false })
    assert.ok(!JSON.stringify(cli.initCommandLine()).includes('fixture'))
    const config = { port: 31000, apiKey: 'fixture', enableTasks: false }
    let attempts = 0
    const start = async (id, actual) => {
      assert.equal(id, 'mcp-server')
      assert.deepEqual(actual, config)
      if (++attempts === 1) throw new Error('port occupied')
    }
    await assert.rejects(cli.startPendingMcp(undefined, start), /port occupied/)
    await Promise.all([cli.startPendingMcp(undefined, start), cli.startPendingMcp(undefined, start)])
    await cli.startPendingMcp(undefined, start)
    assert.equal(attempts, 2)
  })

  it('ignores the CLI file for multi-instance mode or effective Auto Run and reports the reason once', async () => {
    await fs.unlink(file)
    for (const multi of [true, false]) {
      cli.configureMcpLaunch(multi)
      const { notice } = await cli.prepareMcpLaunch(!multi)
      assert.match(notice, multi ? /Multi-instance/ : /Auto Run/)
      assert.equal(await cli.prepareMcpLaunch(false), undefined)
      await cli.startPendingMcp(undefined, assert.fail)
    }
    assert.deepEqual(exits, [])
  })

  it('reports an actionable desktop error for missing or invalid files and exits with status 1', async () => {
    await fs.rm(file, { force: true })
    cli.configureMcpLaunch(false)
    await cli.prepareMcpLaunch(false)
    assert.match(dialogs.at(-1), /ENOENT/)
    await fs.writeFile(file, '{"apiKey":"fixture", invalid}')
    cli.configureMcpLaunch(false)
    await cli.prepareMcpLaunch(false)
    assert.match(dialogs.at(-1), /valid JSON/)
    assert.ok(!dialogs.at(-1).includes('fixture'))
    assert.deepEqual(exits, [1, 1])
  })

  it('drops launch flags on restart and preserves other options, values and operands', () => {
    const keep = ['app', '--user', 'someone', '--password', '--mcp', '--', '--mcp']
    for (const fileArgs of [['--mcp-config-file', 'config with spaces.json'], ['--mcp-config-file=config.json']]) {
      assert.deepEqual(cli.withoutMcpLaunchArgs(['app', ...fileArgs, '--mcp', ...keep.slice(1)]), keep)
    }
  })

  it('rejects malformed, unknown and unsafe options without quoting file content', async () => {
    const { readMcpConfig } = require('../../app/lib/mcp-launch-config')
    const file = path.join(dir, 'invalid.json')
    for (const input of [
      'null', '[]', '{"apiKey":"fixture", invalid}', '{"fixture":true}',
      '{"enableSftpWrite":"false"}', '{"autoRun":true}', '{"port":65536}',
      '{"host":"0.0.0.0"}', '{"commandBlacklist":"[fixture"}'
    ]) {
      await fs.writeFile(file, input)
      await assert.rejects(readMcpConfig(file), err => !err.message.includes('fixture'))
    }
    await assert.rejects(readMcpConfig(dir), /regular MCP config file/)
    await assert.rejects(readMcpConfig(path.join(dir, 'missing.json')), { code: 'ENOENT' })
  })
})
