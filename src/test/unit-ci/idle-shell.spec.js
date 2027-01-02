const { test } = require('node:test')
const assert = require('node:assert/strict')
const { registerHooks } = require('node:module')

global.window = {}
// Stub only the independent SSH exec channel. The renderer registry, xterm
// row/cursor checks and per-connection cache go through the production path.
const hook = registerHooks({
  resolve (specifier, context, nextResolve) {
    if (specifier === './terminal-apis.ts') {
      return {
        url: 'data:text/javascript,export const execCmd = (...args) => window.probe(...args); export const runCmd = (...args) => window.startupProbe(...args)',
        shortCircuit: true
      }
    }
    return nextResolve(specifier, context)
  }
})
const moduleReady = import('../../client/components/terminal/idle-shell.ts').finally(() => hook.deregister())

function attach (shell, prompt, ssh = false) {
  const buffer = {
    row: prompt,
    type: 'normal',
    cursorX: prompt.length,
    cursorY: 1,
    baseY: 0,
    getLine () {
      return { translateToString: (trim, start, end) => this.row.slice(start, end).trimEnd() }
    }
  }
  const session = {
    pid: 'test',
    isLocal: () => !ssh,
    isSsh: () => ssh,
    attachAddon: {
      socket: { readyState: 1 },
      hasReceivedInitialData: true,
      _lineHasUnsubmittedInput: () => false,
      getLastOutputTime: () => 10
    },
    term: { buffer: { active: buffer } },
    startupQueue: { getLocalExec: () => ({ shell, args: [] }) }
  }
  window.refs.set('term-test', session)
  return session
}

for (const transport of ['ssh', 'telnet', 'serial']) {
  const prompts = ['user@host:~$ ']
  if (transport !== 'ssh') prompts.push('router#', 'switch>', '<HUAWEI>', 'router(config-if)#')
  for (const prompt of prompts) {
    test(`queued ${transport} input resumes at ${prompt.trim()} after authentication`, async () => {
      const { getIdleShellType, hasStartupPrompt } = await moduleReady
      const { StartupQueue } = await import('../../client/components/terminal/startup-queue.ts')
      const session = attach('/bin/bash', 'Password: ', true)
      const addon = session.attachAddon
      window.probe = () => ({ exitCode: 0, stdout: '/bin/bash\n' })
      session.isSsh = () => transport === 'ssh'
      session.isTelnet = () => transport === 'telnet'
      session.isSerial = () => transport === 'serial'
      session.props = { tab: { id: 'test', type: transport } }
      const queue = new StartupQueue(session, { hasStartupPrompt })
      session.startupQueue = queue
      const sent = []
      queue.queue.push({ type: 'delayed_script', isLast: true, execute: () => sent.push('command') })
      addon._passwordPromptDetected = true
      await queue.start(queue.token)
      addon._passwordPromptDetected = false
      for (const challenge of ['OTP: ', 'OTP>', 'Username>', 'Passcode:', 'Press enter to continue']) {
        session.term.buffer.active.row = challenge
        session.term.buffer.active.cursorX = challenge.length
        await queue.onOutputParsed(addon)
        assert.deepEqual(sent, [], challenge)
      }
      session.term.buffer.active.row = prompt
      session.term.buffer.active.cursorX = prompt.length
      if (transport !== 'ssh') assert.equal(await getIdleShellType('test'), '')
      queue.running = true
      assert.equal(await hasStartupPrompt(session, { duringStartup: true }), true)
      queue.running = false
      await queue.onOutputParsed(addon)
      assert.deepEqual(sent, ['command'])
      queue.dispose()
    })
  }
}

