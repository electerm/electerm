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

describe('MCP launch config', () => {
  before(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'electerm-mcp-'))
    const file = path.join(dir, 'settings with spaces.json')
    process.argv = [process.execPath, 'electerm', '--mcp', '--mcp-config-file', file]
    Module._load = function (id, ...args) {
      if (id === 'electron') return { ipcMain: {} }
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

  it('parses the real flags and delivers the config once, outside forwarded argv', async () => {
    const launch = cli.initCommandLine()
    assert.equal(launch.options.mcp, true)
    assert.deepEqual(launch.argv, [])
    await cli.prepareMcpLaunch()
    assert.ok(!JSON.stringify(cli.initCommandLine()).includes('fixture'))
    assert.deepEqual(cli.takeMcpLaunchConfig(), { port: 31000, apiKey: 'fixture', enableTasks: false })
    assert.equal(cli.takeMcpLaunchConfig(), undefined)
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
