const { test, expect, _electron: electron } = require('@playwright/test')
const appOptions = require('./common/app-options')

async function expectMobileSheet (page) {
  const sheet = page.locator('.transfer-list-card:visible .ant-popover-container')
  await expect.poll(async () => {
    const box = await sheet.boundingBox()
    const footer = await page.locator('.main-footer').boundingBox()
    return box && footer && box.x === 0 && box.width === page.viewportSize().width &&
      Math.abs(box.y + box.height - footer.y) < 1
  }).toBe(true)
  // Only the file list should scroll, keeping the tabs and pagination in view.
  await expect.poll(() => sheet.locator('.transfer-panel').evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1)
}

test('file manager footer follows focus and opens transfers and history', async () => {
  const app = await electron.launch(appOptions)
  try {
    const page = await app.firstWindow()
    const session = page.locator('.session-current')
    const footer = page.locator('.transfer-footer')
    const queue = footer.getByRole('button', { name: /File transfers/i })
    const history = footer.getByRole('button', { name: /Transfer history/i })
    const panel = page.locator('.transfer-list-card:visible')
    await session.locator('.fileManager.type-tab').click()
    await expect(session.locator('.sftp-section')).toBeVisible()
    await expect(footer).toHaveCount(0)

    // Hold a download open without a server, driving the real transfer queue.
    await page.evaluate(() => {
      const { store } = window
      const tabId = store.activeTabId
      window.refs.get('sftp-' + tabId).sftp = {
        download (callbacks) {
          window.download = callbacks
          callbacks.onData(500000)
          return { destroy () {}, pause () {}, resume () {} }
        },
        destroy () {}
      }
      store.addTransferList([{
        id: 'footer-download',
        tabId,
        typeFrom: 'remote',
        typeTo: 'local',
        fromPath: '/source',
        toPath: tabId + '-target',
        fromFile: { size: 1000000 }
      }])
    })
    await expect(queue.locator('b')).toHaveText('1')
    await expect(queue.locator('.transfer-progress')).toHaveText('50%')
    await expect(queue.locator('.transfer-speed')).toHaveText(/^[1-9][\d.]*[KM]B\/s$/)
    await queue.press('Enter')
    await expect(panel.getByRole('tab').first()).toHaveAttribute('aria-selected', 'true')
    await expect(panel.locator('.sftp-transport')).toContainText('50%')
    await expect(panel.locator('.transfer-track > div')).toHaveAttribute('style', /width: 50%/)
    await page.keyboard.press('Tab')
    await expect(history).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(queue).toHaveAttribute('aria-expanded', 'false')
    await expect(history).toHaveAttribute('aria-expanded', 'true')
    await expect(panel).toHaveCount(1)
    await expect(panel.getByRole('tab').last()).toHaveAttribute('aria-selected', 'true')
    await panel.getByRole('tab').first().press('Enter')
    await expect(panel.getByRole('tab').first()).toHaveAttribute('aria-selected', 'true')
    await expect(queue).toHaveAttribute('aria-expanded', 'true')
    await history.click()
    await expect(panel.getByRole('tab').last()).toHaveAttribute('aria-selected', 'true')
    await queue.click()
    await expect(panel.getByRole('tab').first()).toHaveAttribute('aria-selected', 'true')
    await panel.getByRole('tab').last().press('Enter')
    await expect(panel.getByRole('tab').last()).toHaveAttribute('aria-selected', 'true')
    await panel.getByRole('tab').first().press('Space')
    await expect(panel.getByRole('tab').first()).toHaveAttribute('aria-selected', 'true')
    await panel.locator('.anticon-pause-circle.transfer-control-icon').click()
    await expect(queue.locator('.transfer-speed')).toHaveText('0.0KB/s')
    const toolbar = panel.locator('.transfer-toolbar:visible')
    await toolbar.locator('.anticon-play-circle').click()
    await expect(panel.locator('.sftp-transport .anticon-pause-circle')).toBeVisible()
    await toolbar.locator('.anticon-pause-circle').click()
    await panel.locator('.sftp-transport .anticon-play-circle').click()
    await expect(toolbar.locator('.anticon-pause-circle')).toBeVisible()
    await panel.locator('.transfer-modal-close').click()

    await session.locator('.terminal.type-tab').click()
    await expect(footer).toHaveCount(0)
    await session.locator('.split-view-toggle').click()
    await expect(session.locator('.sftp-section')).toBeVisible()
    await expect(footer).toHaveCount(0)
    await page.locator('.batch-input-holder').click()
    const draft = page.locator('.bi-full textarea').first()
    await draft.fill('unsent draft')
    await session.locator('.sftp-panel-title').click()
    await expect(footer).toBeVisible()
    await session.locator('.term-controls .anticon-search').click()
    await expect(session.locator('.term-search-wrap input')).toBeFocused()
    await expect(footer).toHaveCount(0)
    // Move off the Search trigger so its hover tooltip cannot cover Close.
    await session.locator('.term-search-wrap input').hover()
    await expect(page.getByRole('tooltip').filter({ hasText: /^Search$/ })).toBeHidden()
    await session.locator('.term-search-wrap .anticon-close-circle').click()
    await page.locator('.batch-input-holder').click()
    await expect(draft).toHaveValue('unsent draft')
    await session.locator('.term-wrap').click()
    await session.locator('.sftp-title input').focus()
    await expect(queue.locator('b')).toHaveText('1')
    await session.locator('.term-wrap').click()
    await expect(footer).toHaveCount(0)
    await session.locator('.sftp-panel-title').click()
    await page.evaluate(() => window.download.onEnd())
    await expect(queue.locator('b')).toHaveText('0')
    await expect(footer.locator('.transfer-speed')).toHaveCount(0)
    await expect(history.locator('b')).toHaveText('1')
    await history.click()
    await expect(panel.getByRole('tab').last()).toHaveAttribute('aria-selected', 'true')
    await expect(panel.locator('.transfer-history-rows')).toContainText('/source')
    await session.locator('.split-view-toggle').click()
    await expect(footer).toHaveCount(0)
    await expect(panel).toHaveCount(0)
    await page.locator('.sidebar .anticon-swap.control-icon').click()
    await expect(panel.locator('.transfer-history-rows')).toContainText('/source')
    await panel.locator('.transfer-modal-close').click()
    await expect(panel).toHaveCount(0)

    await session.locator('.fileManager.type-tab').click()
    await page.evaluate(() => window.store.toggleSessFullscreen(true))
    const fullscreenFooter = page.locator('.fullscreen .main-footer')
    await expect(fullscreenFooter).toBeVisible()
    await history.click()
    // Let the fullscreen history panel mount before adding live updates.
    const rows = panel.locator('.transfer-history-rows .transfer-row')
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText('/source')
    await page.evaluate(() => {
      for (let i = 1; i <= 5; i++) {
        window.store.addTransferHistory({
          id: 'upload-' + i,
          host: 'server-' + i + '.example.com',
          typeFrom: 'local',
          typeTo: 'remote',
          fromPath: '/local/' + i,
          toPath: '/remote/' + i,
          finishTime: Date.now() + i
        })
      }
    })
    await expect(rows).toHaveCount(5)
    await expect(rows.first()).toContainText('/remote/5')
    await page.setViewportSize({ width: 390, height: 530 })
    await expectMobileSheet(page)
    const host = rows.first().locator('.transfer-host')
    await expect(host).toBeVisible()
    await expect(host).toHaveText('server-5.example.com')
    await panel.locator('.ant-pagination-item-2').click()
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText('/source')
    await panel.getByRole('button', { name: 'Descending' }).click()
    await expect(rows).toHaveCount(5)
    await expect(rows.first()).toContainText('/source')
    await panel.getByText('Clear', { exact: true }).click()
    await expect(footer).toHaveCount(0)
    await expect(panel).toHaveCount(0)
    await expect(fullscreenFooter).toBeHidden()
  } finally {
    await app.close()
  }
})