test('Ctrl+C restores manual input at an unrecognized prompt without replaying startup', async t => {
  const { hasStartupPrompt } = await moduleReady
  const { Terminal } = require('@xterm/headless')
  const { StartupQueue } = await import('../../client/components/terminal/startup-queue.ts')
  const { default: AttachAddon } = await import('../../client/components/terminal/attach-addon-custom.ts')
  global.document = { hidden: true }
  window.store = { triggerResize () {} }
  const session = attach('/bin/zsh', '')
  session.localShell = '/bin/zsh'
  session.props = {
    tab: { id: 'test', type: 'local', startDirectoryLocal: '/srv', runScripts: [{ script: 'echo ready' }] },
    config: {}
  }
  session.notifyOnData = () => {}
  const term = new Terminal({ allowProposedApi: true })
  const sent = []
  const addon = new AttachAddon(term, { readyState: 1, send: data => sent.push(data) })
  await addon._initBase()
  const warnings = []
  const queue = new StartupQueue(session, { hasStartupPrompt, warn: message => warnings.push(message) })
  queue.waitForFirstPrompt = async () => true
  session.term = term
  term.parent = session
  session.startupQueue = queue
  session.attachAddon = addon
  t.after(() => { queue.dispose(); addon.dispose(); term.dispose() })
  queue.runInitScript()
  addon.onMsg({ data: 'Password: ' })
  await t.waitFor(() => assert.equal(queue.running, false))
  addon.sendToServer('test\r')
  addon.onMsg({ data: '\r\n➜  ~ ' })
  await new Promise(resolve => addon._drainOutput(resolve))
  await queue.onOutputParsed(addon)
  addon.sendToServer('echo ')
  addon.sendToServer('held\r')
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /Ctrl\+C/)
  assert.equal(queue.pausedForPassword, addon)
  assert.deepEqual(sent, ['test\r'])
  addon.sendToServer('\x03')
  addon.sendToServer('pwd\r')
  queue.onShellPrompt()
  assert.deepEqual(sent, ['test\r', '\x03', 'pwd\r'])
  assert.equal(queue.authResumeTimer, null)
  assert.equal(queue.queue.length, 0)
})

test('uses the actual local executable and common empty shell prompts', async () => {
  const { getIdleShellType } = await moduleReady
  for (const [executable, prompt, shell] of [
    ['/bin/sh', '$ ', 'sh'],
    ['/bin/bash', 'user@host:~/dir$ ', 'bash'],
    ['/bin/bash', '[root@host dir]# ', 'bash'],
    ['/bin/zsh', 'user@host ~ % ', 'zsh'],
    ['/bin/zsh', 'host% ', 'zsh'],
    ['/bin/fish', 'user@host ~> ', 'fish'],
    ['/bin/bash', '用户@主机:~/项目$ ', 'bash'],
    ['/bin/zsh', '❯ ', 'zsh'],
    ['C:\\Windows\\system32\\cmd.exe', 'C:\\Users\\Test>', 'cmd'],
    ['powershell.exe', 'PS C:\\Program Files> ', 'powershell'],
    ['/usr/local/bin/pwsh', 'PS /home/test> ', 'pwsh']
  ]) {
    attach(executable, prompt)
    assert.equal(await getIdleShellType('test'), shell, prompt)
  }
  for (const prompt of ['>>> ', 'mysql> ', 'postgres=# ', 'router#', 'Password: ', '> ', 'user@host:~$ echo $']) {
    attach('/bin/bash', prompt)
    assert.equal(await getIdleShellType('test'), '', prompt)
  }
  attach('/usr/bin/custom', '$ ')
  assert.equal(await getIdleShellType('test'), '')
  const interrupted = attach('/bin/bash', '$ ')
  interrupted.startupQueue.getLocalExec = () => ({ shell: '/bin/bash', args: ['-c', 'some-script'] })
  assert.equal(await getIdleShellType('test'), '')
  interrupted.startupQueue.getLocalExec = () => ({ shell: '/bin/bash', args: ['/d'] })
  assert.equal(await getIdleShellType('test'), '')
})

test('the idle prompt identifies the path convention for PowerShell downloads', async () => {
  const { getIdleShellInfo } = await moduleReady
  for (const [prompt, windowsPaths] of [['PS /home/test> ', false], ['PS C:\\Users\\Test> ', true]]) {
    attach('pwsh', prompt)
    const info = await getIdleShellInfo('test')
    assert.equal(info.shell, 'pwsh')
    assert.equal(info.windowsPaths, windowsPaths)
  }
})

test('startup can verify an idle prompt without treating a running command as idle', async () => {
  const { getIdleShellType } = await moduleReady
  const session = attach('/bin/bash', 'user@host:~$ ')
  session.startupQueue.running = true
  assert.equal(await getIdleShellType('test'), '')
  assert.equal(await getIdleShellType('test', { duringStartup: true }), 'bash')
  session.cmdAddon = { currentCommand: 'cat' }
  assert.equal(await getIdleShellType('test', { duringStartup: true }), '')
  session.cmdAddon = null
  session.term.buffer.active.row = ''
  session.term.buffer.active.cursorX = 0
  assert.equal(await getIdleShellType('test', { duringStartup: true }), '')
})

