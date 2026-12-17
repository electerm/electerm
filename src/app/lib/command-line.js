/**
 * command line support
 */

const { app, dialog } = require('electron')
const path = require('path')
const { packInfo, isTest } = require('../common/app-props')
const { findVvFile } = require('../common/vv-file')
const { version } = packInfo

let helpInfo
let options
let program
let mcpStart
let mcpLaunch

function exitWithMcpError (message) {
  console.error(message)
  try {
    dialog.showErrorBox('Electerm — MCP', message)
  } finally {
    app.exit(1)
  }
}
exports.exitWithMcpError = exitWithMcpError

function parseCommandLine (argv, options) {
  const { Command } = require('commander')
  const prog = new Command()

  prog
    .version(version)
    .name('electerm')
    .usage('[options] sshServer')
    .description(`
### Connect ssh server from command line examples:
- electerm user@xx.com
- electerm user@xx.com:22
- electerm --password password --set-env "SECRET=xxx USER=hhhh" user@xx.com:22
- electerm -l user -P 22 -i /path/to/private-key -pw password xx.com -T -t "XX Server"

### Other params examples:
- server port:
electerm -sp 30976
- load and run batch operation from json file:
electerm -bo "/home/root/works.json"
- open a .vv connection file (virt-viewer / Proxmox SPICE), connecting at once:
electerm /path/to/console.vv

### Connect an MCP client
For unattended setup, generate a random key and put it in a private mcp.json:
  {"apiKey": "<replace with your random key>"}
Quit Electerm, then start it with:
  electerm --mcp --mcp-config-file ./mcp.json
After unlock, connect the client to http://127.0.0.1:30837/mcp (default)
using Streamable HTTP. Send the same key on each request:
  Authorization: Bearer <apiKey>

With electerm --mcp alone, Electerm reuses the saved key or generates one.
For interactive setup, open Widgets, select the running MCP Server and use
Copy URL to give the client the authenticated URL.
MCP Auto Run uses its saved settings. Multi-instance mode skips CLI startup.

### other connection types
- telnet:
electerm -tp "telnet" -opts '{"host":"192.168.1.1","port":21","username":"root","password":"123456"}'
- rdp: electerm -tp "rdp" -opts '{"host":"192.168.1.1","port":3389","username":"root","password":"123456"}'
- vnc: electerm -tp "vnc" -opts '{"host":"192.168.1.1","port":3389","username":"root","password":"123456"}'
- serial: electerm -tp "serial" -opts '{"port":"COM1","baudRate":115200,"dataBits":8,"stopBits":1,"parity":"none"}'
- local: electerm -tp "local" -opts '{"title": "local terminal"}'

### Environment variables:
- DATA_PATH:
DATA_PATH=/custom/path/to/electerm-data electerm

- NO_PROXY_SERVER:
NO_PROXY_SERVER=1 electerm

- PROXY_BYPASS_LIST:
PROXY_BYPASS_LIST="127.0.0.1, 127.0.0.1" electerm

- PROXY_PAC_URL:
PROXY_PAC_URL="http://proxy.example.com/pac" electerm

- PROXY_SERVER:
PROXY_SERVER="socks5://127.0.0.1:1080" electerm
`)
    .option('-t, --title [Tab Name]', 'Specify the title of the new tab')
    .option('-l, --user <user>', 'specify a login name')
    .option('-P, --port <port>', 'specify ssh port')
    .option('-bo, --batch-op <batchOpFile>', 'load and run batch operation from json file')
    .option('--mcp', 'start the MCP Server widget for this launch')
    .option('--mcp-config-file <path>', 'read MCP widget options from a JSON file (requires --mcp)')
    .option('--reset-app-password', 'reset an unreadable local app password on startup')
    .option('-sp, --server-port <serverPort>', 'specify server port, default is')
    .option('-i, --private-key-path <path>', 'specify an SSH private key path')
    .option('-ps, --passphrase <passphrase>', 'specify an SSH private key passphrase')
    .option('-pw, --password <password>', 'specify ssh server password')
    .option('-se, --set-env <setEnv>', 'specify envs')
    .option('-so, --sftp-only', 'only show sftp panel')
    .option('-d, --init-folder <initFolder>', 'init folder got init terminal')
    .option('-tp, --tp <tp>', 'specify connection type')
    .option('-opts, --opts <opts>', 'specify connection options, json string')
    .allowUnknownOption()
    .exitOverride()

  // Chromium can reorder switches before positional values in a native
  // second-instance event. Do not consume another switch as a filename or
  // interpret the displaced value as a connection target.
  if (argv) {
    for (const [i, arg] of argv.entries()) {
      if (arg === '--') break
      const option = prog.options.find(opt => opt.is(arg))
      if (!option?.required && !option?.optional) continue
      if (argv[i + 1]?.startsWith('-')) return null
    }
  }
  try {
    prog.parse(argv, options)
  } catch (err) {
    // Parsing a second launch must never exit the running application.
    if (argv) return null
    if (err.code === 'commander.optionMissingArgument' && err.message.includes('--mcp-config-file')) {
      exitWithMcpError(err.message)
    }
    if (err.message.includes('outputHelp')) {
      process.exit(0)
    }
  }
  return prog
}

if (!isTest) {
  program = parseCommandLine()
  options = program.opts()
  helpInfo = program.helpInformation()
}

