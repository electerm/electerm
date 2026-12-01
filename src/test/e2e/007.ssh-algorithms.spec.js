const { _electron: electron, expect, test } = require('@playwright/test')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const appOptions = require('./common/app-options')

test('reset, reorder and manually edit SSH algorithms on a bookmark', async () => {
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
        kex: [{ name: 'curve25519-sha256' }],
        cipher: ['retired-cipher', 'aes256-ctr']
      }
      window.store.addItem(bookmark, 'bookmarks')
      window.store.openBookmarkEdit(bookmark)
    })
    await page.locator('#ssh-form').getByRole('tab', { name: 'Advanced', exact: true }).click()

    const kex = page.locator('#ssh-form_kex')
    await expect(kex.locator('summary')).toHaveText('Invalid algorithm list')
    await kex.locator('summary').click()
    await kex.getByRole('button', { name: 'Reset' }).click()
    await expect(kex.locator('summary')).toHaveText('Default')
    await kex.getByRole('button', { name: 'Text editor' }).click()
    const kexDialog = page.getByRole('dialog', { name: 'Key exchange (KEX)', exact: true })
    await kexDialog.getByRole('button', { name: 'Apply' }).click()
    await expect(kex.locator('summary')).not.toHaveText('Default')
    await kex.getByRole('button', { name: 'Reset' }).click()
    await kex.locator('summary').click()

    const cipher = page.locator('#ssh-form_cipher')
    await cipher.locator('summary').click()
    const edit = cipher.getByRole('button', { name: 'Text editor' })
    const dialog = page.getByRole('dialog', { name: 'Cipher', exact: true })
    const textarea = dialog.getByRole('textbox')
    const apply = dialog.getByRole('button', { name: 'Apply' })
    await edit.click()
    await expect(textarea).toBeFocused()
    await expect(textarea).toHaveValue('retired-cipher\naes256-ctr')
    await expect(apply).toBeEnabled()
    await expect(dialog.getByRole('alert')).toHaveCount(0)
    await dialog.getByText('Supported algorithms', { exact: false }).click()
    await expect(dialog.getByText('aes128-ctr', { exact: true })).toBeVisible()
    await textarea.fill('aes256-ctr,unknown-cipher')
    await expect(dialog.getByRole('alert')).toContainText('unknown-cipher')
    await expect(apply).toBeDisabled()
    await textarea.fill(' ,\n ')
    await expect(apply).toBeDisabled()
    await textarea.fill('aes256-ctr, aes128-ctr\naes256-ctr\nretired-cipher')
    await apply.click()
    await expect(cipher.locator('summary')).toHaveText('aes256-ctr (3)')
    await cipher.getByRole('button', { name: 'Move aes128-ctr up' }).click()
    await edit.click()
    await expect(textarea).toHaveValue('aes128-ctr\naes256-ctr\nretired-cipher')
    await textarea.fill('aes192-ctr')
    await textarea.press('Escape')
    await expect(edit).toBeFocused()
    await cipher.locator('summary').click()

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
      return bookmark?.hmac && [bookmark.kex, bookmark.cipher, bookmark.hmac[0], bookmark.hmac.includes('hmac-sha2-512')]
    })).toEqual([[], ['aes128-ctr', 'aes256-ctr', 'retired-cipher'], preferred, false])
  } finally {
    await app.close()
    fs.rmSync(data, { recursive: true, force: true })
  }
})