test('a move preserves a tracked idle prompt without marking a submitted command idle', async t => {
  const { getIdleShellType } = await moduleReady
  const { Terminal } = require('@xterm/headless')
  const { SerializeAddon } = require('@xterm/addon-serialize')
  const { CommandTrackerAddon } = await import('../../client/components/terminal/command-tracker-addon.ts')
  const { default: AttachAddon } = await import('../../client/components/terminal/attach-addon-custom.ts')
  const { serializeForMove, restoreMovedScreen } = await import('../../client/components/terminal/terminal-move.ts')
  const create = () => {
    const session = attach('/bin/bash', '')
    const term = session.term = new Terminal({ allowProposedApi: true })
    term.parent = session
    term.loadAddon(session.cmdAddon = new CommandTrackerAddon())
    session.attachAddon = new AttachAddon(term, { readyState: 1, send () {} })
    t.after(() => { session.attachAddon.dispose(); term.dispose() })
    return session
  }
  const source = create()
  const serializer = new SerializeAddon()
  source.term.loadAddon(serializer)
  await new Promise(resolve => source.term.write('\x1b]633;A\x07Example$ \x1b]633;B\x07', resolve))
  source.attachAddon.hasReceivedInitialData = true
  source.attachAddon._lastInputTime = 0
  assert.equal(await getIdleShellType('test'), 'bash')
  for (const awaiting of [false, true]) {
    source.attachAddon._awaitingOutput = awaiting
    const target = create()
    await restoreMovedScreen(target.term, serializeForMove(source.term, serializer))
    target.cmdAddon.shellIntegrationActive = source.cmdAddon.shellIntegrationActive
    target.attachAddon.restoreMoveInputState(source.attachAddon.getMoveInputState())
    assert.equal(await getIdleShellType('test'), awaiting ? '' : 'bash')
  }
})

test('a quick command invalidates an old visible prompt before the server echoes anything', async t => {
  const { getIdleShellType } = await moduleReady
  const { Terminal } = require('@xterm/headless')
  const { default: AttachAddon } = await import('../../client/components/terminal/attach-addon-custom.ts')
  const session = attach('/bin/bash', 'user@host:~$ ')
  session.startupQueue.running = true
  const terminal = new Terminal({ allowProposedApi: true })
  await new Promise(resolve => terminal.write('user@host:~$ ', resolve))
  const sent = []
  const addon = new AttachAddon(terminal, { readyState: 1, send: data => sent.push(data) })
  await addon._initBase()
  addon.hasReceivedInitialData = true
  addon._lastDataTime = Date.now() - 1000
  addon._lastInputTime = 0
  session.term = terminal
  session.attachAddon = addon
  terminal.parent = session
  t.after(() => { addon.dispose(); terminal.dispose() })
  assert.equal(await getIdleShellType('test', { duringStartup: true }), 'bash')
  addon._sendData('cat\r')
  assert.deepEqual(sent, ['cat\r'])
  assert.equal(terminal.buffer.active.getLine(0).translateToString(true).trimEnd(), 'user@host:~$')
  assert.equal(await getIdleShellType('test', { duringStartup: true }), '', '不能用尚未更新的旧提示符证明 cat 已退出')
  addon._lastDataTime = addon._lastInputTime
  assert.equal(await getIdleShellType('test', { duringStartup: true }), '', 'same-tick input still needs fresh output')
})

