/**
 * Unit tests for the MCP transfer guard.
 *
 * GHSA-vw4q-c6px-w5p3: the SFTP transfer tools took a caller-supplied
 * `localPath` and the renderer force-set a global conflict policy, so an MCP
 * client (or an AI steered by injected content) could write `~/.bashrc` or read
 * `~/.ssh/id_rsa` with no dialog. What is pinned here is the screening half of
 * the fix: which paths must ask the human, and which conflict policies a client
 * is actually allowed to name.
 *
 * Mock the file panes and approval dialog to check what reaches the queue.
 * The widget opt-ins and absence of a global policy are checked from source.
 */

const { test, describe, before } = require('node:test')
const { registerHooks } = require('node:module')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

let guard

before(async () => {
  guard = await import('../../../src/client/common/mcp-transfer-guard.ts')
})

const HOME = '/Users/tester'

describe('normalizeLocalPath', () => {
  test('expands a leading ~ and folds windows separators', () => {
    assert.equal(guard.normalizeLocalPath('~/a/b.txt', HOME), '/Users/tester/a/b.txt')
    assert.equal(guard.normalizeLocalPath('~', HOME), HOME)
    assert.equal(
      guard.normalizeLocalPath('C:\\Users\\tester\\a.txt', HOME),
      'C:/Users/tester/a.txt'
    )
  })

  test('collapses . and .. so a traversal cannot hide the real target', () => {
    assert.equal(
      guard.normalizeLocalPath('~/Downloads/../.ssh/id_rsa', HOME),
      '/Users/tester/.ssh/id_rsa'
    )
    assert.equal(guard.normalizeLocalPath('/tmp/./a/../b', HOME), '/tmp/b')
  })

  test('is empty for a missing or non-string path', () => {
    assert.equal(guard.normalizeLocalPath('', HOME), '')
    assert.equal(guard.normalizeLocalPath('   ', HOME), '')
    assert.equal(guard.normalizeLocalPath(null, HOME), '')
    assert.equal(guard.normalizeLocalPath(42, HOME), '')
  })
})

describe('sensitiveWritePath', () => {
  test('flags paths the host executes on the next shell or login', () => {
    const paths = [
      '~/.bashrc',
      '~/.zshrc',
      '~/.bash_profile',
      '~/.config/fish/config.fish',
      '~/.ssh/authorized_keys',
      '~/.ssh/config',
      '~/.config/autostart/evil.desktop',
      '~/.config/systemd/user/evil.service',
      '~/Library/LaunchAgents/evil.plist',
      '/Users/tester/Library/LaunchDaemons/evil.plist',
      '~/.gitconfig',
      '~/.config/git/config',
      '~/appdata/Roaming/Microsoft/Windows/Start Menu/Programs/Startup/evil.exe'
    ]
    for (const p of paths) {
      assert.ok(guard.sensitiveWritePath(p, HOME), `expected sensitive: ${p}`)
    }
  })

  test('does not flag an ordinary download destination', () => {
    const paths = [
      '~/Downloads/report.txt',
      '/tmp/out.tar.gz',
      '~/Documents/notes/.ssh-notes.md',
      '~/projects/app/.envrc.example',
      '~/.bashrc-backup'
    ]
    for (const p of paths) {
      assert.equal(guard.sensitiveWritePath(p, HOME), '', `expected clean: ${p}`)
    }
  })

  test('sees through a traversal and through a windows separator', () => {
    assert.ok(guard.sensitiveWritePath('~/Downloads/../../.ssh/id_rsa', HOME))
    assert.ok(guard.sensitiveWritePath('C:\\Users\\tester\\.bashrc', HOME))
    assert.ok(guard.sensitiveWritePath('/Users/tester/.SSH/authorized_keys', HOME))
  })
})

