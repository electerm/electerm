const { test, expect, _electron: electron } = require('@playwright/test')
const fs = require('node:fs')
const path = require('node:path')
const { currentTestOptions } = require('./common/launch-options')

// CI uses a minimal fixture. A local run can exercise the standalone widget
// through the same folder import and color picker.
function backgroundWidget (options) {
  if (process.env.E2E_THEME_WIDGET_DIR) return path.resolve(process.env.E2E_THEME_WIDGET_DIR)
  const dir = path.join(options.env.TMP, 'terminal-background')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name: 'terminal-background',
    electerm: {
      configs: [{ name: 'background', type: 'color', default: '#000000' }],
      assets: { js: ['probe.js'], settings: ['background'] }
    }
  }))
  fs.writeFileSync(path.join(dir, 'probe.js'), `
    electerm.onThemeApply(({ settings }) => ({ themeConfig: { background: settings.background } }))
  `)
  return dir
}

test('terminal background widget follows theme changes and restores the current theme on stop', async () => {
  const gpu = process.env.LOCAL_WEBGL_TEST === '1'
  const options = currentTestOptions({ gpu })
  const folder = backgroundWidget(options)
  const app = await electron.launch(options)
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded)
    const installed = await page.evaluate(dir => window.pre.runGlobalAsync('importWidget', dir, false), folder)
    expect(installed.success).toBe(true)
    await page.evaluate(async () => {
      const { store } = window
      if (!store.tabs.length) store.addTab()
      store.setTheme('default')
      const widget = (await store.listWidgets()).find(w => w.id === 'terminal-background')
      store.storeAssign({ settingTab: 'widgets' })
      store.setSettingItem(widget)
      store.openSettingModal()
    })
    const picker = page.locator('.widget-form input[type=color]')
    await expect(picker).toHaveValue('#000000')
    await picker.fill('#123456')
    await page.locator('.widget-form button[type=submit]').click()
    await expect.poll(() => page.evaluate(() => window.store.getThemeConfig().background)).toBe('#123456')
    await page.evaluate(() => window.store.hideSettingModal())

    const read = () => page.evaluate(() => {
      const ref = [...window.refs.values()].find(r => r.term && r.domRef?.current)
      if (!ref) return null
      return {
        css: window.getComputedStyle(ref.domRef.current.closest('.term-wrap')).backgroundColor,
        main: window.getComputedStyle(document.documentElement).getPropertyValue('--main').trim(),
        visible: ref.props.themeConfig.background,
        renderer: ref.term.options.theme.background,
        webgl: ref.getRendererThemeConfig('webGL').background
      }
    })
    const expected = {
      css: 'rgb(18, 52, 86)',
      main: '#121214',
      visible: '#123456',
      renderer: 'rgba(0,0,0,0)',
      webgl: '#123456'
    }
    await expect.poll(read).toEqual(expected)
    // The plain-text overlay uses the UI text color. Keep its matching
    // background even when the terminal has an independent color.
    await page.evaluate(() => {
      const ref = [...window.refs.values()].find(r => r.term && r.domRef?.current)
      ref.openNormalBuffer()
    })
    const overlay = page.locator('.terminal-normal-buffer')
    await expect(overlay).toHaveCSS('background-color', 'rgb(18, 18, 20)')
    await expect(overlay).toHaveCSS('color', 'rgb(221, 221, 221)')
    await overlay.locator('.terminal-normal-buffer-close').click()
    // Existing CSS widgets can customize --main locally on a terminal.
    // An explicit terminal color takes precedence until the widget stops.
    const custom = await page.addStyleTag({ content: '.term-wrap { --main: #203040 }' })
    expect((await read()).css).toBe('rgb(18, 52, 86)')
    // The active theme uses a translucent selection. The xterm selection
    // should be composited over #123456, even on the transparent DOM renderer.
    await expect.poll(() => page.evaluate(() => {
      const ref = [...window.refs.values()].find(r => r.term && r.domRef?.current)
      return ref.term._core._themeService.colors.selectionBackgroundOpaque.css
    })).toBe('#7f8d9a99')
    if (gpu) {
      await page.evaluate(() => window.store.updateConfig({ rendererType: 'webGL' }))
      expected.renderer = '#123456'
      await expect.poll(read, { timeout: 15000 }).toEqual(expected)
    }
    await page.evaluate(() => window.store.setTheme('defaultLight'))
    await expect.poll(read).toEqual({ ...expected, main: '#ededed' })
    await page.evaluate(() => {
      const { store } = window
      return store.stopWidget(store.widgetInstances.find(w => w.widgetId === 'terminal-background').id)
    })
    await expect.poll(async () => (await read())?.css).toBe('rgb(32, 48, 64)')
    await custom.evaluate(el => el.remove())
    await expect.poll(read).toEqual({
      css: 'rgb(237, 237, 237)',
      main: '#ededed',
      visible: '#ededed',
      renderer: gpu ? '#ededed' : 'rgba(0,0,0,0)',
      webgl: '#ededed'
    })
    await page.evaluate(() => window.store.setTheme('default'))
    await expect.poll(read).toEqual({
      css: 'rgb(18, 18, 20)',
      main: '#121214',
      visible: '#121214',
      renderer: gpu ? '#121214' : 'rgba(0,0,0,0)',
      webgl: '#121214'
    })
  } finally {
    await app.close()
  }
})