async function startupSession (t, tab) {
  const { hasStartupPrompt } = await moduleReady
  const { Terminal } = require('@xterm/headless')
  const { StartupQueue } = await import('../../client/components/terminal/startup-queue.ts')
  const { default: AttachAddon } = await import('../../client/components/terminal/attach-addon-custom.ts')
  global.document = { hidden: true }
  window.store = { triggerResize () {} }
  const session = attach('/bin/zsh', '')
  session.localShell = '/bin/zsh'
  session.props = {
    tab: { id: 'test', type: 'local', ...tab },
    config: {}
  }
  session.notifyOnData = () => {}
  const term = new Terminal({ allowProposedApi: true })
  const sent = []
  const addon = new AttachAddon(term, { readyState: 1, send: data => sent.push(data) })
  await addon._initBase()
  const queue = new StartupQueue(session, { hasStartupPrompt })
  session.term = term
  term.parent = session
  session.startupQueue = queue
  session.attachAddon = addon
  t.after(() => { queue.dispose(); addon.dispose(); term.dispose() })
  const feed = data => {
    addon.onMsg({ data })
    return new Promise(resolve => addon._drainOutput(resolve))
  }
  queue.waitForFirstPrompt = async () => true
  addon.waitForOutputIdle = async () => true
  return { queue, session, addon, sent, feed }
}

for (const typing of [false, true]) {
  test('explicit bookmark scripts can continue in tmux, typing=' + typing, async t => {
    const { queue, addon, sent, feed } = await startupSession(t, {
      runScripts: [{ script: 'tmux new-session -s work' }, { script: 'cd /srv', delay: 100 }]
    })
    const delay = Promise.withResolvers()
    queue.waitForScriptDelay = () => delay.promise
    queue.runInitScript()
    await feed('\x1b[?1049h\r\nuser@host:~$ ')
    if (typing) addon.sendToServer('echo typing ')
    delay.resolve()
    await t.waitFor(() => assert.equal(queue.running, false))
    assert.deepEqual(sent, ['tmux new-session -s work\r', typing ? 'echo typing ' : 'cd /srv\r'])
  })

  test('an OSC prompt after authentication resumes against the parsed line, typing=' + typing, async t => {
    const { CommandTrackerAddon } = await import('../../client/components/terminal/command-tracker-addon.ts')
    const { queue, session, addon, sent, feed } = await startupSession(t, {
      runScripts: [{ script: 'sudo -v' }, { script: 'echo ready' }]
    })
    session.cmdAddon = new CommandTrackerAddon()
    session.term.loadAddon(session.cmdAddon)
    session.cmdAddon.onPrompt(queue.onShellPrompt)
    const prompt = '\x1b]633;A\x07user@host:~$ \x1b]633;B\x07'
    await feed(prompt)
    queue.runInitScript()
    await feed('sudo -v\r\n[sudo] password for user: ')
    await t.waitFor(() => assert.equal(queue.running, false))
    assert.equal(queue.pausedForPassword, addon)
    addon.sendToServer('test\r')
    if (typing) addon.sendToServer('echo typing ')
    await feed('\r\n\x1b]633;D;0\x07\x1b]633;P;Cwd=/home/user\x07' + prompt)
    await t.waitFor(() => {
      assert.ok(!queue.pausedForPassword)
      assert.equal(queue.running, false)
    })
    assert.deepEqual(sent, ['sudo -v\r', 'test\r', typing ? 'echo typing ' : 'echo ready\r'])
  })
}

