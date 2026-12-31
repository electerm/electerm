const { test } = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')

test('web keeps Themes in the default sidebar and hides Remote in custom layouts', async t => {
  const hook = Module.registerHooks({
    resolve (name, context, next) {
      if (name === './constants') {
        return { shortCircuit: true, url: 'data:text/javascript,export const terminalRemoteLabel="Electerm Remote"' }
      }
      return next(name, context)
    }
  })
  global.window = { et: { isWebApp: true } }
  t.after(() => {
    hook.deregister()
    delete global.window
  })
  const { normalizeLeftSideBarIcons, leftSidebarIconIds } = await import('../../client/common/left-sidebar-icon-defs.js')
  const { default: defaults } = await import('../../client/common/default-setting.js')
  const web = ['bookmarks', 'quickConnect', 'terminalThemes', 'setting', 'settingSync', 'widgets']
  assert.equal(leftSidebarIconIds.has('remoteHost'), false)
  assert.deepEqual(normalizeLeftSideBarIcons(), web)
  assert.deepEqual(normalizeLeftSideBarIcons([...defaults.leftSideBarIcons]), web)
  assert.deepEqual(normalizeLeftSideBarIcons(['setting', 'remoteHost', 'widgets']), ['setting', 'widgets'])
})

test('desktop adds Remote once to default and customized sidebars on upgrade', async t => {
  const previous = ['bookmarks', 'quickConnect', 'terminalThemes', 'setting', 'settingSync', 'widgets']
  let saved = { leftSideBarIcons: previous }
  const load = Module._load
  t.mock.method(Module, '_load', function (name, ...args) {
    if (name === './db') return { dbAction: async () => ({ ...saved }) }
    if (name === './get-port') return async () => 5570
    return load.call(this, name, ...args)
  })
  const { getConfig, getDbConfig } = require('../../app/lib/get-config')
  const { default: defaults } = await import('../../client/common/default-setting.js')
  const { config } = await getConfig()
  assert.deepEqual(config.leftSideBarIcons, ['bookmarks', 'quickConnect', 'remoteHost', 'setting', 'settingSync', 'widgets'])
  assert.deepEqual(config.leftSideBarIcons, defaults.leftSideBarIcons)
  const snapshot = Object.freeze({ ...await getDbConfig(), salt: 'salt', hashedPassword: 'hash' })
  saved = {}
  const startup = await getConfig(false, snapshot)
  assert.deepEqual(startup.credentials, { salt: 'salt', hashedPassword: 'hash' })
  assert.equal('salt' in startup.config, false)
  assert.equal('hashedPassword' in startup.config, false)
  assert.equal(snapshot.hashedPassword, 'hash')
  saved = { ...config, leftSideBarIcons: previous }
  assert.deepEqual((await getConfig()).config.leftSideBarIcons, previous)

  const custom = ['terminalThemes', 'bookmarks']
  for (const version of [undefined, 2]) {
    saved = { leftSideBarIcons: custom, leftSideBarIconsVersion: version }
    const upgraded = (await getConfig()).config
    assert.deepEqual(upgraded.leftSideBarIcons, [...custom, 'remoteHost'])
    saved = { ...await getDbConfig(), leftSideBarIcons: custom }
    assert.deepEqual((await getConfig()).config.leftSideBarIcons, custom)
  }

  const reordered = ['widgets', 'remoteHost', 'quickConnect']
  saved = { leftSideBarIcons: reordered }
  assert.deepEqual((await getConfig()).config.leftSideBarIcons, reordered)
  saved = { leftSideBarIcons: [] }
  assert.deepEqual((await getConfig()).config.leftSideBarIcons, defaults.leftSideBarIcons)
})

test('a concurrent legacy settings save preserves the migrated AI profile selection', async t => {
  const legacy = { apiKeyAI: 'old-key', modelAI: 'old-model' }
  let stored = { ...legacy }
  const dependencies = {
    './db': {
      dbAction: async (name, op, query, doc) => { stored = { ...doc } }
    },
    './get-config': { getDbConfig: async () => ({ ...stored }) },
    '../common/log': {}
  }
  const load = Module._load
  const mock = t.mock.method(Module, '_load', function (name, ...args) {
    return dependencies[name] || load.call(this, name, ...args)
  })
  const { saveUserConfig } = require('../../app/lib/user-config-controller')
  mock.mock.restore()

  await Promise.all([
    saveUserConfig({ activeAIConfigId: 'profile', fontSize: 18 }),
    saveUserConfig({ ...legacy, scrollback: 500 })
  ])

  assert.deepEqual(stored, {
    _id: 'userConfig', activeAIConfigId: 'profile', fontSize: 18, scrollback: 500
  })
})
