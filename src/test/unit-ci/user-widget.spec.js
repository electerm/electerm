const { describe, it, before, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

// User widgets: a folder in DATA_PATH/widgets/<id>/ with a package.json.
// DATA_PATH is set before the modules load, so the widgets root lands in a temp
// dir instead of the developer's real app data.

let tmp
let widgetsRoot
let registry
let userWidget

function writeWidget (id, pkg, files = {}, root) {
  const dir = path.join(root || widgetsRoot, id)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg, null, 2))
  Object.entries(files).forEach(([name, content]) => {
    const file = path.join(dir, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content)
  })
  return dir
}

const simplePkg = (extra = {}) => ({
  name: 'hello-widget',
  version: '1.2.3',
  description: 'greets',
  main: 'main.js',
  ...extra
})

before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-widget-test-'))
  widgetsRoot = path.join(tmp, 'widgets')
  process.env.DATA_PATH = tmp
  registry = require('../../app/widgets/load-widget')
  userWidget = require('../../app/widgets/user-widget')
})

after(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
  delete process.env.DATA_PATH
})

describe('user widget registry', () => {
  it('serves only the declared client assets in manifest order', async () => {
    const id = 'asset-order'
    writeWidget(id, {
      name: id, electerm: { assets: { js: ['b.js', 'a.js'], css: ['theme.css'], images: ['images/icon.png'] } }
    }, {
      'a.js': '/* second script */',
      'b.js': '/* first script */',
      'theme.css': '.widget-theme { color: blue }',
      'images/icon.png': 'fixture image',
      'unused.js': '/* unlisted script */'
    })
    const app = require('express')()
    const { mountWidgetAssets } = require('../../app/widgets/client-assets')
    mountWidgetAssets(app, widgetsRoot, 'http://127.0.0.1')
    const server = await new Promise(resolve => {
      const server = app.listen(0, '127.0.0.1', () => resolve(server))
    })
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/api/widget-assets/${id}`)
      assert.equal(res.status, 200)
      assert.match(res.headers.get('content-security-policy'), /default-src 'none'/)
      const html = await res.text()
      assert.match(html, /first script.*second script/)
      const css = await fetch(res.url + '/files/theme.css')
      assert.match(await css.text(), /\.widget-theme/)
      const image = await fetch(res.url + '/files/images/icon.png')
      assert.equal(image.headers.get('content-type'), 'image/png')
      assert.equal(await image.text(), 'fixture image')
      assert.equal((await fetch(res.url + '/files/unused.js')).status, 404)
      assert.doesNotMatch(html, /unlisted script/)
    } finally {
      await new Promise(resolve => server.close(resolve))
    }
  })

  it('activates listed client assets until their instance stops', async () => {
    const id = 'tab-listener'
    const dir = writeWidget(id, {
      name: id,
      electerm: {
        assets: { js: ['js/main.js'], settings: ['compact', 'theme', 'size', 'accent', 'cursor'] },
        configs: [
          { name: 'compact', type: 'boolean' },
          { name: 'theme', type: 'select', default: 'dark', choices: ['dark', 'light'] },
          { name: 'accent', type: 'select', choices: ['#123456', '#abcdef'] },
          { name: 'cursor', type: 'color' },
          { name: 'size', type: 'number', default: 78 },
          { name: 'secret', type: 'password' }
        ]
      }
    }, { 'js/main.js': 'throw new Error("asset code must never run in Node")' })
    const changes = []
    const record = list => changes.push(list)
    registry.clientAssetEvents.on('change', record)
    try {
      const { instanceId } = await registry.runWidget(id, { compact: true, size: 40, accent: '#123456', secret: 'private' })
      const active = [{
        instanceId,
        widgetId: id,
        css: [],
        scripts: true,
        tokens: ['compact', 'theme-dark'],
        numbers: { size: 40 },
        settings: { compact: true, theme: 'dark', size: 40, accent: '#123456', cursor: '#000000' }
      }]
      assert.deepEqual(registry.widgetAssetInstances(), active)
      await registry.stopWidget(instanceId)
      assert.deepEqual(changes, [active, []])
      assert.deepEqual(registry.widgetAssetInstances(), [])
    } finally {
      registry.clientAssetEvents.off('change', record)
    }
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: id, electerm: { assets: { js: ['../outside.js'] } }
    }))
    assert.equal(userWidget.listUserWidgets().find(w => w.id === id).state, 'error')
  })

  it('falls back to the manifest color when auto-run supplies an obsolete choice', async () => {
    const id = 'color-upgrade'
    writeWidget(id, {
      name: id,
      electerm: {
        assets: { js: ['theme.js'], settings: ['background'] },
        configs: [{ name: 'background', type: 'color', default: '#123456' }]
      }
    }, { 'theme.js': '' })
    const { instanceId } = await registry.runWidget(id, { background: 'dark' })
    try {
      const instance = registry.widgetAssetInstances().find(i => i.instanceId === instanceId)
      assert.deepEqual(instance.settings, { background: '#123456' })
    } finally {
      await registry.stopWidget(instanceId)
    }
  })

  it('lists a widget from its package.json without running it', () => {
    writeWidget('hello-widget', {
      ...simplePkg(),
      electerm: {
        name: 'Hello Widget',
        type: 'once',
        configs: [{ name: 'text', type: 'string', default: 'hi' }]
      }
    }, {
      'main.js': 'throw new Error("listing must not execute widget code")\n'
    })

    const widget = registry.listWidgets().find(w => w.id === 'hello-widget')
    assert.ok(widget)
    assert.equal(widget.builtin, false)
    assert.equal(widget.state, 'ok')
    assert.equal(widget.info.name, 'Hello Widget')
    assert.equal(widget.info.version, '1.2.3')
    assert.equal(widget.info.type, 'once')
    assert.deepEqual(widget.info.configs.map(c => c.name), ['text'])
  })

  it('copies only display strings from a widget manifest i18n block', () => {
    writeWidget('i18n-widget', {
      ...simplePkg(),
      electerm: {
        type: 'once',
        name: 'I18n Widget',
        configs: [{ name: 'query', type: 'string' }],
        i18n: {
          zh_cn: {
            name: '多语言组件',
            type: 'instance',
            configs: { query: { label: '关键词', type: 'password' } }
          },
          nope: { name: 'bad locale' }
        }
      }
    }, { 'main.js': '' })

    const widget = registry.listWidgets().find(w => w.id === 'i18n-widget')
    assert.deepStrictEqual(widget.info.i18n, {
      zh_cn: { name: '多语言组件', configs: { query: { label: '关键词' } } }
    })
    assert.equal(widget.info.name, 'I18n Widget')
  })

  it('ignores a folder that has no package.json', () => {
    fs.mkdirSync(path.join(tmp, 'widgets', 'notes'), { recursive: true })
    const ids = registry.listWidgets().map(w => w.id)
    assert.equal(ids.includes('notes'), false)
  })

  it('keeps a broken widget visible as an error entry', () => {
    writeWidget('broken-widget', {
      name: 'other-name',
      electerm: { id: 'not-the-folder-name' }
    }, { 'index.js': '' })

    const widget = registry.listWidgets().find(w => w.id === 'broken-widget')
    assert.ok(widget)
    assert.equal(widget.state, 'error')
    assert.match(widget.error, /does not match its folder name/)
    // the form still gets a usable shape, so the panel can render the error
    assert.deepEqual(widget.info.configs, [])
  })

  it('refuses to shadow a built-in id', () => {
    writeWidget('mcp-server', { name: 'mcp-server' }, { 'index.js': '' })

    const list = registry.listWidgets()
    const builtin = list.find(w => w.id === 'mcp-server')
    assert.equal(builtin.builtin, true)
    assert.match(builtin.warning, /belongs to a built-in widget/)
    assert.equal(list.filter(w => w.id === 'mcp-server').length, 1)
  })

  it('reads the ui entry and defaults a ui widget to frontend', () => {
    writeWidget('ui-widget', { ...simplePkg({ name: 'ui-widget' }), electerm: { ui: 'ui/index.html' } }, {
      'main.js': '',
      'ui/index.html': '<html><body>hi</body></html>'
    })
    const widget = registry.listWidgets().find(w => w.id === 'ui-widget')
    assert.equal(widget.state, 'ok')
    assert.equal(widget.info.type, 'frontend')
    assert.equal(widget.info.ui, 'ui/index.html')
  })

  it('rejects a main entry outside the widget folder', () => {
    writeWidget('escaping-widget', { ...simplePkg(), main: '../main.js' }, {})
    const widget = registry.listWidgets().find(w => w.id === 'escaping-widget')
    assert.equal(widget.state, 'error')
    assert.match(widget.error, /must stay inside the widget folder/)
  })
})

describe('callWidgetFunc', () => {
  it('calls an exported function and passes arguments through', async () => {
    writeWidget('call-widget', simplePkg(), {
      'main.js': 'module.exports = { add: (a, b) => a + b, widgetInfo: {} }\n'
    })
    assert.equal(await registry.callWidgetFunc('call-widget', 'add', 2, 3), 5)
  })

  it('refuses anything that is not an own function', async () => {
    writeWidget('call-widget', simplePkg(), {
      'main.js': 'module.exports = { add: (a, b) => a + b, widgetInfo: {} }\n'
    })
    await assert.rejects(
      () => registry.callWidgetFunc('call-widget', 'constructor'),
      /does not export the function/
    )
    await assert.rejects(
      () => registry.callWidgetFunc('call-widget', 'widgetInfo'),
      /does not export the function/
    )
  })
})

describe('runWidget', () => {
  it('runs a user frontend widget without a widgetRun', async () => {
    writeWidget('ui-widget', { ...simplePkg({ name: 'ui-widget' }), electerm: { ui: 'ui/index.html' } }, {
      'main.js': 'module.exports = {}\n',
      'ui/index.html': '<html></html>'
    })
    const result = await registry.runWidget('ui-widget', {})
    assert.deepEqual(result, { success: true })
  })

  it('rejects a traversed widget id', async () => {
    await assert.rejects(
      () => registry.runWidget('../../../../tmp/evil', {}),
      /Invalid widget ID/
    )
  })
})

describe('config mode metadata', () => {
  it('remembers form values unless the manifest opts out', () => {
    writeWidget('default-persist-widget', {
      name: 'default-persist-widget',
      main: 'main.js',
      electerm: { id: 'default-persist-widget', type: 'frontend', configs: [] }
    }, { 'main.js': 'module.exports = {}\n' })
    writeWidget('no-persist-widget', {
      name: 'no-persist-widget',
      main: 'main.js',
      electerm: { id: 'no-persist-widget', type: 'frontend', persist: false, configs: [] }
    }, { 'main.js': 'module.exports = {}\n' })

    const widgets = registry.listWidgets()
    // a config-mode widget has no reason to be re-typed on every visit, so
    // remembering is the default and `persist: false` is the opt-out
    assert.equal(widgets.find(w => w.id === 'default-persist-widget').info.persist, true)
    assert.equal(widgets.find(w => w.id === 'no-persist-widget').info.persist, false)
  })

  it('sanitizes config entries and defaults the action to run', () => {
    writeWidget('form-widget', {
      name: 'form-widget',
      main: 'main.js',
      electerm: {
        id: 'form-widget',
        type: 'frontend',
        submitLabel: 'Search',
        persist: true,
        configs: [
          { name: 'serverUrl', label: 'Server URL', type: 'string', required: true },
          { name: 'passphrase', type: 'password' },
          {
            name: 'keyPath',
            type: 'file',
            filters: [{ name: 'GPG keys', extensions: ['asc', 'gpg'] }]
          },
          { name: 'mode', type: 'select', choices: ['a', { label: 'B', value: 'b' }] },
          { name: 'weird', type: 'not-a-type', onClick: 'alert(1)' }
        ]
      }
    }, { 'main.js': 'module.exports = {}\n' })

    const widget = registry.listWidgets().find(w => w.id === 'form-widget')
    assert.equal(widget.state, 'ok')
    assert.equal(widget.info.type, 'frontend')
    assert.equal(widget.info.ui, '')
    assert.equal(widget.info.action, 'run')
    assert.equal(widget.info.submitLabel, 'Search')
    assert.equal(widget.info.persist, true)

    const [url, pass, key, mode, weird] = widget.info.configs
    assert.equal(url.label, 'Server URL')
    assert.equal(url.required, true)
    assert.equal(pass.type, 'password')
    assert.deepEqual(key.filters, [{ name: 'GPG keys', extensions: ['asc', 'gpg'] }])
    assert.deepEqual(mode.choices, [
      { label: 'a', value: 'a' },
      { label: 'B', value: 'b' }
    ])
    // unknown field type falls back, and unknown props are not copied
    assert.equal(weird.type, 'string')
    assert.equal(weird.onClick, undefined)
    // label defaults to the storage key when the manifest omits one
    assert.equal(pass.label, 'passphrase')
  })

  it('falls back to run for an unsafe action name', () => {
    writeWidget('bad-action', {
      name: 'bad-action',
      main: 'main.js',
      electerm: { id: 'bad-action', type: 'frontend', action: 'run(); whatever' }
    }, { 'main.js': 'module.exports = {}\n' })
    const widget = registry.listWidgets().find(w => w.id === 'bad-action')
    assert.equal(widget.info.action, 'run')
  })
})

describe('import and delete', () => {
  const sourcePkg = {
    name: 'Imported Widget',
    version: '0.1.0',
    description: 'copied whole',
    main: 'main.js',
    electerm: { id: 'imported-widget', type: 'frontend', ui: 'ui/index.html' }
  }

  function makeSource () {
    const dir = path.join(tmp, 'incoming')
    fs.rmSync(dir, { recursive: true, force: true })
    writeWidget('incoming', sourcePkg, {
      'main.js': 'module.exports = {}\n',
      'ui/index.html': '<html><body>imported</body></html>',
      'ui/app.js': 'console.log(1)\n'
    }, tmp)
    return dir
  }

  it('installs generated HTML as a distinct frontend widget without a Node entry', () => {
    const html = '<html><body>Clock</body></html>'
    const name = ' 时钟 / Clock '
    const { id } = registry.installGeneratedWidget(name, html)
    const other = registry.installGeneratedWidget(name, '<html>Another clock</html>')
    assert.notEqual(id, other.id)
    const dir = path.join(widgetsRoot, id)
    assert.deepEqual(fs.readdirSync(dir).sort(), ['index.html', 'package.json'])
    assert.equal(fs.readFileSync(path.join(dir, 'index.html'), 'utf8'), html)
    const { info } = registry.listWidgets().find(w => w.id === id)
    assert.equal(info.name, name.trim())
    assert.equal(info.type, 'frontend')
    assert.equal(info.ui, 'index.html')
    assert.equal(info.autoRun, false)
    assert.equal(userWidget.resolveUserWidgetEntry(id), '')
  })

  it('rejects missing widget names and incomplete generated pages before install', () => {
    const before = fs.readdirSync(widgetsRoot)
    assert.throws(() => registry.installGeneratedWidget(' ', '<html></html>'), /name/)
    assert.throws(() => registry.installGeneratedWidget('Clock', '<html>'), /HTML/)
    assert.deepEqual(fs.readdirSync(widgetsRoot), before)
  })

  it('copies the whole folder, nested files included', async () => {
    const from = makeSource()
    const result = await registry.importWidget(from)
    assert.equal(result.id, 'imported-widget')

    const target = path.join(tmp, 'widgets', 'imported-widget')
    assert.ok(fs.existsSync(path.join(target, 'package.json')))
    assert.ok(fs.existsSync(path.join(target, 'ui', 'index.html')))
    assert.ok(fs.existsSync(path.join(target, 'ui', 'app.js')))

    const widget = registry.listWidgets().find(w => w.id === 'imported-widget')
    assert.equal(widget.state, 'ok')
    assert.equal(widget.info.ui, 'ui/index.html')
  })

  it('asks before replacing an installed widget', async () => {
    makeSource()
    const again = await registry.importWidget(path.join(tmp, 'incoming'))
    assert.deepEqual(again, { id: 'imported-widget', needOverwrite: true })

    const forced = await registry.importWidget(path.join(tmp, 'incoming'), true)
    assert.equal(forced.success, true)
  })

  it('refuses a folder without package.json', async () => {
    const dir = path.join(tmp, 'not-a-widget')
    fs.mkdirSync(dir, { recursive: true })
    assert.throws(
      () => registry.importWidget(dir),
      /package.json/
    )
  })

  it('does not import a folder that would not load', async () => {
    const dir = path.join(tmp, 'incoming-broken')
    writeWidget('incoming-broken', {
      name: 'incoming-broken',
      main: 'missing.js',
      electerm: { id: 'incoming-broken' }
    }, {}, tmp)
    assert.throws(
      () => registry.importWidget(dir),
      /widget entry not found/
    )
    assert.equal(fs.existsSync(path.join(tmp, 'widgets', 'incoming-broken')), false)
  })

  it('deletes an installed widget folder', async () => {
    await registry.deleteWidget('imported-widget')
    assert.equal(fs.existsSync(path.join(tmp, 'widgets', 'imported-widget')), false)
    assert.equal(registry.listWidgets().some(w => w.id === 'imported-widget'), false)
  })

  it('never resolves a path outside the widgets root', () => {
    assert.throws(
      () => userWidget.resolveUserWidgetEntry('../escape'),
      /Invalid widget ID/
    )
  })
})

describe('widget UI calls', () => {
  it('talks to the running module after the require cache is cleared', async () => {
    writeWidget('state-widget', {
      name: 'state-widget',
      main: 'main.js',
      electerm: { id: 'state-widget', name: 'State', type: 'instance' }
    }, {
      'main.js': `
        let starts = 0
        exports.widgetRun = () => ({
          instanceId: 'state-1',
          start: async () => { starts += 1; return { success: true } },
          stop: async () => {}
        })
        exports.count = () => starts
      `
    })
    const result = await registry.runWidget('state-widget', {})
    assert.equal(await registry.callWidgetFunc('state-widget', 'count'), 1)

    // Re-importing a widget purges its require cache. Without binding to the
    // running instance's module, the panel would call a fresh module whose
    // state (and proxy listener) is empty, e.g. "not running yet".
    const { entry } = registry.resolveWidgetModule('state-widget')
    delete require.cache[require.resolve(entry)]
    assert.equal(await registry.callWidgetFunc('state-widget', 'count'), 1)

    await registry.stopWidget(result.instanceId)
  })
})
