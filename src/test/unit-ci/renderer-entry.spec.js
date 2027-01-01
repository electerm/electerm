const { test } = require('node:test')
const assert = require('node:assert/strict')
const { loadStoreModule } = require('../common/load-store-actions')

async function start ({ isDev = false, control = false, sessions = false } = {}) {
  const events = []
  const locales = []
  const win = {
    et: { isDev },
    pre: {
      packInfo: { version: '1.2.3' },
      runSync (method, language = 'en') {
        assert.equal(method, 'getLocale')
        locales.push(language)
        return { language, lang: { greeting: language === 'en' ? 'hello' : 'bonjour' } }
      }
    },
    Worker: class {
      constructor (url) { events.push(url) }

      addEventListener (name, fn) {
        assert.equal(name, 'message')
        this.listener = fn
      }

      removeEventListener (name, fn) {
        assert.equal(name, 'message')
        assert.equal(this.listener, fn)
        this.listener = null
      }
    }
  }
  await loadStoreModule('../entry/basic', win, {
    './session-port.ts': {
      installSessionPort ({ et }) {
        if (sessions) et.openSessionSocket = () => {}
      }
    },
    './desktop-common.ts': {
      installDesktopCommon ({ et }) {
        if (control) et.openCommonChannel = () => {}
      }
    },
    './desktop-startup.ts': {
      preloadDesktopProfile () { events.push('profile') }
    }
  }, {
    document: {
      createElement: tag => ({ tag }),
      body: { appendChild: script => events.push(script) }
    }
  })
  return { win, events, locales }
}

test('desktop starts without a worker and reads the locale once per language change', async () => {
  const { win, events, locales } = await start({ control: true, sessions: true })
  assert.deepEqual(events, ['profile', { tag: 'script', src: 'js/electerm-1.2.3.js', type: 'module' }])
  assert.equal(win.translate('greeting'), 'Hello')
  assert.equal(win.translate('missing'), 'Missing')
  win.store = { _config: { language: 'fr' } }
  assert.equal(win.translate('greeting'), 'Bonjour')
  assert.equal(win.translate('greeting'), 'Bonjour')
  assert.deepEqual(locales, ['en', 'fr'])
})

test('network hosts install a worker before the app and release its own startup listener', async () => {
  for (const options of [{}, { isDev: true, sessions: true }, { control: true }]) {
    const { win, events } = await start(options)
    const suffix = options.isDev ? '.js' : '-1.2.3.js'
    assert.deepEqual(events, [
      'js/worker' + suffix,
      'profile',
      { tag: 'script', src: 'js/electerm' + suffix, type: 'module' }
    ])
    const { worker } = win
    worker.listener({ data: { action: 'message' } })
    win.worker = undefined
    worker.listener({ data: { action: 'worker-init' } })
    assert.equal(worker.listener, null)
  }
})
