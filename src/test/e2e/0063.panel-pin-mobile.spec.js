/**
 * Side panel chrome follows isMobile on both sides:
 *
 * - the pin control is desktop-only (on mobile a panel spans the viewport, so
 *   there is nothing to dock beside and no room for the extra control), and a
 *   pin persisted from a desktop session must not survive into that mode — it
 *   is not reachable (no control) and would otherwise leave a mode the user
 *   cannot leave;
 * - the panels are full-screen drawers on mobile: full viewport width, no
 *   resize handle, and no way to change the width — the desktop width stays in
 *   localStorage untouched.
 */

const { _electron: electron, test } = require('@playwright/test')
const assert = require('node:assert/strict')
const appOptions = require('./common/app-options')

test.setTimeout(60000)

test('panel pin and drawer behaviour follow isMobile', async () => {
  const app = await electron.launch(appOptions)
  try {
    let page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded').catch(() => {})
    const windows = app.windows()
    page = windows[windows.length - 1] || page
    await page.waitForFunction(() => window.store?.configLoaded === true, null, {
      timeout: 30000
    })

    const openPanels = () => page.evaluate(() => {
      Object.assign(window.store, {
        _leftSideBarOpen: true,
        openedSideBar: 'bookmarks',
        rightPanelTab: 'info',
        rightPanelVisible: true
      })
    })

    const probe = () => page.evaluate(() => ({
      isMobile: window.store.isMobile,
      rootClasses: document.querySelector('.is-mobile, .is-desktop').className,
      leftPin: document.querySelectorAll('.sidebar-pin-top .anticon-pushpin').length,
      rightPin: document.querySelectorAll('.right-side-panel .anticon-pushpin').length
    }))

    // panel extent + whether the resize handle is rendered at all
    const drawer = () => page.evaluate(() => {
      const rect = sel => {
        const el = document.querySelector(sel)
        if (!el) {
          return null
        }
        const r = el.getBoundingClientRect()
        return {
          left: Math.round(r.left),
          top: Math.round(r.top),
          width: Math.round(r.width),
          height: Math.round(r.height)
        }
      }
      return {
        viewport: window.innerWidth,
        left: rect('.sidebar-list'),
        right: rect('.right-side-panel'),
        leftHandle: document.querySelectorAll('.sidebar-list .drag-handle').length,
        rightHandle: document.querySelectorAll('.right-side-panel .drag-handle').length
      }
    })

    // What actually paints at the bottom of the screen. Geometry alone does not
    // prove this: .sidebar is its own stacking context, so a drawer that spans
    // to the bottom edge can still be painted over by the footer.
    const footerCover = () => page.evaluate(() => {
      const el = document.elementFromPoint(180, window.innerHeight - 20)
      const inDrawer = sel => !!(el && el.closest && el.closest(sel))
      return {
        left: inDrawer('.sidebar-list'),
        right: inDrawer('.right-side-panel')
      }
    })

    const geometry = () => page.evaluate(() => ({
      footerLeft: document.querySelector('.main-footer').getBoundingClientRect().left,
      panelBottom: document.querySelector('.right-side-panel').getBoundingClientRect().bottom
    }))

    const checkTabClearance = async () => {
      const bounds = await page.evaluate(() => {
        const tabs = document.querySelector('.layout-item.v1 .tabs')
        const bar = tabs.getBoundingClientRect()
        const sidebar = document.querySelector('.sidebar')
        return {
          tabLeft: bar.left,
          tabBottom: bar.bottom,
          sidebarTop: sidebar.getBoundingClientRect().top,
          panelTop: sidebar.querySelector('.sidebar-panel').getBoundingClientRect().top,
          aboveSidebar: tabs.contains(document.elementFromPoint(10, bar.bottom - 1)),
          sidebarColor: window.getComputedStyle(sidebar).backgroundColor,
          mainColor: window.getComputedStyle(tabs.closest('.layout-item')).backgroundColor
        }
      })
      assert.equal(bounds.tabLeft, 0)
      assert.equal(bounds.sidebarTop, bounds.tabBottom)
      assert.equal(bounds.panelTop, bounds.tabBottom)
      assert.equal(bounds.aboveSidebar, true)
      assert.equal(bounds.sidebarColor, bounds.mainColor)
    }

    // --- desktop: both pins present, panels behave as overlay then dock
    await page.setViewportSize({ width: 1200, height: 800 })
    await page.waitForFunction(() => window.store.width === 1200)
    await openPanels()
    await page.waitForSelector('.sidebar-pin-top')
    const desktop = await probe()
    assert.equal(desktop.isMobile, false)
    assert.equal(desktop.leftPin, 1)
    assert.equal(desktop.rightPin, 1)
    assert.ok(desktop.rootClasses.includes('is-desktop'))
    // desktop keeps both resize handles and the stored widths: the left panel
    // starts at the 43px icon bar and is 300px wide, the right one is 500px and
    // stops above the 36px footer
    assert.deepEqual(await drawer(), {
      viewport: 1200,
      left: { left: 43, top: 36, width: 300, height: 764 },
      right: { left: 700, top: 36, width: 500, height: 728 },
      leftHandle: 1,
      rightHandle: 1
    })
    // unpinned: the overlay clears the footer, the open left panel pushes the
    // footer to 43 + 300 (footer-entry.jsx sets that inline)
    assert.deepEqual(await geometry(), { footerLeft: 343, panelBottom: 764 })
    await checkTabClearance()

    await page.evaluate(() => {
      window.store.setRightPanelPinned(true)
      window.store.pinned = true
    })
    await page.waitForFunction(() => document.querySelector('.right-side-panel-pinned') !== null)
    await page.waitForFunction(() => document.querySelector('.is-desktop').classList.contains('pinned'))
    // pinned: the right panel becomes a full-height dock
    assert.equal((await geometry()).panelBottom, 800)
    await checkTabClearance()

    // --- mobile: no pin in either panel, and the dock mode is inert
    await page.setViewportSize({ width: 375, height: 800 })
    await page.waitForFunction(() => window.store.width === 375)
    await page.waitForFunction(() => document.querySelector('.sidebar-pin-top .anticon-pushpin') === null)
    const mobile = await probe()
    assert.equal(mobile.isMobile, true)
    assert.equal(mobile.leftPin, 0)
    assert.equal(mobile.rightPin, 0)
    assert.ok(!mobile.rootClasses.includes('pinned'))
    // both panels are full-screen drawers: they span the viewport from 0 to the
    // right edge — the left one covers the 43px icon bar too — run all the way
    // to the bottom edge (footer included) and render no resize handle
    assert.deepEqual(await drawer(), {
      viewport: 375,
      left: { left: 0, top: 36, width: 375, height: 764 },
      right: { left: 0, top: 36, width: 375, height: 764 },
      leftHandle: 0,
      rightHandle: 0
    })
    await checkTabClearance()
    // ... and they really paint over the footer, which is what the extra
    // z-index is for. Probed one drawer at a time: they overlap when both are
    // open, and the right one wins there.
    assert.deepEqual(await footerCover(), { left: false, right: true })
    await page.evaluate(() => { window.store.rightPanelVisible = false })
    await page.waitForFunction(() => document.querySelector('.right-side-panel') === null)
    assert.deepEqual(await footerCover(), { left: true, right: false })
    await page.evaluate(() => {
      window.store.openedSideBar = ''
      window.store.rightPanelVisible = true
    })
    await page.waitForFunction(() => document.querySelector('.sidebar-list').getBoundingClientRect().width === 0)
    assert.deepEqual(await footerCover(), { left: false, right: true })
    await page.evaluate(() => { window.store.setOpenedSideBar('bookmarks') })
    await page.waitForFunction(() => document.querySelector('.sidebar-list').getBoundingClientRect().width === 375)
    // a resize attempt is ignored: the panel keeps the viewport width and the
    // stored desktop values are left alone
    const resize = await page.evaluate(() => {
      window.store.setLeftSidePanelWidth(123)
      window.store.setRightSidePanelWidth(456)
      return {
        left: window.store.leftSidePanelWidth,
        right: window.store.rightPanelWidth,
        storedLeft: window.store._leftSidePanelWidth,
        storedRight: window.store._rightPanelWidth
      }
    })
    assert.deepEqual(resize, {
      left: 375,
      right: 375,
      storedLeft: 300,
      storedRight: 500
    })
    // a drawer is a full-height surface on mobile: unlike the desktop overlay it
    // does not stop above the footer
    assert.equal((await geometry()).panelBottom, 800)

    // the stale pin must not dead-lock the bookmark toggle or the click-outside
    // dismissal (both used to bail out on `pinned` alone)
    const stalePin = await page.evaluate(() => {
      const out = { pinned: window.store.pinned }
      window.store.setOpenedSideBar('')
      window.store.openLeftSidePanel('bookmarks')
      out.afterOpen = window.store.openedSideBar
      // the panel is a toggle: the second call closes it again instead of
      // returning early because of the stale pin
      window.store.openLeftSidePanel('history')
      out.afterSecondCall = window.store.openedSideBar
      window.store.openLeftSidePanel('history')
      out.afterThirdCall = window.store.openedSideBar
      out.footerLeft = document.querySelector('.main-footer').getBoundingClientRect().left
      out.pins = document.querySelectorAll('.anticon-pushpin').length
      return out
    })
    assert.equal(stalePin.pinned, true)
    assert.equal(stalePin.afterOpen, 'bookmarks')
    assert.equal(stalePin.afterSecondCall, '')
    assert.equal(stalePin.afterThirdCall, 'history')
    // mobile keeps the static footer offset from footer.styl: 43 (icon bar)
    // + 1 (border), i.e. no panel width reserved
    assert.equal(stalePin.footerLeft, 44)
    assert.equal(stalePin.pins, 0)

    // --- back to desktop: the pin controls return, the widths survived the
    // mobile session, and the persisted pin re-applies — the right panel is a
    // full-height dock again (top 0 / bottom 0) rather than an overlay
    await page.setViewportSize({ width: 1200, height: 800 })
    await page.waitForFunction(() => window.store.isMobile === false)
    await page.waitForFunction(() => document.querySelector('.sidebar-pin-top .anticon-pushpin') !== null)
    const back = await probe()
    assert.equal(back.leftPin, 1)
    assert.equal(back.rightPin, 1)
    assert.ok(back.rootClasses.includes('pinned'))
    assert.deepEqual(await drawer(), {
      viewport: 1200,
      left: { left: 43, top: 36, width: 300, height: 764 },
      right: { left: 700, top: 0, width: 500, height: 800 },
      leftHandle: 1,
      rightHandle: 1
    })
  } finally {
    await app.close().catch(() => {})
  }
})

