const { _electron: electron } = require('@playwright/test')
const {
  test: it
} = require('@playwright/test')
const { expect } = require('./common/expect')
const delay = require('./common/wait')
const log = require('./common/log')
const appOptions = require('./common/app-options')
const extendClient = require('./common/client-extend')
const { describe } = it
it.setTimeout(120000)

const handleCounts = {
  c2: 1,
  c3: 2,
  r2: 1,
  r3: 2,
  c2x2: 2,
  c1r2: 2,
  r1c2: 2
}

describe('layout resize', function () {
  it('drags every layout divider, clamps, persists and resets', async function () {
    const electronApp = await electron.launch(appOptions)
    const client = await electronApp.firstWindow()
    extendClient(client, electronApp)
    const errors = []
    client.on('pageerror', err => errors.push(err.message))
    await delay(3500)

    async function setLayout (layout) {
      await client.evaluate(l => window.store.setLayout(l), layout)
      await delay(600)
    }

    async function rects () {
      return client.evaluate(() => {
        const wrap = document.querySelector('.layout-wrap').getBoundingClientRect()
        const panes = [...document.querySelectorAll('.layout-item')]
          .map(el => {
            const r = el.getBoundingClientRect()
            return { left: r.left, top: r.top, width: r.width, height: r.height }
          })
        const handles = [...document.querySelectorAll('.layout-handle')]
          .map(el => {
            const r = el.getBoundingClientRect()
            return { left: r.left, top: r.top, width: r.width, height: r.height, axis: el.dataset.axis }
          })
        return {
          wrap: { left: wrap.left, top: wrap.top, width: wrap.width, height: wrap.height },
          panes,
          handles,
          splits: window.store.layoutSplits[window.store.layout],
          layout: window.store.layout
        }
      })
    }

    async function dragHandle (index, fraction, steps = 12) {
      const before = await rects()
      const handle = before.handles[index]
      const { wrap } = before
      const horizontal = handle.axis === 'x'
      // grab a quarter along the divider, not its middle: in the 2x2 grid the
      // two dividers cross there and the later one owns the intersection
      const startX = horizontal ? handle.left + handle.width / 2 : handle.left + handle.width * 0.25
      const startY = horizontal ? handle.top + handle.height * 0.25 : handle.top + handle.height / 2
      const endX = horizontal ? wrap.left + wrap.width * fraction : startX
      const endY = horizontal ? startY : wrap.top + wrap.height * fraction
      await client.mouse.move(startX, startY)
      await client.mouse.down()
      await client.mouse.move(endX, endY, { steps })
      await client.mouse.up()
      await delay(400)
      return rects()
    }

    // every multi-pane layout renders one draggable divider per split axis
    for (const layout of Object.keys(handleCounts)) {
      await setLayout(layout)
      const state = await rects()
      expect(state.handles.length).equal(handleCounts[layout])
      const axis = state.handles[0].axis
      const total = axis === 'x' ? state.wrap.width : state.wrap.height
      const panesOnAxis = { c2: 2, c3: 3, r2: 2, r3: 3, c2x2: 2, c1r2: 2, r1c2: 2 }[layout]
      // 0.3, unless the 320px pane minimum needs more room on this window
      const target = Math.max(0.3, Math.min(324 / total, 1 / panesOnAxis))
      const moved = await dragHandle(0, target)
      log(`${layout}: divider 0 -> ${moved.splits[0]}`)
      expect(Math.abs(moved.splits[0] - target) < 0.02).equal(true)
      // the pane before the divider really shrank, and never below the minimum
      const size = axis === 'x' ? moved.panes[0].width : moved.panes[0].height
      if (324 * panesOnAxis <= total) {
        expect(size > 320 - 4).equal(true)
      }
      expect(size < total * 0.5 + 1).equal(true)
      // the divider itself followed the pointer
      const handlePos = axis === 'x' ? moved.handles[0].left : moved.handles[0].top
      const wrapPos = axis === 'x' ? moved.wrap.left : moved.wrap.top
      expect(Math.abs(handlePos - wrapPos - total * moved.splits[0]) < 4).equal(true)
    }

    // two axes of the grid are independent
    await setLayout('c2x2')
    const g0 = await rects()
    const gx = Math.max(0.35, Math.min(324 / g0.wrap.width, 0.45))
    const g1 = await dragHandle(0, gx)
    expect(Math.abs(g1.splits[0] - gx) < 0.02).equal(true)
    expect(g1.splits[1]).equal(0.5)
    const gy = Math.min(0.65, 1 - Math.min(324 / g0.wrap.height, 0.45))
    const grid = await dragHandle(1, gy)
    expect(Math.abs(grid.splits[0] - gx) < 0.02).equal(true)
    expect(grid.splits[1] > 0.5).equal(true)
    expect(grid.panes[0].width < grid.panes[1].width).equal(true)
    expect(grid.panes[0].height > grid.panes[2].height).equal(true)

    // the second divider of c1r2 only spans the right column
    await setLayout('c1r2')
    const nested = await rects()
    expect(nested.handles[1].left > nested.panes[1].left - 1).equal(true)
    expect(nested.handles[1].top > nested.wrap.top).equal(true)
    await dragHandle(1, Math.min(0.7, 1 - Math.min(324 / nested.wrap.height, 0.45)))
    const nestedMoved = await rects()
    expect(nestedMoved.panes[1].height > nestedMoved.panes[2].height).equal(true)
    // the full-height left pane is untouched by the row divider
    expect(Math.abs(nestedMoved.panes[0].height - nestedMoved.wrap.height) < 1).equal(true)

    // clamping: a divider cannot squeeze a pane away or cross its neighbour
    await setLayout('c3')
    const squeezed = await dragHandle(0, 0)
    expect(squeezed.panes[0].width >= 318).equal(true)
    const crossed = await dragHandle(0, 0.99)
    expect(crossed.splits[0] < crossed.splits[1]).equal(true)
    expect(crossed.panes[1].width >= 318).equal(true)

    // at rest the track fades out toward both ends; pointing at it shows it whole
    await setLayout('c2')
    await client.mouse.move(5, 5)
    await delay(300)
    const maskOf = () => client.evaluate(() => {
      const style = window.getComputedStyle(document.querySelector('.layout-handle'), '::after')
      return style.maskImage || style.webkitMaskImage
    })
    expect(await maskOf()).toContain('linear-gradient')
    const grip = client.locator('.layout-handle .drag-handle-grip').first()
    expect(await grip.evaluate(el => window.getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
    const idleBox = await client.evaluate(() => {
      const r = document.querySelector('.layout-handle').getBoundingClientRect()
      return { x: r.x, y: r.y, w: r.width, h: r.height }
    })
    await client.mouse.move(idleBox.x + idleBox.w / 2, idleBox.y + idleBox.h / 2)
    await delay(300)
    expect(await maskOf()).equal('none')

    // VirtualBox on UOS sends mouse down/up with pen moves in between.
    // Check before release since pointerup alone also commits a new size.
    await client.mouse.down()
    const preview = options => client.evaluate(async ({ pointerType, buttons = 1, ownPress, outside }) => {
      const handle = document.querySelector('.layout-handle')
      const left = handle.getBoundingClientRect().left
      const init = {
        pointerType, pointerId: 9, isPrimary: true, buttons, clientX: left + 82, bubbles: true
      }
      if (ownPress) document.body.dispatchEvent(new window.PointerEvent('pointerdown', init))
      const target = outside ? document.body : handle
      target.dispatchEvent(new window.PointerEvent('pointermove', init))
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      if (ownPress) document.body.dispatchEvent(new window.PointerEvent('pointerup', { ...init, buttons: 0 }))
      return handle.getBoundingClientRect().left - left
    }, options)
    expect(await preview({ pointerType: 'touch' })).equal(0)
    expect(await preview({ pointerType: 'pen', buttons: 0 })).equal(0)
    expect(await preview({ pointerType: 'pen', outside: true })).equal(0)
    // An independent pen press must not take over the mouse drag.
    expect(await preview({ pointerType: 'pen', ownPress: true })).equal(0)
    expect(await preview({ pointerType: 'pen' })).toBeGreaterThan(70)
    await client.mouse.up()
    await client.mouse.move(5, 5)
    await delay(200)

    // keyboard adjustment on the focused divider
    await setLayout('c2')
    const beforeKeys = await rects()
    await client.locator('.layout-handle').first().focus()
    await client.keyboard.press('ArrowRight')
    await delay(300)
    const afterKeys = await rects()
    expect(afterKeys.splits[0] > beforeKeys.splits[0]).equal(true)
    await client.keyboard.press('Shift+ArrowLeft')
    await delay(300)
    const afterShift = await rects()
    expect(afterShift.splits[0] < afterKeys.splits[0] - 0.05).equal(true)

    // double click restores the even split
    await client.locator('.layout-handle').first().dblclick()
    await delay(400)
    const reset = await rects()
    expect(Math.abs(reset.splits[0] - 0.5) < 0.001).equal(true)

    // the ratio survives a reload: it is written to localStorage, not just state
    const persistState = await rects()
    const persistTarget = Math.max(0.28, 324 / persistState.wrap.width)
    await dragHandle(0, persistTarget)
    const stored = await client.evaluate(() => {
      return JSON.parse(window.localStorage.getItem('layout-splits'))
    })
    expect(Math.abs(stored.c2[0] - persistTarget) < 0.02).equal(true)
    await client.reload()
    await delay(3500)
    await setLayout('c2')
    const reloaded = await rects()
    expect(Math.abs(reloaded.splits[0] - persistTarget) < 0.02).equal(true)

    // terminal panes are sized from the same rects, so they follow the divider
    await client.evaluate(() => window.store.addTab())
    await delay(2000)
    async function sessionSize () {
      return client.evaluate(() => {
        const el = document.querySelector('.session-wrap')
        if (!el) {
          return null
        }
        const r = el.getBoundingClientRect()
        const pane = document.querySelector('.layout-item.v1').getBoundingClientRect()
        return { width: r.width, height: r.height, paneHeight: pane.height }
      })
    }
    const narrow = await sessionSize()
    expect(narrow !== null).equal(true)
    expect(Math.abs(narrow.height - narrow.paneHeight) < 1).equal(true)
    const wide = await dragHandle(0, 0.72)
    const widened = await sessionSize()
    log(`session width ${narrow.width} -> ${widened.width}`)
    expect(widened.width - narrow.width > wide.wrap.width * 0.4).equal(true)
    expect(Math.abs(widened.height - widened.paneHeight) < 1).equal(true)
    expect(errors).deep.equal([])
    await electronApp.close().catch(console.log)
  })
})
