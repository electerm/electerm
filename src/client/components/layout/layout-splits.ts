/**
 * Split layout geometry: every multi-pane layout is described by its divider
 * axes and the grid cells its panes occupy, so pane rects, drag handles and
 * terminal sizes all come from one place and can never drift apart.
 *
 * Dependency-free on purpose: constants.js pulls in image assets, and this
 * module is unit tested in plain node.
 */
import type { SplitLayout } from '../../common/constants/layout.ts'

type Axis = 'x' | 'y'
type Pane = readonly [colStart: number, colEnd: number, rowStart: number, rowEnd: number]
interface LayoutGrid {
  readonly axes: readonly Axis[]
  readonly panes: readonly Pane[]
}

// Every known layout needs an entry, but a saved layout name can be stale.
export type LayoutTable<T> = Record<SplitLayout, T> & Partial<Record<string, T>>

// Thickness of a divider. Must stay even: half of it is the inset applied to
// each neighbouring pane, and the 4px box in drag-handle.styl is the same number.
export const layoutHandleSize = 4
export const minLayoutPaneWidth = 320
export const minLayoutPaneHeight = 320

const half = layoutHandleSize / 2

// axes[i] is the direction handle i moves in: 'x' = vertical divider dragged
// left/right, 'y' = horizontal divider dragged up/down.
// panes are [colStart, colEnd, rowStart, rowEnd] indexes into the boundary
// arrays, so a pane spanning two cells is written as one rect.
const layoutGrids: LayoutTable<LayoutGrid> = {
  c1: {
    axes: [],
    panes: [[0, 1, 0, 1]]
  },
  c2: {
    axes: ['x'],
    panes: [[0, 1, 0, 1], [1, 2, 0, 1]]
  },
  c3: {
    axes: ['x', 'x'],
    panes: [[0, 1, 0, 1], [1, 2, 0, 1], [2, 3, 0, 1]]
  },
  r2: {
    axes: ['y'],
    panes: [[0, 1, 0, 1], [0, 1, 1, 2]]
  },
  r3: {
    axes: ['y', 'y'],
    panes: [[0, 1, 0, 1], [0, 1, 1, 2], [0, 1, 2, 3]]
  },
  c2x2: {
    axes: ['x', 'y'],
    panes: [[0, 1, 0, 1], [1, 2, 0, 1], [0, 1, 1, 2], [1, 2, 1, 2]]
  },
  c1r2: {
    axes: ['x', 'y'],
    panes: [[0, 1, 0, 2], [1, 2, 0, 1], [1, 2, 1, 2]]
  },
  r1c2: {
    axes: ['y', 'x'],
    panes: [[0, 2, 0, 1], [0, 1, 1, 2], [1, 2, 1, 2]]
  }
}

const defaultFractions: LayoutTable<readonly number[]> = {
  c1: [],
  c2: [0.5],
  c3: [1 / 3, 2 / 3],
  r2: [0.5],
  r3: [1 / 3, 2 / 3],
  c2x2: [0.5, 0.5],
  c1r2: [0.5, 0.5],
  r1c2: [0.5, 0.5]
}

function layoutKey (layout: string): SplitLayout {
  return Object.hasOwn(layoutGrids, layout) ? layout as SplitLayout : 'c1'
}

export function getLayoutGrid (layout: string) {
  return layoutGrids[layoutKey(layout)]
}

export function getSplitAxes (layout: string) {
  return getLayoutGrid(layout).axes
}

export function getDefaultSplits (layout: string) {
  return defaultFractions[layoutKey(layout)].slice()
}

// Stored fractions survive a window resize because they are relative, but they
// are still user data read back from localStorage: anything that is not a
// strictly increasing list of the right length falls back to the even split.
export function normalizeSplits (layout: string, splits: unknown): number[] {
  const axes = getSplitAxes(layout)
  if (!Array.isArray(splits) || splits.length !== axes.length) {
    return getDefaultSplits(layout)
  }
  const prevByAxis = { x: 0, y: 0 }
  for (let i = 0; i < axes.length; i++) {
    const v = splits[i]
    const axis = axes[i]
    if (!Number.isFinite(v) || v <= prevByAxis[axis] || v >= 1) {
      return getDefaultSplits(layout)
    }
    prevByAxis[axis] = v
  }
  return splits.slice()
}

function axisBoundaries (axis: Axis, total: number, axes: readonly Axis[], splits: readonly number[]) {
  const bounds = [0]
  for (let i = 0; i < axes.length; i++) {
    if (axes[i] === axis) bounds.push(splits[i] * total)
  }
  bounds.push(total)
  return bounds
}

function cellStart (bounds: readonly number[], i: number) {
  return bounds[i] + (i > 0 ? half : 0)
}

function cellEnd (bounds: readonly number[], i: number) {
  return bounds[i] - (i < bounds.length - 1 ? half : 0)
}