test('desktop panel and new-tab menu handles follow their moving edge', async () => {
  const app = await electron.launch(appOptions)
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded)
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.waitForFunction(() => window.store.width === 1280)
    await page.evaluate(() => {
      Object.assign(window.store, {
        openedSideBar: 'bookmarks',
        pinned: true,
        rightPanelTab: 'info',
        rightPanelVisible: true
      })
    })

    async function resize (selector, direction, key) {
      const panel = page.locator(selector)
      const handle = panel.locator('.panel-handle')
      await handle.waitFor({ state: 'visible' })
      const before = await panel.boundingBox()
      const box = await handle.boundingBox()
      const x = box.x + box.width / 2
      const y = box.y + box.height / 2
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + direction * 40, y, { steps: 5 })
      await page.mouse.up()
      await page.waitForFunction(([selector, width]) =>
        document.querySelector(selector).offsetWidth === width, [selector, before.width + 40])
      const after = await panel.boundingBox()
      assert.equal(after.x, before.x + (direction < 0 ? -40 : 0))
      await handle.press(direction > 0 ? 'ArrowLeft' : 'ArrowRight')
      assert.equal(await page.evaluate(key => Number(window.localStorage.getItem(key)), key), before.width + 30)
    }

    await resize('.sidebar-list', 1, 'left-sidebar-width')
    await resize('.right-side-panel', -1, 'right-sidebar-width')
    await page.locator('.tabs-add-btn').first().click()
    await resize('.add-menu-right', 1, 'addPanelWidth')
    await page.keyboard.press('Escape')

    // The last pane has too little room on the right for the saved width.
    await page.evaluate(() => window.store.setLayout('c3'))
    await page.locator('.layout-item.v3 .tabs-add-btn:visible').first().click()
    await resize('.add-menu-left', -1, 'addPanelWidth')
  } finally {
    await app.close()
  }
})

