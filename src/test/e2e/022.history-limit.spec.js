const { _electron: electron, test, expect } = require('@playwright/test')
const appOptions = require('./common/app-options')
const { maxHistory } = require('../../client/common/constants/bookmark.ts')

test('connection history keeps the newest distinct entries across a restart', async () => {
  let app
  async function launch () {
    app = await electron.launch(appOptions)
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded && window.watchhistory)
    return page
  }
  try {
    const page = await launch()
    await page.evaluate(limit => {
      const { store } = window
      store.history.splice(0)
      for (let n = 1; n <= limit + 5; n++) {
        store.updateHistory({ type: 'ssh', host: 'host-' + n })
      }
      store.updateHistory({ type: 'ssh', host: 'host-6' })
    }, maxHistory)
    const snapshot = () => window.store.history.map(({ tab, count }) => [tab.host, count])
    const entries = await page.evaluate(snapshot)
    expect(entries).toHaveLength(maxHistory)
    expect(entries[0]).toEqual(['host-6', 2])
    expect(entries[1]).toEqual(['host-' + (maxHistory + 5), 1])
    expect(entries.at(-1)).toEqual(['host-7', 1])
    await page.waitForFunction(async () => {
      const saved = await window.pre.runGlobalAsync('dbAction', 'data', 'findOne', { _id: 'history:order' })
      return JSON.stringify(saved?.value) === JSON.stringify(window.store.history.map(entry => entry.id))
    })
    await app.close()
    const reopened = await launch()
    expect(await reopened.evaluate(snapshot)).toEqual(entries)
  } finally {
    await app?.close()
  }
})