for (const finished of [false, true]) {
  test('the login prompt belongs to the entire login, user command finished=' + finished, async t => {
    const { queue, addon, sent, feed } = await startupSession(t, {
      runScripts: [{ script: 'echo ready', delay: 100 }]
    })
    const delay = Promise.withResolvers()
    queue.waitForScriptDelay = () => delay.promise
    queue.runInitScript()
    await feed('Username: ')
    addon.sendToServer('alice\r')
    await feed('\r\nOTP: ')
    addon.sendToServer('test-response\r')
    addon.sendToServer('cat\r')
    await feed('\r\nuser@host:~$ ')
    if (finished) await feed('cat\r\n^C\r\nuser@host:~$ ')
    delay.resolve()
    await t.waitFor(() => {
      assert.ok(!queue.pausedForPassword)
      assert.equal(queue.running, false)
    })
    const expected = ['alice\r', 'test-response\r', 'cat\r']
    if (finished) expected.push('echo ready\r')
    assert.deepEqual(sent, expected)
  })

  test('cd and a multiline startup script precede a user command, finished=' + finished, async t => {
    const script = 'echo warmup\necho two'
    const { queue, addon, sent, feed } = await startupSession(t, {
      startDirectoryLocal: '/srv',
      runScripts: [{ script }, { script: 'echo ready', delay: 100 }]
    })
    const delay = Promise.withResolvers()
    queue.waitForScriptDelay = () => delay.promise
    await feed('user@host:~$ ')
    queue.runInitScript()
    await t.waitFor(() => assert.equal(sent.length, 2))
    addon.sendToServer('cat\r')
    const prompt = 'user@host:/srv$ '
    const cd = "cd -- '/srv'\r"
    await feed(cd + '\n' + prompt + 'echo warmup\r\nwarmup\r\n' + prompt + 'echo two\r\ntwo\r\n' + prompt)
    if (finished) await feed('cat\r\n^C\r\n' + prompt)
    delay.resolve()
    await t.waitFor(() => assert.equal(queue.running, false))
    const expected = [cd, script + '\r', 'cat\r']
    if (finished) expected.push('echo ready\r')
    assert.deepEqual(sent, expected)
  })

  test('integration repaints the restored prompt before a user command, finished=' + finished, async t => {
    const { CommandTrackerAddon } = await import('../../client/components/terminal/command-tracker-addon.ts')
    const { session, queue, addon, sent, feed } = await startupSession(t, {
      startDirectoryLocal: '/srv',
      runScripts: [{ script: 'echo ready', delay: 100 }]
    })
    session.props.config.showCmdSuggestions = true
    session.cmdAddon = new CommandTrackerAddon()
    session.term.loadAddon(session.cmdAddon)
    const ready = Promise.withResolvers()
    const delay = Promise.withResolvers()
    queue.waitForFirstPrompt = async () => sent.length ? ready.promise : true
    queue.waitForScriptDelay = () => delay.promise
    await feed('user@host:~$ ')
    queue.runInitScript()
    await t.waitFor(() => assert.equal(sent.length, 1))
    await feed(sent[0] + '\nuser@host:/srv$ ')
    ready.resolve(true)
    await t.waitFor(() => assert.ok(addon.outputSuppressed))
    addon.sendToServer(finished ? 'pwd\r' : 'cat\r')
    const prompt = '\x1b]633;P;Cwd=/srv\x07\x1b]633;A\x07user@host:/srv$ \x1b]633;B\x07'
    await feed('hidden echo\r\n' + prompt)
    if (finished) await feed('pwd\r\n/srv\r\n' + prompt)
    delay.resolve()
    await t.waitFor(() => assert.equal(queue.running, false))
    assert.deepEqual(sent.slice(2), finished ? ['pwd\r', 'echo ready\r'] : ['cat\r'])
  })
}

for (const [scenario, ready] of [
  ['late cd prompt', false],
  ['cd echo before user input', false],
  ['split terminal query', false],
  ['separate prompts', true],
  ['coalesced prompts with full scrollback', true],
  ['changed cwd', true]
]) {
  test('startup waits for a prompt for each submitted command: ' + scenario, async t => {
    const query = scenario === 'split terminal query'
    const { queue, session, addon, sent, feed } = await startupSession(t, {
      startDirectoryLocal: query ? '' : '/srv',
      runScripts: [{ script: 'echo ready', delay: 100 }]
    })
    const delay = Promise.withResolvers()
    queue.waitForScriptDelay = () => delay.promise
    const full = scenario === 'coalesced prompts with full scrollback'
    const { term } = session
    if (full) await feed('line\r\n'.repeat(term.options.scrollback + term.rows))
    await feed('user@host:~$ ')
    queue.runInitScript()
    const cd = "cd -- '/srv'\r"
    const prompt = 'user@host:/srv$ '
    const command = scenario === 'changed cwd' ? 'cd /tmp\r' : 'pwd\r'
    const reply = 'pwd\r\n/srv\r\n' + prompt
    if (query) {
      addon.sendToServer('cat\r')
      await feed('\x1b[')
      await feed('6n\x1b[?25h')
    } else if (scenario === 'cd echo before user input') {
      await t.waitFor(() => assert.equal(sent[0], cd))
      await feed(cd + '\n')
      addon.sendToServer('cat\r')
      await feed(prompt)
    } else {
      addon.sendToServer(ready ? command : 'cat\r')
      await t.waitFor(() => assert.equal(sent.length, 2))
      await feed(cd + '\n' + prompt + (full ? reply : ''))
      if (scenario === 'separate prompts') await feed(reply)
      if (scenario === 'changed cwd') await feed(command + '\nuser@host:/tmp$ ')
    }
    delay.resolve()
    await t.waitFor(() => assert.equal(queue.running, false))
    const expected = query ? ['cat\r'] : [cd, 'cat\r']
    assert.deepEqual(sent, ready ? [cd, command, 'echo ready\r'] : expected)
    assert.equal(term.markers.length, 0)
  })
}