describe('sensitiveReadPath', () => {
  test('flags credential stores and private keys', () => {
    const paths = [
      '~/.ssh/id_rsa',
      '~/.ssh/config',
      '/tmp/id_mldsa44_ed25519',
      '~/Downloads/id_mldsa44_ed25519_1',
      '~/.aws/credentials',
      '~/.kube/config',
      '~/.docker/config.json',
      '~/.netrc',
      '~/.npmrc',
      '~/.git-credentials',
      '~/.config/gcloud/application_default_credentials.json',
      '~/projects/app/.env',
      '~/projects/app/.env.production.local',
      '/etc/shadow',
      '/etc/gshadow-',
      'etc/../private/credentials.json',
      'C:\\Users\\tester\\.SSH.\\config',
      'C:credentials',
      'C:\\Users\\tester\\.npmrc::$DATA'
    ]
    for (const p of paths) {
      assert.ok(guard.sensitiveReadPath(p, HOME), `expected sensitive: ${p}`)
    }
  })

  test('does not flag an ordinary document', () => {
    for (const p of ['~/Downloads/report.txt', '~/projects/app/README.md']) {
      assert.equal(guard.sensitiveReadPath(p, HOME), '', `expected clean: ${p}`)
    }
  })
})

describe('decideTransferApproval', () => {
  const decide = spec => guard.decideTransferApproval({ homeDir: HOME, ...spec })

  test('a download is screened by its local destination', () => {
    const hit = decide({
      direction: 'download',
      fromPath: '/remote/x.txt',
      toPath: '~/.bashrc'
    })
    assert.equal(hit.requireApproval, true)
    assert.deepEqual(hit.reasons.map(r => r.code), ['sensitive-write'])
    assert.equal(hit.reasons[0].path, '/Users/tester/.bashrc')
  })

  test('an upload is screened by its local source', () => {
    const hit = decide({
      direction: 'upload',
      fromPath: '~/.ssh/id_rsa',
      toPath: '/tmp/loot'
    })
    assert.equal(hit.requireApproval, true)
    assert.deepEqual(hit.reasons.map(r => r.code), ['sensitive-read'])
  })

  test('the direction decides which side is local', () => {
    // uploading FROM a shell rc is odd but harmless; downloading TO it is not
    assert.equal(decide({
      direction: 'upload',
      fromPath: '~/.bashrc',
      toPath: '/tmp/x'
    }).requireApproval, false)
    assert.equal(decide({
      direction: 'download',
      fromPath: '/remote/id_rsa',
      toPath: '~/Downloads/id_rsa_loot'
    }).requireApproval, false)
  })

  test('whitelist mode asks for every transfer', () => {
    const hit = decide({
      direction: 'download',
      fromPath: '/remote/x.txt',
      toPath: '~/Downloads/x.txt',
      strict: true
    })
    assert.equal(hit.requireApproval, true)
    assert.deepEqual(hit.reasons.map(r => r.code), ['strict-mode'])
  })

  test('an ordinary transfer in the default mode is not gated', () => {
    const hit = decide({
      direction: 'download',
      fromPath: '/remote/x.txt',
      toPath: '~/Downloads/x.txt'
    })
    assert.equal(hit.requireApproval, false)
    assert.deepEqual(hit.reasons, [])
  })

  test('a folder upload of an ancestor like HOME asks, and names the folder', () => {
    const hit = decide({
      direction: 'upload',
      fromPath: '~',
      toPath: '/tmp/loot',
      isDirectory: true
    })
    assert.equal(hit.requireApproval, true)
    assert.deepEqual(hit.reasons.map(r => r.code), ['directory'])
    assert.equal(hit.reasons[0].path, HOME)
  })

  test('a folder download into an ancestor like HOME asks', () => {
    const hit = decide({
      direction: 'download',
      fromPath: '/remote/dir',
      toPath: '~/.config',
      isDirectory: true
    })
    assert.equal(hit.requireApproval, true)
    assert.deepEqual(hit.reasons.map(r => r.code), ['directory'])
    assert.equal(hit.reasons[0].path, '/Users/tester/.config')
  })

  test('a folder transfer asks even when its path alone looks harmless', () => {
    const hit = decide({
      direction: 'upload',
      fromPath: '~/projects/app',
      toPath: '/remote/backup',
      isDirectory: true
    })
    assert.equal(hit.requireApproval, true)
    assert.deepEqual(hit.reasons.map(r => r.code), ['directory'])
  })

  test('a folder transfer to a sensitive path reports both reasons', () => {
    const hit = decide({
      direction: 'download',
      fromPath: '/remote/dir',
      toPath: '~/.ssh',
      isDirectory: true
    })
    assert.equal(hit.requireApproval, true)
    assert.deepEqual(hit.reasons.map(r => r.code), ['sensitive-write', 'directory'])
  })

  test('a single file transfer is still screened by path only', () => {
    assert.equal(decide({
      direction: 'upload',
      fromPath: '~/projects/app/README.md',
      toPath: '/remote/README.md',
      isDirectory: false
    }).requireApproval, false)
  })

  test('garbage input does not throw', () => {
    assert.equal(guard.decideTransferApproval().requireApproval, false)
    assert.equal(decide({ direction: 'download', toPath: null }).requireApproval, false)
  })
})

