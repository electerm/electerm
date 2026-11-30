const { _electron: electron, expect, test } = require('@playwright/test')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const appOptions = require('./common/app-options')

test('reset malformed KEX entries and save an ordered MAC list on an SSH bookmark', async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-algorithms-'))
  const app = await electron.launch({
    ...appOptions,
    env: { ...appOptions.env, DATA_PATH: data }
  })
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded)
    await page.evaluate(() => {
      const bookmark = {
        id: 'imported-router',
        type: 'ssh',
        host: 'router.example',
        username: 'tester',
        kex: [{ name: 'curve25519-sha256' }]
      }
      window.store.addItem(bookmark, 'bookmarks')
      window.store.openBookmarkEdit(bookmark)
    })
    await page.locator('#ssh-form').getByRole('tab', { name: 'Settings', exact: true }).click()

    const kex = page.locator('#ssh-form_kex')
    await expect(kex.locator('summary')).toHaveText('Invalid algorithm list')
    await kex.locator('summary').click()
    await kex.getByRole('button', { name: 'Reset' }).click()
    await expect(kex.locator('summary')).toHaveText('Default')
    await kex.locator('summary').click()

    const list = page.locator('#ssh-form_hmac')
    await list.locator('summary').click()
    const rows = list.locator('.ssh-algorithm-row')
    const preferred = 'hmac-sha1'
    const preferredRow = rows.filter({ has: page.getByRole('checkbox', { name: preferred, exact: true }) })
    await preferredRow.locator('[draggable]').dragTo(rows.first())
    await expect(rows.first().getByRole('checkbox')).toHaveAccessibleName(preferred)
    const disabled = 'hmac-sha2-512'
    await list.getByRole('checkbox', { name: disabled, exact: true }).uncheck()
    await list.getByRole('button', { name: 'Reset' }).click()
    await expect(list.getByRole('checkbox', { name: disabled, exact: true })).toBeChecked()
    await expect(rows.first().getByRole('checkbox')).toHaveAccessibleName('hmac-sha2-256')
    await preferredRow.locator('[draggable]').dragTo(rows.first())
    await list.getByRole('checkbox', { name: disabled, exact: true }).uncheck()
    await page.locator('#ssh-form').getByRole('button', { name: 'Save', exact: true }).click()
    await expect.poll(() => page.evaluate(() => {
      const bookmark = window.store.bookmarks.find(b => b.host === 'router.example')
      return bookmark?.hmac && [bookmark.kex, bookmark.hmac[0], bookmark.hmac.includes('hmac-sha2-512')]
    })).toEqual([[], preferred, false])
  } finally {
    await app.close()
    fs.rmSync(data, { recursive: true, force: true })
  }
})