test('requires a clean connected terminal and no text beyond the cursor', async () => {
  const { getIdleShellType } = await moduleReady
  const mutations = [
    t => { t.attachAddon._lineHasUnsubmittedInput = () => true },
    t => { t.attachAddon._pendingInputUnknown = true },
    t => { t.attachAddon._lastInputTime = 11 },
    t => { t.attachAddon.socket.readyState = 3 },
    t => { t.attachAddon.socket.moving = true },
    t => { t.attachAddon.socket.attached = false },
    t => { t.attachAddon.outputSuppressed = true },
    t => { t.startupQueue.running = true },
    t => { t.term.buffer.active.type = 'alternate' },
    t => { t.term.buffer.active.row += 'echo data' },
    t => { t.cmdAddon = { currentCommand: 'python' } },
    t => { t.state = { sessionStopped: true } },
    t => { t.isLocal = () => false }
  ]
  for (const mutate of mutations) {
    const session = attach('/bin/bash', '$ ')
    mutate(session)
    assert.equal(await getIdleShellType('test'), '', mutate.toString())
  }
})

test('shares a successful SSH probe and checks the target again when it returns', async () => {
  const { getIdleShellType } = await moduleReady
  let calls = 0
  window.probe = (pid, command, timeout, options) => {
    calls++
    assert.equal(pid, 'test')
    assert.equal(command, 'printf "%s\\n" "$SHELL"')
    assert.ok(timeout > 0 && timeout < 5000)
    assert.equal(options.silent, true)
    return { exitCode: 0, stdout: '/bin/bash\n' }
  }
  attach('', '$ ', true)
  assert.deepEqual(await Promise.all([getIdleShellType('test'), getIdleShellType('test')]), ['bash', 'bash'])
  assert.equal(calls, 1)
  for (const result of [{ timedOut: true }, { exitCode: 1 }, { exitCode: 0, stdout: 'failed\n/bin/bash' }, { exitCode: 0, stdout: '/bin/cli' }]) {
    attach('', '# ', true)
    window.probe = () => result
    assert.equal(await getIdleShellType('test'), '')
  }
  attach('', '$ ', true)
  window.probe = async () => { throw new Error('exec refused') }
  assert.equal(await getIdleShellType('test'), '')

  for (const mutate of [
    t => { t.attachAddon._lineHasUnsubmittedInput = () => true },
    t => { t.attachAddon.socket.moving = true },
    t => { t.attachAddon = { ...t.attachAddon } },
    t => { t.pid = 'reconnected' },
    () => { attach('', '$ ', true) }
  ]) {
    const session = attach('', '$ ', true)
    let finish
    window.probe = () => new Promise(resolve => { finish = resolve })
    const pending = getIdleShellType('test')
    mutate(session)
    finish({ exitCode: 0, stdout: '/bin/bash\n' })
    assert.equal(await pending, '')
  }
})

test('a rejected SSH channel stays unknown for startup and never exempts approvals', async t => {
  const { getIdleShellType } = await moduleReady
  const { detectRemoteShell } = await import('../../client/components/terminal/shell-detect.ts')
  t.mock.method(console, 'warn', () => {})
  attach('', '$ ', true)
  let attempts = 0
  const refused = () => { throw new Error('SSH channel rejected') }
  window.probe = () => { attempts++; return refused() }
  assert.equal(await detectRemoteShell(undefined), '')
  assert.equal(attempts, 0)
  assert.equal(await detectRemoteShell('test'), '')
  assert.equal(await getIdleShellType('test'), '')
  assert.deepEqual(await Promise.all([getIdleShellType('test'), getIdleShellType('test')]), ['', ''])
  assert.equal(await getIdleShellType('test'), '')
  assert.equal(attempts, 3)
  attach('', '$ ', true)
  assert.equal(await getIdleShellType('test'), '')
  assert.equal(attempts, 4)
})