export function getPaneRects (layout: string, w: number, h: number, splits?: readonly number[]) {
  const { axes, panes } = getLayoutGrid(layout)
  const arr = normalizeSplits(layout, splits)
  const xs = axisBoundaries('x', w, axes, arr)
  const ys = axisBoundaries('y', h, axes, arr)
  return panes.map(([c0, c1, r0, r1]) => {
    const left = cellStart(xs, c0)
    const top = cellStart(ys, r0)
    return {
      left,
      top,
      width: Math.max(0, cellEnd(xs, c1) - left),
      height: Math.max(0, cellEnd(ys, r1) - top)
    }
  })
}

// Only the first bar extends over the sidebar. On a narrow Mac window the
// traffic lights can span multiple panes, so use the first top bar with room
// for the menu, or the widest remaining space if all of them are smaller.
export function getTabBarLayout (
  wrapStyles: readonly { left: number, top: number, right: number }[],
  layoutSize: { left: number, width: number },
  leftControls: number
) {
  let menuBatch = 0
  let bestWidth = 0
  const bars = wrapStyles.map(({ left, top, right }, i) => {
    const start = i === 0 ? 0 : layoutSize.left + left
    const tabBarInset = top === 0 ? Math.max(0, leftControls - start) : 0
    const available = layoutSize.left + layoutSize.width - right - start - tabBarInset
    if (top === 0 && bestWidth < 36 && available > bestWidth) {
      menuBatch = i
      bestWidth = available
    }
    return { tabBarInset, showLayoutMenu: false }
  })
  bars[menuBatch].showLayoutMenu = true
  return bars
}

// A divider only spans the panes it actually separates: in c1r2 the horizontal
// handle lives inside the right column, in r1c2 the vertical one inside the
// bottom row, and in the 2x2 grid both cross the whole area.
function handleSpan (panes: readonly Pane[], axis: Axis, index: number) {
  const along = axis === 'x' ? 0 : 2
  const across = axis === 'x' ? 2 : 0
  const before = panes.filter(p => p[along + 1] === index + 1)
  const after = panes.filter(p => p[along] === index + 1)
  const range = (list: readonly Pane[]) => [
    Math.min(...list.map(p => p[across])),
    Math.max(...list.map(p => p[across + 1]))
  ]
  const [bs, be] = range(before)
  const [as, ae] = range(after)
  return [Math.max(bs, as), Math.min(be, ae)]
}

export function getHandleRects (layout: string, w: number, h: number, splits?: readonly number[]) {
  const { axes, panes } = getLayoutGrid(layout)
  const arr = normalizeSplits(layout, splits)
  const xs = axisBoundaries('x', w, axes, arr)
  const ys = axisBoundaries('y', h, axes, arr)
  return axes.map((axis, i) => {
    // handle i is the nth divider of its own axis, not the nth boundary overall:
    // in c1r2 the second handle is the first (and only) horizontal one.
    const rank = axes.slice(0, i).filter(a => a === axis).length
    const bounds = axis === 'x' ? xs : ys
    const cross = axis === 'x' ? ys : xs
    const pos = bounds[rank + 1]
    const [s, e] = handleSpan(panes, axis, rank)
    const from = cellStart(cross, s)
    const to = cellEnd(cross, e)
    return axis === 'x'
      ? { left: pos - half, top: from, width: layoutHandleSize, height: Math.max(0, to - from) }
      : { left: from, top: pos - half, width: Math.max(0, to - from), height: layoutHandleSize }
  })
}

// Smallest gap a pane may be squeezed to, as a fraction of the axis. The gap
// carries the divider insets too, so the pane the user sees really reaches the
// pixel minimum. On a window too small to honour it for every pane it degrades
// to an even share of the axis instead, so the clamp range can never invert.
function minFraction (axis: Axis, total: number, count: number, gap: number) {
  const px = axis === 'x' ? minLayoutPaneWidth : minLayoutPaneHeight
  const insets = (gap > 0 ? half : 0) + (gap < count ? half : 0)
  return Math.min((px + insets) / total, 1 / (count + 1))
}

/**
 * Move one divider to a fraction of its axis, keeping every pane on that axis
 * above the minimum and never letting dividers cross each other.
 */
export function moveSplit (layout: string, splits: readonly number[] | undefined, index: number, value: number, total: number) {
  const axes = getSplitAxes(layout)
  const arr = normalizeSplits(layout, splits)
  const axis = axes[index]
  if (!axis || !(total > 0) || !Number.isFinite(value)) {
    return arr
  }
  let count = 0
  let rank = 0
  for (let i = 0; i < axes.length; i++) {
    if (axes[i] !== axis) continue
    count++
    if (i < index) rank++
  }
  const prev = index > 0 && axes[index - 1] === axis ? arr[index - 1] : 0
  const next = index < axes.length - 1 && axes[index + 1] === axis ? arr[index + 1] : 1
  const lo = prev + minFraction(axis, total, count, rank)
  const hi = next - minFraction(axis, total, count, rank + 1)
  // fractions persisted by an older, smaller minimum can sit closer together
  // than the current one allows; centre the divider instead of inverting
  arr[index] = hi < lo ? (prev + next) / 2 : Math.min(Math.max(value, lo), hi)
  return arr
}
