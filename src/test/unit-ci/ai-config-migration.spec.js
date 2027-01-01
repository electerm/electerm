const { test } = require('node:test')
const assert = require('node:assert/strict')

test('two startup snapshots migrate the same AI accounts and chat history only once', async t => {
  const { default: aiConfigs } = await import('../../client/store/ai-configs.ts')
  const legacy = { baseURLAI: 'https://work.example', modelAI: 'work', apiKeyAI: 'key', proxyAI: 'http://proxy', apiPathAI: '/chat/completions' }
  let settings = { ...legacy, fontSize: 18 }
  let history = JSON.stringify([{ baseURLAI: 'https://home.example' }, legacy])
  const tables = { aiConfigs: { rows: [] }, aiChatHistory: { rows: [{ _id: 'chat', ...legacy }] } }
  const ipc = t.mock.fn(async (name, table, op, value, update) => {
    if (name === 'readProfile' && table === 'config') return { ...settings }
    if (name === 'loadInitData') return structuredClone({ tables })
    if (name === 'saveUserConfig') settings = { fontSize: settings.fontSize, ...table }
    else if (name === 'dbAction' && op === 'insert') tables[table].rows.push(...value)
    else if (name === 'dbAction' && op === 'update') tables[table].rows = [{ ...value, ...update }]
    else assert.equal(op, 'compactDatafile')
    return true
  })
  let pending = Promise.resolve()
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request (name, task) {
        pending = pending.then(task)
        return pending
      }
    }
  })
  global.window = {
    et: {},
    pre: { runGlobalAsync: ipc },
    localStorage: { getItem: () => history, removeItem: () => { history = null } }
  }
  t.after(() => {
    delete navigator.locks
    delete global.window
  })
  class Store {
    get config () { return { ...this._config } }
    getLangName () { return 'English' }
  }
  const launch = async tokenElecterm => {
    const store = window.store = Object.assign(new Store(), aiConfigs)
    store._config = { ...legacy, fontSize: 12, tokenElecterm }
    const ext = { aiConfigs: [], aiChatHistory: [{ id: 'chat', ...legacy }] }
    await store.migrateAIConfigs(ext)
    return { config: store.config, ...ext }
  }
  const [first, second] = await Promise.all([launch('first'), launch('second')])
  assert.equal(tables.aiConfigs.rows.length, 2)
  assert.equal(ipc.mock.calls.filter(c => c.arguments[0] === 'saveUserConfig').length, 1)
  assert.equal(ipc.mock.calls.filter(c => c.arguments[2] === 'update').length, 1)
  assert.equal(history, null)
  for (const [tokenElecterm, app] of [['first', first], ['second', second]]) {
    assert.deepEqual(app.config, { tokenElecterm, fontSize: 18, activeAIConfigId: settings.activeAIConfigId })
    const work = app.aiConfigs.find(c => c.modelAI === legacy.modelAI)
    assert.equal(work.id, settings.activeAIConfigId)
    assert.equal(work.apiKeyAI, legacy.apiKeyAI)
    assert.equal(work.proxyAI, legacy.proxyAI)
    assert.equal(work.nameAI, '')
    assert.equal(work.languageAI, 'English')
    assert.equal('fontSize' in work, false)
    assert.equal(app.aiChatHistory[0].aiConfigId, settings.activeAIConfigId)
    assert.equal('apiKeyAI' in app.aiChatHistory[0], false)
    assert.equal('proxyAI' in app.aiChatHistory[0], false)
  }
  const calls = ipc.mock.callCount()
  await window.store.migrateAIConfigs(second)
  assert.equal(ipc.mock.callCount(), calls)
})

test('an unnamed imported AI configuration keeps its numeric id and has a searchable label', async () => {
  const { normalizeImportIds } = await import('../../client/common/validate-import-ids.ts')
  const { getAIConfigName } = await import('../../client/common/ai-feature.ts')
  const [config] = normalizeImportIds([{ id: 9 }], 'aiConfigs')
  assert.equal(getAIConfigName(config).toLowerCase(), '9')
  assert.equal(config.id, 9)
  assert.equal(getAIConfigName({ ...config, modelAI: 'Model' }), 'Model')
})