test('startup probe requires a clean successful exec result before naming a shell', async t => {
  const { detectRemoteShell } = await import('../../client/components/terminal/shell-detect.ts')
  const results = [
    [{ exitCode: 0, stdout: '/bin/zsh\n', stderr: '', timedOut: false }, 'zsh'],
    [{ exitCode: 0, stdout: '/usr/bin/cli\n', stderr: '', timedOut: false }, ''],
    [{ exitCode: 0, stdout: '/bin/bash\n', stderr: 'warning', timedOut: false }, ''],
    [{ exitCode: 1, stdout: '/bin/bash\n', stderr: '', timedOut: false }, ''],
    [{ exitCode: 0, stdout: '/bin/bash\n', stderr: '', timedOut: true }, '']
  ]
  for (const [result, expected] of results) {
    window.probe = () => result
    assert.equal(await detectRemoteShell('test'), expected)
  }
})

test('a timed-out approval probe can recover on the next command in the same connection', async t => {
  const { getIdleShellType } = await moduleReady
  t.mock.timers.enable({ apis: ['setTimeout'] })
  attach('', '$ ', true)
  let attempts = 0
  window.probe = () => {
    attempts++
    return attempts === 1 ? new Promise(() => {}) : { exitCode: 0, stdout: '/bin/bash\n' }
  }
  const pending = Promise.all([getIdleShellType('test'), getIdleShellType('test')])
  t.mock.timers.tick(2000)
  assert.deepEqual(await pending, ['', ''])
  assert.deepEqual(await Promise.all([getIdleShellType('test'), getIdleShellType('test')]), ['bash', 'bash'])
  assert.equal(await getIdleShellType('test'), 'bash')
  assert.equal(attempts, 2)
})

test('PowerShell can send OSC A and the prompt in separate terminal writes', async () => {
  const { Terminal } = require('@xterm/headless')
  const { CommandTrackerAddon } = await import('../../client/components/terminal/command-tracker-addon.ts')
  const { getIdleShellType } = await moduleReady
  const session = attach('powershell.exe', '')
  const xterm = new Terminal({ allowProposedApi: true })
  session.term = xterm
  session.cmdAddon = new CommandTrackerAddon()
  xterm.loadAddon(session.cmdAddon)
  const write = data => new Promise(resolve => {
    const event = xterm.onWriteParsed(() => { event.dispose(); resolve() })
    xterm.write(data)
  })
  try {
    await write('\x1b]633;A\x07')
    assert.equal(await getIdleShellType('test'), '')
    await write('PS C:\\Users\\Test> ')
    assert.equal(await getIdleShellType('test'), 'powershell')
    await write('pending')
    assert.equal(await getIdleShellType('test'), '')
    await write('\r\nPS C:\\Users\\Test> ')
    assert.equal(await getIdleShellType('test'), '')
  } finally {
    xterm.dispose()
  }
})

test('a PowerShell prompt clears a pending download when the command exited without a handshake', async t => {
  const { Terminal } = require('@xterm/headless')
  const { CommandTrackerAddon } = await import('../../client/components/terminal/command-tracker-addon.ts')
  const { TransferClientBase } = await import('../../client/components/terminal/transfer-client-base.ts')
  const { getIdleShellInfo } = await moduleReady
  const session = attach('pwsh.exe', '')
  const term = session.term = new Terminal({ allowProposedApi: true })
  term.loadAddon(session.cmdAddon = new CommandTrackerAddon())
  const client = new TransferClientBase(session)
  t.after(() => { client.destroy(); term.dispose() })
  const write = text => new Promise(resolve => term.write(text, resolve))
  await write('\x1b]633;A\x07PS C:\\Users\\Test> ')
  client.setMcpSelection({ saveFolder: 'docs', allowedNames: ['notes'] }, (await getIdleShellInfo('test')).commandFinished)
  await write('sz notes\r\n\x1b]633;C\x07')
  assert.ok(client.pendingMcpSelection)
  await write('sz was not found\r\n\x1b]633;A\x07PS C:\\Users\\Test> ')
  await t.waitFor(() => assert.equal(client.pendingMcpSelection, null))

  // A resize can wrap a perfectly good prompt, making it unusable for
  // starting a command. The fresh OSC prompt still ends the old command.
  client.setMcpSelection({ saveFolder: 'docs', allowedNames: ['notes'] }, (await getIdleShellInfo('test')).commandFinished)
  await write('sz notes\r\n\x1b]633;C\x07')
  term.resize(14, 24)
  await write('sz was not found\r\n\x1b]633;A\x07PS C:\\Users\\Test> ')
  assert.equal(await getIdleShellInfo('test'), undefined)
  assert.equal(client.pendingMcpSelection, null)
  assert.equal(session.cmdAddon._promptListeners.size, 0)
})

