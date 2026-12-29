/*
 * End-to-end verification of the fix for the cancelled-import wipe.
 *
 * 099.db-corruption.spec.js re-enacts the importAll sequence by hand at the
 * store level (setItems([]) -> stop() -> start()), which documents the
 * mechanism but does not execute store.importAll / runImportTask. So it keeps
 * failing after those are fixed, and it cannot tell whether a fix works.
 *
 * This spec drives the real entry point instead:
 *
 *   store.importAll({ fileContent })   sync.js
 *     -> runImportTask({ stopWatchers, steps, onAbort })   common/import-task.js
 *       -> clear (inside steps, watchers stopped)
 *       -> chunked push
 *       -> abort  -> onAbort rolls the store back -> reseed -> start()
 *
 * and cancels it through the real UI (the progress modal's cancel button,
 * import-progress.jsx -> cancelImportTask()).
 *
 * Expected after the fix: the original bookmarks survive on disk, and the
 * half-imported payload does not.
 * Before the fix: the store is cleared, the watcher restarts, the diff
 * classifies every original record as `removed`, and the whole table is
 * deleted (and replaced by however much of the payload had landed).
 *
 * Run (common/app-options.js hands each run a fresh Electron userData; see the
 * note there for why a shared one silently re-runs an older bundle):
 *   rm -rf /tmp/dbimport && mkdir -p /tmp/dbimport/{data,tmp}
 *   DATA_PATH=/tmp/dbimport/data TMPDIR=/tmp/dbimport/tmp \
 *     ELECTERM_E2E_NO_SANDBOX=1 \
 *     npx playwright test src/test/e2e/0991.import-cancel-fix.spec.js --workers=1
 *
 * ELECTERM_E2E_NO_SANDBOX=1 is only for environments where Electron's sandbox
 * can not initialize; drop it elsewhere.
 */

const { _electron: electron } = require('@playwright/test')
const { test: it } = require('@playwright/test')
const { describe } = it
it.setTimeout(240000)
const { expect } = require('./common/expect')
const delay = require('./common/wait')
const appOptions = require('./common/app-options')
const { isolatedAppOptions } = require('./common/isolated-app-options')
const { currentTestRoot } = require('./common/launch-options')
const { mkdtempSync } = require('node:fs')
const { join } = require('node:path')
const extendClient = require('./common/client-extend')
const startWebdav = require('./common/test-webdav')

// Enough items that the chunked import takes long enough to cancel mid-way
// (batch is 200 in importAll, so this is ~25 batches).
const IMPORT_SIZE = 5000

async function readIds (client) {
  return client.evaluate(async () => {
    const res = await window.pre.runGlobalAsync('dbAction', 'bookmarks', 'find', {})
    return (res || []).map(d => d.id || d._id)
  })
}

async function clean (client, ids) {
  await client.evaluate(async all => {
    for (const id of all) {
      await window.pre.runGlobalAsync('dbAction', 'bookmarks', 'remove', { _id: id })
    }
  }, ids)
  await delay(400)
}

async function seed (client, ids) {
  await clean(client, ids)
  await client.evaluate(all => {
    window.store.bookmarks.push(...all.map((id, i) => ({
      id,
      title: 'bk-' + i,
      host: '10.0.0.' + (i + 1),
      username: 'root',
      group: 'g'
    })))
  }, ids)
  await delay(3000)
}

