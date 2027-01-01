const { test } = require('node:test')
const assert = require('node:assert/strict')

async function load () {
  return import('../../client/components/layout/layout-splits.ts')
}

const layouts = ['c1', 'c2', 'c3', 'r2', 'r3', 'c2x2', 'c1r2', 'r1c2']
const paneCounts = { c1: 1, c2: 2, c3: 3, r2: 2, r3: 3, c2x2: 4, c1r2: 3, r1c2: 3 }
const handleCounts = { c1: 0, c2: 1, c3: 2, r2: 1, r3: 2, c2x2: 2, c1r2: 2, r1c2: 2 }

test('every layout exposes one handle per divider and one rect per pane', async () => {
  const { getPaneRects, getHandleRects, getSplitAxes } = await load()
  for (const layout of layouts) {
    const splits = undefined
    assert.equal(getPaneRects(layout, 1000, 600, splits).length, paneCounts[layout], layout)
    assert.equal(getHandleRects(layout, 1000, 600, splits).length, handleCounts[layout], layout)
    assert.equal(getSplitAxes(layout).length, handleCounts[layout], layout)
  }
})

test('default splits keep the even geometry the layouts had before resizing', async () => {
  const { getPaneRects } = await load()
  const [a, b] = getPaneRects('c2', 1000, 600)
  assert.deepEqual([a.left, a.width], [0, 498])
  assert.deepEqual([b.left, b.width], [502, 498])
  const rows = getPaneRects('r2', 1000, 600)
  assert.deepEqual(rows.map(r => r.height), [298, 298])
  const thirds = getPaneRects('c3', 900, 600)
  assert.deepEqual(thirds.map(r => r.left), [0, 302, 602])
})

test('the layout menu uses the first top bar with room after the traffic lights', async () => {
  const { getTabBarLayout } = await load()
  const { default: layoutAlg } = await import('../../client/components/layout/layout-alg.ts')
  const { wrapStyles } = layoutAlg('c3', 200, 600)
  const bars = getTabBarLayout(wrapStyles, { left: 0, width: 200 }, 72)
  assert.deepEqual(bars.map(b => b.showLayoutMenu), [false, true, false])
  assert.equal(bars[1].tabBarInset, 72 - wrapStyles[1].left)
  const withSidebar = getTabBarLayout(wrapStyles, { left: 48, width: 200 }, 72)
  assert.deepEqual(withSidebar.map(b => b.showLayoutMenu), [true, false, false])
  assert.equal(withSidebar[1].tabBarInset, 0)
})

test('panes and handles tile the layout area without overlapping', async () => {
  const { getPaneRects, getHandleRects } = await load()
  const w = 1000
  const h = 600
  for (const layout of layouts) {
    const rects = getPaneRects(layout, w, h, [0.3, 0.6].slice(0, handleCounts[layout]))
    const handles = getHandleRects(layout, w, h, [0.3, 0.6].slice(0, handleCounts[layout]))
    for (const r of [...rects, ...handles]) {
      assert.ok(r.left >= 0 && r.top >= 0, layout)
      assert.ok(r.left + r.width <= w + 0.001, layout)
      assert.ok(r.top + r.height <= h + 0.001, layout)
      assert.ok(r.width > 0 && r.height > 0, layout)
    }
    for (const handle of handles) {
      for (const pane of rects) {
        const apart = pane.left + pane.width <= handle.left ||
          handle.left + handle.width <= pane.left ||
          pane.top + pane.height <= handle.top ||
          handle.top + handle.height <= pane.top
        assert.ok(apart, `${layout}: handle overlaps pane`)
      }
    }
  }
})

test('a divider only spans the panes it separates', async () => {
  const { getHandleRects } = await load()
  // right column split in two rows: the horizontal handle starts at the column
  const [, horizontal] = getHandleRects('c1r2', 1000, 600, [0.4, 0.5])
  assert.deepEqual(horizontal, { left: 402, top: 298, width: 598, height: 4 })
  // bottom row split in two columns: the vertical handle starts at the row
  const [, vertical] = getHandleRects('r1c2', 1000, 600, [0.4, 0.5])
  assert.deepEqual(vertical, { left: 498, top: 242, width: 4, height: 358 })
  // grid: both dividers cross the whole area
  const [gx, gy] = getHandleRects('c2x2', 1000, 600, [0.5, 0.5])
  assert.deepEqual(gx, { left: 498, top: 0, width: 4, height: 600 })
  assert.deepEqual(gy, { left: 0, top: 298, width: 1000, height: 4 })
})

test('dragging a divider moves the boundary and resizes both neighbours', async () => {
  const { getPaneRects, moveSplit } = await load()
  const next = moveSplit('c2', [0.5], 0, 0.4, 1000)
  assert.deepEqual(next, [0.4])
  const [a, b] = getPaneRects('c2', 1000, 600, next)
  assert.deepEqual([a.width, b.width], [398, 598])
})