test('a wrapped CMD prompt can retire a download but cannot start another command', async t => {
  const { Terminal } = require('@xterm/headless')
  const { TransferClientBase } = await import('../../client/components/terminal/transfer-client-base.ts')
  const { getIdleShellInfo } = await moduleReady
  const session = attach('cmd.exe', '')
  const term = session.term = new Terminal({ allowProposedApi: true })
  const client = new TransferClientBase(session)
  t.after(() => { client.destroy(); term.dispose() })
  const write = text => new Promise(resolve => term.write(text, resolve))
  const prompt = 'C:\\Users\\Test Folder\\Documents>'
  await write(prompt)
  const { commandFinished } = await getIdleShellInfo('test')
  client.setMcpSelection({ saveFolder: 'docs', allowedNames: ['notes'] }, commandFinished)
  await write('sz notes\r\n')
  term.resize(14, 24)
  await write('C:\\Users\\Other Folder\\Documents>')
  assert.equal(commandFinished(), false)
  assert.ok(client.pendingMcpSelection)
  await write('\r\nsz was not found\r\n' + prompt)
  assert.equal(await getIdleShellInfo('test'), undefined)
  assert.equal(commandFinished(), true)
  await t.waitFor(() => assert.equal(client.pendingMcpSelection, null))
})

test('wrapped prompts distinguish wide-character padding from real spaces', async () => {
  const { Terminal } = require('@xterm/headless')
  const { getIdleShellInfo } = await moduleReady
  const session = attach('cmd.exe', '')
  for (const prompt of ['C:\\Users\\Test\\项目\\Reports>', 'C:\\Users\\Test\\ 项目\\Reports>']) {
    for (const cols of [14, 15, 16, 17, 18]) {
      const term = session.term = new Terminal({ allowProposedApi: true })
      const write = text => new Promise(resolve => term.write(text, resolve))
      try {
        await write(prompt)
        const { commandFinished } = await getIdleShellInfo('test')
        await write('sz notes\r\n')
        term.resize(cols, 24)
        await write(prompt)
        assert.equal(commandFinished(), true, prompt + ' at ' + cols + ' columns')
        assert.equal(await getIdleShellInfo('test'), undefined)
      } finally {
        term.dispose()
      }
    }
  }
})

test('tracks a custom OSC prompt through xterm and invalidates it when input or the foreground program changes', async () => {
  const { Terminal } = require('@xterm/headless')
  const { CommandTrackerAddon } = await import('../../client/components/terminal/command-tracker-addon.ts')
  const { getIdleShellType } = await moduleReady
  for (const shell of ['bash', 'zsh', 'fish']) {
    const session = attach(shell, '')
    const xterm = new Terminal({ allowProposedApi: true })
    session.term = xterm
    const tracker = new CommandTrackerAddon()
    xterm.loadAddon(tracker)
    session.cmdAddon = tracker
    const write = data => new Promise(resolve => {
      const event = xterm.onWriteParsed(() => { event.dispose(); resolve() })
      xterm.write(data)
    })
    try {
      await write('\x1b]633;A\x07⟦测试⟧ ➜ ')
      assert.equal(await getIdleShellType('test'), shell)
      await write('appended')
      assert.equal(await getIdleShellType('test'), '')
      await write('\r\n> ')
      assert.equal(await getIdleShellType('test'), '')
      await write('\r\n\x1b]633;A\x07')
      await write('⟦另一目录⟧ ➜ \x1b]633;B\x07')
      assert.equal(await getIdleShellType('test'), shell)
      await write('echo pending')
      assert.equal(await getIdleShellType('test'), '')
      await write('\x1b]633;C\x07\r\n$ ')
      assert.equal(await getIdleShellType('test'), '')
      await write('\x1b]633;E;python\x07\r\n>>> ')
      assert.equal(await getIdleShellType('test'), '')
    } finally {
      xterm.dispose()
    }
  }
})