// A single leading slash on Windows still needs the sender's drive.
// On Unix the filesystem must resolve symlinks before any following '..'.
function launchFile (file, cwd) {
  if (process.platform === 'win32') {
    return path.parse(file).root.length > 1 && path.isAbsolute(file) ? file : path.resolve(cwd, file)
  }
  return path.isAbsolute(file) ? file : cwd + (cwd.endsWith('/') ? '' : '/') + file
}

function sshFile (file, cwd) {
  return /^~(?:$|[/\\])/.test(file) ? file : launchFile(file, cwd)
}

function resolveLaunchOptions (options, cwd) {
  const result = { ...options }
  // initFolder belongs to the selected shell, which may be WSL or Git Bash.
  if (typeof result.batchOp === 'string' && result.batchOp) result.batchOp = launchFile(result.batchOp, cwd)
  if (typeof result.privateKeyPath !== 'string') return result
  const key = result.privateKeyPath.trim()
  result.privateKeyPath = key && sshFile(key, cwd)
  if (!key || !result.opts) return result

  // An explicit -i replaces the identity in --opts. Keep matching entries
  // identical so mergeSshIdentity retains the certificate for the same key.
  let extra
  try {
    extra = JSON.parse(result.opts)
  } catch {
    return result
  }
  if (!extra || typeof extra !== 'object') return result
  if (extra.privateKeyPath === options.privateKeyPath) extra.privateKeyPath = result.privateKeyPath
  if (Array.isArray(extra.identityFiles)) {
    extra.identityFiles = extra.identityFiles.map(file =>
      file === options.privateKeyPath ? result.privateKeyPath : file)
  }
  if (typeof extra.certificatePath === 'string' && extra.certificatePath.trim()) {
    extra.certificatePath = sshFile(extra.certificatePath.trim(), cwd)
  }
  result.opts = JSON.stringify(extra)
  return result
}

exports.initCommandLine = function () {
  if (isTest) {
    return false
  }
  return {
    options: resolveLaunchOptions(options, process.cwd()),
    argv: program.args,
    vvFile: findVvFile(program.args),
    helpInfo
  }
}

// The sender already resolved positional .vv paths in its own working
// directory. Older Electron builds can omit additionalData, so parse their
// argv separately without changing the primary process's launch options.
exports.secondInstanceCommandLine = function (commandLine, cwd, additionalData) {
  if (additionalData?.progs) {
    const { progs } = additionalData
    return { ...progs, options: resolveLaunchOptions(progs.options, cwd) }
  }
  const prog = parseCommandLine(commandLine.slice(1), { from: 'user' })
  if (!prog) return
  return {
    options: resolveLaunchOptions(prog.opts(), cwd),
    argv: prog.args,
    vvFile: findVvFile(prog.args, cwd)
  }
}

// Only the primary process's own startup arguments can select the file.
// The single-instance socket and renderer IPC never supply this path.
exports.configureMcpLaunch = function (allowMultiInstance) {
  if (options?.mcp) mcpLaunch = { allowMultiInstance }
}

// The renderer resolves Auto Run from its database entry and saved form
// settings after unlock. Only open the CLI file if that launch will use it.
exports.prepareMcpLaunch = async function (hasMcpAutoRun) {
  const launch = mcpLaunch
  if (!launch) return
  if (launch.allowMultiInstance || hasMcpAutoRun) {
    mcpLaunch = undefined
    const notice = launch.allowMultiInstance
      ? 'Multi-instance mode is enabled. Electerm ignored --mcp and will use the usual widget Auto Run settings.'
      : 'MCP Server Auto Run is enabled. Electerm will use its saved settings and ignore --mcp for this launch.'
    console.warn(notice)
    return { notice }
  }
  try {
    launch.configPromise ??= options.mcpConfigFile === undefined
      ? Promise.resolve({})
      : require('./mcp-launch-config').readMcpConfig(options.mcpConfigFile)
    const config = await launch.configPromise
    if (mcpLaunch === launch) return { needsKey: !config.apiKey }
  } catch (err) {
    if (mcpLaunch !== launch) return
    mcpLaunch = undefined
    exitWithMcpError('Invalid MCP startup configuration: ' + err.message)
  }
}

// Commit the one-launch request in the main process, even if the initiating
// renderer reloads while the server is binding. A failed bind remains retryable.
exports.startPendingMcp = async function (fallbackKey, runWidget) {
  const launch = mcpLaunch
  if (!launch?.configPromise) return
  if (!mcpStart) {
    mcpStart = launch.configPromise.then(config => {
      if (mcpLaunch === launch) return runWidget('mcp-server', { ...config, apiKey: config.apiKey || fallbackKey })
    }).then(() => {
      mcpLaunch = undefined
    }).finally(() => {
      mcpStart = undefined
    })
  }
  await mcpStart
}

exports.withoutMcpLaunchArgs = function (argv) {
  const args = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--') return args.concat(argv.slice(i))
    if (arg === '--mcp-config-file') {
      i++
    } else if (arg !== '--mcp' && !arg.startsWith('--mcp-config-file=')) {
      args.push(arg)
      // A required value can itself look like an MCP switch.
      if (program?.options.some(opt => opt.required && opt.is(arg)) && i + 1 < argv.length) {
        args.push(argv[++i])
      }
    }
  }
  return args
}

exports.relaunch = function () {
  app.relaunch({ args: exports.withoutMcpLaunchArgs(process.argv.slice(1)) })
}