test('async hooks see edits, ignore failed handlers and leave saved colors intact', async () => {
  const options = currentTestOptions()
  const dir = path.join(options.env.DATA_PATH, 'widgets', 'theme-probe')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name: 'theme-probe',
    electerm: {
      configs: [{ name: 'cursor', type: 'color', required: true }],
      assets: { js: ['probe.js'], settings: ['cursor'] }
    }
  }))
  fs.writeFileSync(path.join(dir, 'probe.js'), `
    const unsubscribe = electerm.onThemeApply(() => ({ uiThemeConfig: { main: '#bad' } }))
    unsubscribe()
    electerm.onThemeApply(async () => { throw new Error('expected test rejection') })
    electerm.onThemeApply(async ({ id, uiThemeConfig, settings }) => {
      if (id === 'custom') return {
        uiThemeConfig: { main: uiThemeConfig.primary },
        themeConfig: { foreground: uiThemeConfig.main, cursor: settings.cursor }
      }
    })
  `)
  const app = await electron.launch(options)
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded)
    await page.evaluate(async () => {
      const { store } = window
      const theme = store.getBaseTheme()
      theme.id = 'custom'
      theme.uiThemeConfig.main = '#112233'
      theme.uiThemeConfig.primary = '#445566'
      store.addTheme(theme)
      store.setTheme(theme.id)
      const widget = (await store.listWidgets()).find(w => w.id === 'theme-probe')
      store.storeAssign({ settingTab: 'widgets' })
      store.setSettingItem(widget)
      store.openSettingModal()
    })
    // Submit the displayed swatch without picking another color first.
    await expect(page.locator('.widget-form input[type=color]')).toHaveValue('#000000')
    await page.locator('.widget-form button[type=submit]').click()
    await expect.poll(() => page.evaluate(() => window.store.getThemeConfig().cursor)).toBe('#000000')
    await page.evaluate(() => window.store.hideSettingModal())
    const read = () => page.evaluate(() => [
      window.getComputedStyle(document.documentElement).getPropertyValue('--main').trim(),
      window.store.getThemeConfig().foreground,
      window.store.getBaseTheme().uiThemeConfig.main
    ])
    await expect.poll(read).toEqual(['#445566', '#112233', '#112233'])
    await page.evaluate(() => {
      const { store } = window
      const { uiThemeConfig } = store.getBaseTheme()
      store.editTheme('custom', { uiThemeConfig: { ...uiThemeConfig, main: '#abcdef' } })
    })
    await expect.poll(read).toEqual(['#445566', '#abcdef', '#abcdef'])
  } finally {
    await app.close()
  }
})
