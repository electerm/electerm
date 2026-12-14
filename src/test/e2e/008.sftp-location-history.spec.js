const { test, expect, _electron: electron } = require('@playwright/test')
const { mkdirSync, mkdtempSync, writeFileSync } = require('node:fs')
const { rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { isolatedAppOptions } = require('./common/isolated-app-options')
const { seedIsolatedData } = require('./common/isolated-data')

test('local history restores a virtualized selection across visits and app launches', async () => {
  test.setTimeout(90000)
  const root = mkdtempSync(join(tmpdir(), 'electerm-location-'))
  const options = isolatedAppOptions(root)
  const folder = join(root, 'many files')
  mkdirSync(folder)
  for (let i = 0; i < 150; i++) writeFileSync(join(folder, String(i).padStart(3, '0')), '')
  let app
  async function openPane () {
    app = await electron.launch(options)
    const page = await app.firstWindow()
    const toggle = page.locator('.session-current .split-view-toggle')
    const pane = page.locator('.session-current .sftp-local-section')
    await toggle.waitFor()
    if (!await pane.isVisible()) await toggle.click()
    await expect(pane.locator('.sftp-title input')).not.toHaveValue('')
    return pane
  }
  try {
    let pane = await openPane()
    const input = pane.locator('.sftp-title input')
    await input.fill(folder)
    await input.press('Enter')
    const content = pane.locator('.sftp-table-content')
    await expect(pane.locator('.real-file-item').first()).toHaveAttribute('title', /^\d{3}$/)
    const firstRow = pane.locator('.real-file-item').first()
    const initial = await firstRow.getAttribute('title')
    await content.evaluate(el => { el.scrollTop = el.scrollHeight / 2 })
    await expect(firstRow).not.toHaveAttribute('title', initial)
    await pane.locator('.real-file-item').nth(8).click()
    const selected = pane.locator('.real-file-item.selected')
    await expect(selected).toBeInViewport()
    const name = await selected.getAttribute('title')
    await pane.locator('.anticon-arrow-up').click()
    await expect(input).toHaveValue(root)
    async function revisit () {
      await pane.getByRole('button', { name: 'History', exact: true }).click()
      await pane.getByRole('button', { name: folder + ' ' + name, exact: true }).click()
      await expect(pane.locator('.sftp-title input')).toHaveValue(folder)
      await expect(pane.locator('.real-file-item.selected')).toHaveAttribute('title', name)
      await expect(pane.locator('.real-file-item.selected')).toBeInViewport()
    }
    await revisit()
    await app.close()
    app = null
    seedIsolatedData(options.env.DATA_PATH)
    pane = await openPane()
    await revisit()
  } finally {
    await app?.close()
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('late listings, background reads and failed navigation preserve the visible folder', async () => {
  const root = mkdtempSync(join(tmpdir(), 'electerm-listing-'))
  const options = isolatedAppOptions(root)
  const child = join(root, 'child')
  mkdirSync(child)
  writeFileSync(join(child, 'marker'), '')
  let app
  try {
    app = await electron.launch(options)
    const page = await app.firstWindow()
    await page.locator('.session-current .split-view-toggle').click()
    const input = page.locator('.session-current .sftp-local-section .sftp-title input')
    await expect(input).not.toHaveValue('')
    await page.evaluate(async ({ root, child }) => {
      const pane = window.refs.get('sftp-' + window.store.activeTabId)
      const read = pane.getLocalList
      let release
      pane.getLocalList = path => path === root
        ? new Promise(resolve => { release = () => resolve([]) })
        : read(path)
      try {
        const earlier = pane.navigate('local', root)
        await pane.navigate('local', child)
        release()
        await earlier
      } finally {
        pane.getLocalList = read
      }
      await pane.localList(true, root)
      await pane.navigate('local', child + '/missing')
    }, { root, child })
    await expect(input).toHaveValue(child)
    await expect(page.locator('.session-current .file-list.local .real-file-item')).toHaveAttribute('title', 'marker')
    await expect(page.locator('.session-current .sftp-local-section .ant-spin-spinning')).toHaveCount(0)
  } finally {
    await app?.close()
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})