test('transfer footer distinguishes queued files from downloads awaiting data', async () => {
  const app = await electron.launch(appOptions)
  try {
    const page = await app.firstWindow()
    await page.locator('.session-current .fileManager.type-tab').click()
    await expect(page.locator('.session-current .sftp-section')).toBeVisible()
    await page.evaluate(() => {
      const { store } = window
      const tabId = store.activeTabId
      window.downloads = []
      window.refs.get('sftp-' + tabId).sftp = {
        download (callbacks) {
          window.downloads.push(callbacks)
          return { destroy () {} }
        },
        destroy () {}
      }
      // Keep all five transfer slots occupied before the first progress event.
      store.addTransferList(Array.from({ length: 6 }, (_, i) => ({
        id: 'pending-' + i,
        tabId,
        typeFrom: 'remote',
        typeTo: 'local',
        fromPath: '/source-' + i,
        toPath: tabId + '-target-' + i,
        fromFile: { size: 1000000 }
      })))
    })
    await page.waitForFunction(() => window.downloads.length === 5)
    await page.locator('.transfer-footer button').first().click()
    const rows = page.locator('.transfer-list-card .sftp-transport')
    await expect(rows.first()).toContainText('0%')
    await expect(rows.last()).toContainText('Queued')
    await page.evaluate(() => window.downloads[0].onEnd())
    await expect(rows).toHaveCount(5)
    await expect(rows.last()).toContainText('0%')
    await page.locator('.transfer-modal-close').click()
    await page.setViewportSize({ width: 600, height: 530 })
    await page.locator('.sidebar .anticon-swap.control-icon').click()
    await expectMobileSheet(page)
    const list = page.locator('.transfer-list-card:visible .transfer-rows')
    await expect.poll(() => list.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true)
    await page.evaluate(() => window.store.cancelAll())
  } finally {
    await app.close()
  }
})