test('new-tab menu stays in the viewport with a wider saved desktop size', async () => {
  const app = await electron.launch(appOptions)
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded)
    await page.evaluate(() => window.store.setAddPanelWidth(600))
    await page.setViewportSize({ width: 375, height: 800 })
    await page.locator('.mobile-tabs-extra .tabs-add-btn').click()
    const menu = page.locator('.add-menu-wrap')
    const handle = menu.locator('.panel-handle')
    await handle.waitFor({ state: 'visible' })

    async function checkBounds () {
      const box = await menu.boundingBox()
      assert.ok(box.x >= 0 && box.x + box.width <= 375)
      assert.equal(await handle.evaluate(el => {
        const r = el.getBoundingClientRect()
        return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el
      }), true)
    }

    await checkBounds()
    assert.equal(await page.evaluate(() => window.localStorage.getItem('addPanelWidth')), '600')
    await handle.press('Shift+ArrowLeft')
    await checkBounds()
    await handle.press('Shift+ArrowRight')
    await checkBounds()
  } finally {
    await app.close()
  }
})

test('a pinch during panel resize preserves the wider saved preference', async () => {
  const app = await electron.launch(appOptions)
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded)
    await page.setViewportSize({ width: 760, height: 800 })
    await page.waitForFunction(() => window.store.width === 760)
    await page.evaluate(() => {
      window.store.setRightSidePanelWidth(900)
      window.store.rightPanelVisible = true
    })
    const handle = page.locator('.right-side-panel .panel-handle')
    await handle.waitFor()
    const { x, y, width, height } = await handle.boundingBox()
    const first = { id: 1, x: x + width / 2, y: y + height / 2 }
    const drag = { ...first, x: first.x + 80 }
    const second = { id: 2, x: drag.x + 250, y: drag.y }
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 })
    const touch = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
    await touch('touchStart', first)
    await touch('touchMove', drag)
    await page.waitForFunction(() => window.store.rightPanelWidth < window.store.maxRightPanelWidth)
    await touch('touchStart', drag, second)
    await touch('touchMove', drag, { ...second, x: second.x + 30 })
    await touch('touchEnd')
    assert.ok(await page.evaluate(() => window.store.config.zoom > 1))
    assert.equal(await page.evaluate(() => window.store._rightPanelWidth), 900)
    assert.equal(await page.evaluate(() => window.localStorage.getItem('right-sidebar-width')), '900')
  } finally {
    await app.close()
  }
})