describe('importAll does not wipe the table on abort (fix verification)', function () {
  it('keeps local bookmarks if the downloaded groups fail validation', async function () {
    const app = await electron.launch(appOptions)
    const webdav = await startWebdav()
    try {
      const client = await app.firstWindow()
      await client.waitForFunction(() => window.watchbookmarks && !window.store.initLoadingData)
      webdav.files.set('/electerm/bookmarks.json', JSON.stringify([{ id: 'remote', host: 'remote' }]))
      webdav.files.set('/electerm/bookmarkGroups.json', JSON.stringify([{ id: ['bad'], bookmarkIds: ['remote'] }]))
      const result = await client.evaluate(async webdavServerUrl => {
        const { store } = window
        store.setConfig({ dataSyncSelected: 'bookmarks', syncSetting: { webdavServerUrl } })
        store.setItems('bookmarks', [{ id: 'local', host: 'local' }])
        store.setItems('bookmarkGroups', [{ id: 'default', bookmarkIds: ['local'] }])
        const error = await store.downloadSettingAction('webdav').catch(err => err.message)
        return { error, ids: store.bookmarks.map(b => b.id), group: store.bookmarkGroups[0].bookmarkIds }
      }, webdav.url)
      expect(result.error).toContain('bookmarkGroups[0].id')
      expect(result.ids).toEqual(['local'])
      expect(result.group).toEqual(['local'])

      webdav.files.set('/electerm/bookmarkGroups.json', JSON.stringify([{ id: 'default', bookmarkIds: ['remote'] }]))
      const restored = await client.evaluate(async () => {
        const { store } = window
        await store.downloadSettingAction('webdav')
        return [store.bookmarks[0].id, store.bookmarkGroups[0].bookmarkIds]
      })
      expect(restored).toEqual(['remote', ['remote']])
    } finally {
      await webdav.close()
      await app.close()
    }
  })

  it('rejects an invalid batch before replacing bookmarks and accepts a corrected retry', async function () {
    const app = await electron.launch(appOptions)
    try {
      const client = await app.firstWindow()
      await client.waitForFunction(() => window.watchbookmarks && !window.store.initLoadingData)
      await client.evaluate(() => window.store.addItem({ id: 'keep', host: 'original' }, 'bookmarks'))
      await client.waitForFunction(() => window.store.bookmarksMap.has('keep'))
      const bookmarks = [{ id: 'first', host: 'one' }, { id: { bad: 1 }, host: 'two' }]
      const result = await client.evaluate(async bookmarks => {
        const store = window.store
        const errors = []
        store.onError = err => errors.push(err.message)
        await store.importAll({ fileContent: JSON.stringify({ bookmarks }) })
        return { errors, ids: store.bookmarks.map(b => b.id) }
      }, bookmarks)
      expect(result.errors[0]).toContain('bookmarks[1].id')
      expect(result.ids).toContain('keep')
      expect(result.ids).not.toContain('first')
      expect(await readIds(client)).toContain('keep')

      bookmarks[1].id = 'second'
      await client.evaluate(bookmarks => window.store.importAll({
        fileContent: JSON.stringify({ bookmarks })
      }), bookmarks)
      await client.waitForFunction(() => window.store.bookmarksMap.has('second'))
      expect((await readIds(client)).sort()).toEqual(['first', 'second'])
    } finally {
      await app.close()
    }
  })

  for (const cancelImport of [true, false]) {
    const outcome = cancelImport ? 'cancelling' : 'completing'
    it(outcome + ' bookmark replacement preserves concurrent edits in memory and SQLite', async function () {
      const app = await electron.launch(isolatedAppOptions(mkdtempSync(join(currentTestRoot().root, 'ssh-review-'))))
      try {
        const client = await app.firstWindow()
        await client.waitForFunction(() => window.watchbookmarks && window.store.initLoadingData === false)
        const id = 'replace-fixture'
        const size = 1600
        await app.evaluate(({ ipcMain }, { id, size }) => {
          const bookmarks = Array.from({ length: size }, (_, index) => ({
            id: index === size - 1 ? id : id + '-' + index,
            host: 'replacement'
          }))
          ipcMain.removeHandler('show-open-dialog-sync')
          ipcMain.handle('show-open-dialog-sync', () => ({ fileContent: JSON.stringify(bookmarks) }))
        }, { id, size })
        await client.locator('.btns .anticon-setting').click()
        await client.evaluate(() => window.store.handleChangeSettingTab('bookmarks'))
        const toolbar = client.locator('.setting-tabs-bookmarks .upload-bookmark-icon').first()
        await toolbar.waitFor({ timeout: 5000 })
        await client.evaluate(id => window.store.addItems([
          { id: id + '-deleted', host: 'deleted' },
          { id, host: 'original', privateKeyPath: 'old-key' },
          { id: id + '-untouched', host: 'untouched' }
        ], 'bookmarks'), id)
        await client.waitForFunction(async id => {
          const rows = await window.pre.runGlobalAsync('dbAction', 'bookmarks', 'find', {})
          return rows.some(b => b._id === id)
        }, id)
        await toolbar.locator('xpath=../../..').locator('.ant-dropdown-trigger').first().hover()
        await client.getByText('Import and replace bookmarks with matching IDs', { exact: true }).click()
        await client.waitForFunction(({ id, cancelImport }) => {
          const progress = document.querySelector('.custom-modal-content .ant-progress')
          if (!(Number(progress?.getAttribute('aria-valuenow')) > 0)) return false
          const cancel = progress.closest('.custom-modal-content').querySelector('.custom-modal-cancel-btn')
          if (!cancel) return false
          // Shift the position of the bookmark whose replacement is in the last batch.
          window.store.delItem({ id: id + '-deleted' }, 'bookmarks')
          window.store.addItem({ id: id + '-concurrent', host: 'independent' }, 'bookmarks')
          if (cancelImport) cancel.click()
          return true
        }, { id, cancelImport })
        await client.locator('.custom-modal-content .ant-progress').waitFor({ state: 'hidden' })
        const expectedHost = cancelImport ? 'original' : 'replacement'
        const expectedCount = cancelImport ? 3 : size + 2
        const expectedKey = cancelImport ? 'old-key' : undefined
        const current = await client.evaluate(id => {
          const rows = window.store.bookmarks.filter(b => b.id.startsWith(id))
          const target = rows.find(b => b.id === id)
          return [rows.length, target?.host, target?.privateKeyPath]
        }, id)
        expect(current).deep.equal([expectedCount, expectedHost, expectedKey])
        await client.waitForFunction(async ({ id, expectedHost, expectedCount, expectedKey }) => {
          const all = await window.pre.runGlobalAsync('dbAction', 'bookmarks', 'find', {})
          const rows = all.filter(b => b._id.startsWith(id))
          const target = rows.find(b => b._id === id)
          return rows.length === expectedCount && target?.host === expectedHost &&
            target.privateKeyPath === expectedKey &&
            rows.some(b => b.host === 'independent') && rows.some(b => b.host === 'untouched') &&
            !rows.some(b => b.host === 'deleted')
        }, { id, expectedHost, expectedCount, expectedKey }, { timeout: 10000 })
      } finally {
        await app.close()
      }
    })
  }

  it('a cancelled real importAll keeps every bookmark on disk', async function () {
    const ids = ['zz-fix1', 'zz-fix2', 'zz-fix3', 'zz-fix4', 'zz-fix5']
    const electronApp = await electron.launch(appOptions)
    const client = await electronApp.firstWindow()
    extendClient(client, electronApp)
    await delay(5000)

    await seed(client, ids)
    const before = await readIds(client)
    console.log(`[fix] seeded: ${ids.filter(i => before.includes(i)).length}/${ids.length} on disk, table total ${before.length}`)
    expect(ids.filter(i => before.includes(i)).length).equal(5)

    // Probe: is the running bundle the one with the abort handling?
    //
    // Only `reseed` is checkable this way: watch.js assigns it straight onto
    // the autoRun function, whereas store methods go through manate's manage(),
    // so store.importAll.toString() returns manate's action wrapper
    // ("function(...e){return a(()=>i.value.apply(this,e))[0]}") and can never
    // show the original body. reseed() is added by the same change, so its
    // presence is the signal that the renderer is running the fixed build.
    const probe = await client.evaluate(() => ({
      href: window.location.href,
      hasReseed: typeof window.watchbookmarks?.reseed
    }))
    console.log(`[fix] probe: ${JSON.stringify(probe)}`)
    // Without this, a stale cached bundle turns the run into a silent test of
    // the old code (which is exactly how this bug hid).
    expect(probe.hasReseed).equal('function')

    // Count reseed() calls: import-task.js calls it on the abort path only.
    await client.evaluate(() => {
      window.__reseedCalls = 0
      for (const w of [window.watchbookmarks, window.watchbookmarkGroups]) {
        if (w && typeof w.reseed === 'function') {
          const orig = w.reseed
          w.reseed = () => { window.__reseedCalls++; return orig() }
        }
      }
    })

    // Kick off a real importAll and leave it running.
    await client.evaluate(n => {
      const payload = {
        bookmarks: Array.from({ length: n }, (_, i) => ({
          id: 'zz-imp-' + i,
          title: 'imported-' + i,
          host: '192.168.1.' + (i % 250 + 1),
          username: 'root',
          group: 'g'
        })),
        config: {}
      }
      window.__importDone = null
      window.__importDone = window.store
        .importAll({ fileContent: JSON.stringify(payload) })
        .then(r => ({ r }))
        .catch(e => ({ err: String((e && e.message) || e) }))
      return true
    }, IMPORT_SIZE)

    // Cancel through the real UI: the progress modal's cancel button calls
    // cancelImportTask(), which flips runImportTask's controller.cancelled.
    await client.locator('.custom-modal-cancel-btn').click({ timeout: 15000 })
    console.log('[fix] clicked cancel')

    const outcome = await client.evaluate(async () => {
      const r = await window.__importDone
      return {
        ...r,
        storeCount: window.store.bookmarks.length,
        storeHasOurs: window.store.bookmarks.filter(d => String(d.id).startsWith('zz-fix')).length,
        reseedCalls: window.__reseedCalls
      }
    })
    console.log(`[fix] importAll settled: ${JSON.stringify(outcome)}`)

    await delay(4000)

    const after = await readIds(client)
    const lost = ids.filter(i => !after.includes(i))
    const imported = after.filter(i => String(i).startsWith('zz-imp-')).length
    console.log(`[fix] after: table total ${after.length} (was ${before.length})`)
    console.log(`[fix] LOST ours: ${lost.length} ${JSON.stringify(lost)}`)
    console.log(`[fix] imported rows on disk: ${imported} of ${IMPORT_SIZE}`)
    console.log(`[fix] store after settle: ${outcome.storeCount} (ours: ${outcome.storeHasOurs})`)

    await electronApp.close()

    // The whole point: nothing of ours may be gone.
    expect(lost.length).equal(0)
    // And the half-finished import must not have replaced the table.
    expect(imported).lessThan(IMPORT_SIZE)
  })

  // The counterweight to the test above. The fix moved the "clear the store"
  // step from before runImportTask to inside it, which is the one change that
  // could quietly break importing for everyone: if the clear never ran, or ran
  // against the wrong name, an import would append to the existing bookmarks
  // instead of replacing them. So assert the success path still replaces.
  it('a completed real importAll still replaces the table', async function () {
    const ids = ['zz-ok1', 'zz-ok2', 'zz-ok3']
    const size = 600
    const electronApp = await electron.launch(appOptions)
    const client = await electronApp.firstWindow()
    extendClient(client, electronApp)
    await delay(5000)

    await seed(client, ids)
    const before = await readIds(client)
    expect(ids.filter(i => before.includes(i)).length).equal(3)

    // reseed() must only run on the abort path
    await client.evaluate(() => {
      window.__reseedCalls = 0
      for (const w of [window.watchbookmarks, window.watchbookmarkGroups]) {
        if (w && typeof w.reseed === 'function') {
          const orig = w.reseed
          w.reseed = () => { window.__reseedCalls++; return orig() }
        }
      }
    })

    const outcome = await client.evaluate(async n => {
      const payload = {
        bookmarks: Array.from({ length: n }, (_, i) => ({
          id: 'zz-new-' + i,
          title: 'imported-' + i,
          host: '192.168.2.' + (i % 250 + 1),
          username: 'root',
          group: 'g'
        })),
        config: {}
      }
      const r = await window.store
        .importAll({ fileContent: JSON.stringify(payload) })
        .then(r => ({ r }))
        .catch(e => ({ err: String((e && e.message) || e) }))
      return { ...r, reseedCalls: window.__reseedCalls }
    }, size)
    console.log(`[ok] importAll settled: ${JSON.stringify(outcome)}`)

    await delay(5000)

    const after = await readIds(client)
    const kept = ids.filter(i => after.includes(i))
    const imported = after.filter(i => String(i).startsWith('zz-new-')).length
    console.log(`[ok] after: table total ${after.length} (was ${before.length})`)
    console.log(`[ok] pre-existing survivors: ${kept.length} ${JSON.stringify(kept)}`)
    console.log(`[ok] imported rows on disk: ${imported} of ${size}`)

    await electronApp.close()

    // replaced, not appended
    expect(kept.length).equal(0)
    expect(imported).equal(size)
    // nothing aborted, so the rollback hook must not have run
    expect(outcome.reseedCalls).equal(0)
  })
})