test('FTP folder uploads count each completed file once across batches', async () => {
  const app = await electron.launch(appOptions)
  try {
    const page = await app.firstWindow()
    await page.locator('.session-current .fileManager.type-tab').click()
    await page.evaluate(() => {
      const { store } = window
      const tabId = store.activeTabId
      const pane = window.refs.get('sftp-' + tabId)
      pane.type = 'ftp'
      pane.localList = async () => [{ name: 'small', size: 500 }, { name: 'large', size: 2000000 }]
      pane.sftp = {
        stat: async () => { throw new Error('Missing') },
        mkdir: async () => {},
        upload ({ localPath, onEnd }) {
          if (localPath.endsWith('small')) setTimeout(onEnd, 1)
          else window.finishLargeUpload = onEnd
          return Promise.resolve({ destroy () {} })
        },
        destroy () {}
      }
      store.addTransferList([{
        id: 'folder',
        tabId,
        typeFrom: 'local',
        typeTo: 'remote',
        fromPath: '/folder',
        toPath: '/uploaded',
        fromFile: { isDirectory: true, size: 4096 }
      }])
    })
    await page.waitForFunction(() => !!window.finishLargeUpload)
    await expect(page.locator('.transfer-progress')).toHaveText('500 B')
    await page.evaluate(() => window.finishLargeUpload())
    await expect(page.locator('.transfer-progress')).toHaveCount(0)
    expect(await page.evaluate(() => window.store.transferHistory[0].size)).toBe(2000500)
  } finally {
    await app.close()
  }
})

test('transfer footer follows focus between visible sessions without a bubbling click', async () => {
  const app = await electron.launch(appOptions)
  try {
    const page = await app.firstWindow()
    await page.locator('.session-current .split-view-toggle').click()
    const address = page.locator('.session-batch-active .sftp-title input')
    await expect(address).toBeVisible()
    const other = await page.evaluate(() => {
      const { store } = window
      store.addTransferHistory({ id: 'previous', typeFrom: 'local', typeTo: 'remote' })
      store.setLayout('c2', false)
      return store.addTab(undefined, undefined, 1)
    })
    const terminal = page.locator(`.session-${other} .term-wrap`)
    await terminal.click()
    const footer = page.locator('.transfer-footer')
    await expect(footer).toHaveCount(0)
    await address.focus()
    await expect(footer).toBeVisible()
    await terminal.click()
    await expect(footer).toHaveCount(0)
    await page.locator('.session-batch-active .sftp-title .anticon-reload').click()
    await expect(footer).toBeVisible()
  } finally {
    await app.close()
  }
})