test('a divider stops at the minimum pane size and never crosses its neighbour', async () => {
  const { moveSplit, getPaneRects, minLayoutPaneWidth, minLayoutPaneHeight, layoutHandleSize } = await load()
  const half = layoutHandleSize / 2
  const edge = (minLayoutPaneWidth + half) / 1000
  const inner = (minLayoutPaneWidth + layoutHandleSize) / 1000
  assert.deepEqual(moveSplit('c2', [0.5], 0, 0, 1000), [edge])
  assert.deepEqual(moveSplit('c2', [0.5], 0, 1, 1000), [1 - edge])
  assert.deepEqual(moveSplit('r2', [0.5], 0, 0, 800), [(minLayoutPaneHeight + half) / 800])
  const thirds = [1 / 3, 2 / 3]
  assert.deepEqual(moveSplit('c3', thirds, 0, 0.9, 1000), [2 / 3 - inner, 2 / 3])
  assert.deepEqual(moveSplit('c3', thirds, 1, 0.1, 1000), [1 / 3, 1 / 3 + inner])
  // the two axes of a grid are independent
  assert.deepEqual(moveSplit('c2x2', [0.5, 0.5], 1, 0.9, 800), [0.5, 1 - (minLayoutPaneHeight + half) / 800])
  // the clamp protects the pane the user sees, divider insets included
  const squeezed = moveSplit('c3', thirds, 0, 0.9, 1000)
  const widths = getPaneRects('c3', 1000, 600, squeezed).map(r => r.width)
  assert.ok(widths.every(w => w >= minLayoutPaneWidth - 0.001), JSON.stringify(widths))
})

test('fractions stored by an older smaller minimum centre instead of inverting', async () => {
  const { moveSplit, getPaneRects } = await load()
  // 0.1 / 0.3 was legal under the old 120px minimum on a 1600px axis
  const next = moveSplit('c3', [0.1, 0.3], 0, 0.5, 1600)
  assert.deepEqual(next, [0.15, 0.3])
  for (const r of getPaneRects('c3', 1600, 900, next)) {
    assert.ok(r.width > 0 && r.height > 0, JSON.stringify(r))
  }
})

test('a window too small for every minimum still leaves a valid range', async () => {
  const { moveSplit, getPaneRects } = await load()
  const next = moveSplit('c3', [1 / 3, 2 / 3], 0, 0.5, 200)
  assert.ok(next[0] > 0 && next[0] < next[1] && next[1] < 1, JSON.stringify(next))
  for (const r of getPaneRects('c3', 200, 120, next)) {
    assert.ok(r.width > 0 && r.height > 0)
  }
  assert.deepEqual(moveSplit('c2', [0.5], 0, 0.4, 0), [0.5])
})

test('persisted fractions are validated before use', async () => {
  const { normalizeSplits, getDefaultSplits } = await load()
  assert.deepEqual(normalizeSplits('c2', [0.3]), [0.3])
  assert.deepEqual(normalizeSplits('c1', []), [])
  for (const bad of [undefined, null, 'x', [], [0.5, 0.5], [0], [1], [NaN], [0.6, 0.3]]) {
    assert.deepEqual(normalizeSplits('c3', bad), getDefaultSplits('c3'), JSON.stringify(bad))
  }
  assert.deepEqual(normalizeSplits('c2', [0.9]), [0.9])
})

test('styles and terminal sizes are derived from the same rects', async () => {
  const { getPaneRects } = await load()
  const { default: layoutAlg } = await import('../../client/components/layout/layout-alg.ts')
  const { default: calcSessionSize, sessionSizes } = await import('../../client/components/layout/session-size-alg.ts')
  const w = 1280
  const h = 720
  for (const layout of layouts) {
    const splits = [0.25, 0.7].slice(0, handleCounts[layout])
    const rects = getPaneRects(layout, w, h, splits)
    const { wrapStyles, handleStyles } = layoutAlg(layout, w, h, splits)
    const sizes = calcSessionSize(layout, w, h, splits)
    assert.deepEqual(layoutAlg(layout, w, h, splits, rects), { wrapStyles, handleStyles })
    assert.deepEqual(sessionSizes(rects), sizes)
    rects.forEach((r, i) => {
      assert.deepEqual(sizes[i], { width: r.width, height: r.height }, layout)
      assert.equal(wrapStyles[i].left, r.left, layout)
      assert.equal(wrapStyles[i].top, r.top, layout)
      assert.equal(wrapStyles[i].right, w - r.left - r.width, layout)
      assert.equal(wrapStyles[i].bottom, h - r.top - r.height, layout)
    })
    assert.equal(handleStyles.length, handleCounts[layout], layout)
  }
})

test('stale and inherited layout names fall back to a single pane', async () => {
  const { getDefaultSplits, getPaneRects, getSplitAxes } = await load()
  for (const name of ['stale', 'constructor', '__proto__']) {
    assert.deepEqual(getSplitAxes(name), [])
    assert.deepEqual(getDefaultSplits(name), [])
    assert.deepEqual(getPaneRects(name, 1000, 600), getPaneRects('c1', 1000, 600))
  }
})

test('pixel styles preserve CSS units and zero and leave the source dimensions intact', async () => {
  const { default: pixed } = await import('../../client/components/layout/pixed.ts')
  const input = Object.freeze({ left: 0, width: '12.5', top: -2, right: '50%', height: 'auto' })
  assert.deepEqual(pixed(input), { left: '0px', width: '12.5px', top: '-2px', right: '50%', height: 'auto' })
  assert.deepEqual(pixed(), {})
})