test('keyboard resizing keeps side panel handles inside a narrow desktop window', async () => {
  const app = await electron.launch(appOptions)
  try {
    const page = await app.firstWindow()
    await page.waitForFunction(() => window.store?.configLoaded)
    await page.setViewportSize({ width: 620, height: 800 })
    await page.waitForFunction(() => window.store.width === 620)
    await page.evaluate(() => {
      Object.assign(window.store, {
        _leftSideBarOpen: true,
        _rightPanelWidth: 900,
        _leftSidePanelWidth: 560,
        rightPanelVisible: true
      })
    })
    const right = page.locator('.right-side-panel .panel-handle')
    await right.press('Shift+ArrowLeft')
    // Growing past the viewport limit must not replace the wider saved size.
    assert.equal(await page.evaluate(() => window.store._rightPanelWidth), 900)
    const grip = await right.boundingBox()
    assert.ok(grip.x >= 0)
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
    await page.mouse.down()
    await page.mouse.move(5, grip.y + grip.height / 2, { steps: 4 })
    await page.mouse.up()
    assert.equal(await page.evaluate(() => window.store._rightPanelWidth), 900)
    await page.evaluate(() => {
      Object.assign(window.store, {
        rightPanelVisible: false,
        openedSideBar: 'bookmarks',
        pinned: true
      })
    })
    const left = page.locator('.sidebar-list .panel-handle')
    // The desktop handle is mounted but hidden until the pin renders.
    await left.waitFor({ state: 'visible' })
    await left.press('Shift+ArrowRight')
    assert.equal(await page.evaluate(() => window.store._leftSidePanelWidth), 620 - 43)
    const box = await left.boundingBox()
    assert.ok(box.x + box.width <= 620)
  } finally {
    await app.close()
  }
})