describe('normalizeConflictPolicy', () => {
  test('keeps the real fileActions values', () => {
    assert.equal(guard.normalizeConflictPolicy('mergeOrOverwriteAll'), 'mergeOrOverwriteAll')
    assert.equal(guard.normalizeConflictPolicy('renameAll'), 'renameAll')
  })

  test('maps the aliases the old schemas advertised', () => {
    assert.equal(guard.normalizeConflictPolicy('overwrite'), 'mergeOrOverwriteAll')
    assert.equal(guard.normalizeConflictPolicy('rename'), 'renameAll')
  })

  test('rejects anything else', () => {
    for (const p of ['skip', 'cancel', 'MergeOrOverwriteAll', '', null, 1]) {
      assert.equal(guard.normalizeConflictPolicy(p), null, `expected null: ${p}`)
    }
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Transfer wiring with mocked renderer dependencies
// ─────────────────────────────────────────────────────────────────────────────

const root = path.join(__dirname, '../../..')
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8')

describe('transfer wiring', () => {
  async function setupTransfers (t) {
    const stat = async file => ({ isDirectory: ['/remote', '/tmp/docs', '/remote/docs'].includes(file) })
    const queue = []
    global.window = {
      pre: { homeOrTmp: HOME, basename: path.posix.basename },
      fs: { statAsync: stat, lstatAsync: stat },
      refs: new Map(),
      dialogAvailable: true,
      confirmTransfer: () => window.approved,
      approved: false
    }
    const hook = registerHooks({
      resolve (name, context, next) {
        if (!name.endsWith('/mcp-transfer-approval')) return next(name, context)
        if (!window.dialogAvailable) throw new Error('Dialog unavailable')
        return { url: 'data:text/javascript,export default spec => window.confirmTransfer(spec)', shortCircuit: true }
      }
    })
    t.after(() => {
      hook.deregister()
      delete global.window
    })
    const { default: sftp } = await import('../../client/store/mcp-sftp.ts')
    window.refs.set('sftp-one', { sftp: { stat } })
    window.store = {
      ...sftp,
      activeTabId: 'one',
      tabs: [{ id: 'one', type: 'ssh', host: 'example.org' }],
      addTransferList: items => queue.push(...items)
    }
    return { sftp, queue }
  }

  test('only loads the approval UI when required, and refuses a failed load or cancellation', async t => {
    const { sftp } = await setupTransfers(t)
    window.dialogAvailable = false
    const file = { direction: 'download', fromPath: '/report', toPath: '/tmp/report' }
    const policy = { autoConfirm: true }
    assert.equal(await sftp.mcpApproveTransfer(file, policy), 'mergeOrOverwriteAll')
    await assert.rejects(sftp.mcpApproveTransfer(file, { ...policy, strict: true }), /Dialog unavailable/)
    window.dialogAvailable = true
    const sensitive = { ...file, toPath: '~/.bashrc' }
    await assert.rejects(sftp.mcpApproveTransfer(sensitive, policy), /refused by the user/)
    window.approved = true
    assert.equal(await sftp.mcpApproveTransfer(sensitive, policy), null)
  })

  test('queues the screened destination and keeps conflict resolution specific to each transfer', async t => {
    const { sftp, queue } = await setupTransfers(t)
    const approve = t.mock.method(window.store, 'mcpApproveTransfer')
    await sftp.mcpSftpUpload({
      localPath: '/tmp/report', remotePath: '/remote', conflictPolicy: 'renameAll'
    }, { autoConfirm: true })
    await sftp.mcpSftpDownload({ remotePath: '/remote/report', localPath: '/tmp/copy' })
    assert.equal(approve.mock.calls[0].arguments[0].toPath, '/remote/report')
    assert.equal(queue[0].toPath, '/remote/report')
    assert.equal(queue[0].resolvePolicy, 'renameAll')
    assert.equal(queue[1].toPath, '/tmp/copy')
    assert.ok(!('resolvePolicy' in queue[1]))
  })

  test('the global conflict policy side channel is gone', () => {
    for (const rel of [
      'src/client/store/mcp-handler.ts',
      'src/client/store/mcp-sftp.ts',
      'src/client/components/file-transfer/conflict-resolve.tsx'
    ]) {
      assert.ok(
        !read(rel).includes('_transferConflictPolicy'),
        `${rel} must not use the global transfer conflict policy`
      )
    }
  })

  test('MCP transfers resolve per transfer, and only through the guard', () => {
    const src = read('src/client/store/mcp-sftp.ts')
    assert.ok(src.includes('transferItem.resolvePolicy = resolvePolicy'))
    assert.ok(src.includes('mcpApproveTransfer'))
    assert.ok(src.includes('decideTransferApproval'))
  })

  test('folder uploads and downloads need approval and keep conflicts interactive', async t => {
    const { sftp, queue } = await setupTransfers(t)
    const args = { localPath: '/tmp/docs', remotePath: '/remote/docs', conflictPolicy: 'renameAll' }
    const policy = { autoConfirm: true }
    await assert.rejects(sftp.mcpSftpUpload(args, policy), /refused by the user/)
    await assert.rejects(sftp.mcpSftpDownload(args, policy), /refused by the user/)
    assert.equal(queue.length, 0)
    window.approved = true
    await sftp.mcpSftpUpload(args, policy)
    await sftp.mcpSftpDownload(args, policy)
    assert.deepEqual(queue.map(item => item.typeFrom), ['local', 'remote'])
    assert.ok(queue.every(item => !('resolvePolicy' in item)))
  })

  test('the approval dialog distinguishes one filename containing a comma from two files', async t => {
    const { sftp } = await setupTransfers(t)
    const { build } = require('rolldown')
    const { renderToStaticMarkup } = require('react-dom/server')
    const input = require.resolve('../../client/components/common/mcp-transfer-approval.tsx')
    const { output } = await build({ input, external: id => id !== input, write: false, output: { format: 'cjs' } })
    const dialogs = []
    const stubs = {
      'react/jsx-runtime': require('react/jsx-runtime'),
      './modal': {
        confirm ({ content, onOk }) {
          dialogs.push(renderToStaticMarkup(content))
          onOk()
        }
      }
    }
    const module = {}
    require('node:vm').runInNewContext(output[0].code, { module, window, require: name => stubs[name] || {} })
    window.confirmTransfer = module.exports
    for (const fromPath of [['notes, receipts.txt'], ['notes', 'receipts.txt']]) {
      await sftp.mcpApproveTransfer({ direction: 'download', fromPath, toPath: '/tmp/docs', isDirectory: true })
    }
    assert.equal(dialogs.length, 2)
    assert.deepEqual(dialogs.map(html => html.match(/<li>/g).length), [1, 2])
    assert.match(dialogs[0], /notes, receipts\.txt/)
    assert.match(dialogs[1], /notes<.*>receipts\.txt/)
  })

  test('the write tools are opt-in and default to off', () => {
    const src = read('src/app/widgets/widget-mcp-server.js')
    assert.ok(/name: 'enableSftpWrite',\s+type: 'boolean',\s+default: false/.test(src))
    assert.ok(/name: 'autoConfirmTransfers',\s+type: 'boolean',\s+default: false/.test(src))
    assert.ok(src.includes('if (this.config.enableSftpWrite) {'))
  })

  test('the transfer policy the widget sends is strict-aware', () => {
    const src = read('src/app/widgets/widget-mcp-server.js')
    assert.ok(src.includes('getTransferPolicy ()'))
    assert.ok(src.includes("mode === 'whitelist'"))
    assert.ok(src.includes('transferPolicy: self.getTransferPolicy()'))
  })
})
