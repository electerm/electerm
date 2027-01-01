import {
  getDefaultSplits, getHandleRects, getLayoutGrid, getPaneRects,
  getSplitAxes, getTabBarLayout, moveSplit, normalizeSplits
} from '../../client/components/layout/layout-splits.ts'
import { loadLayoutSplits } from '../../client/store/layout.ts'

declare const saved: unknown
const { layout } = window.store
const splits = normalizeSplits(layout, saved)
splits[0].toFixed()
// @ts-expect-error Normalization returns numeric fractions even for untyped JSON.
splits[0].trim()
getSplitAxes(layout)[0] satisfies 'x' | 'y'
getLayoutGrid(layout).panes[0].length satisfies 4
// @ts-expect-error Callers cannot mutate the shared grid.
getSplitAxes(layout).push('x')
getDefaultSplits(layout) satisfies number[]
getPaneRects(layout, 1200, 800)[0].width.toFixed()
getHandleRects(layout, 1200, 800, splits)[0].left.toFixed()
// @ts-expect-error Pane dimensions are measured in pixels.
getPaneRects(layout, '100%', 800)
getTabBarLayout([{ left: 0, top: 0, right: 0 }], { left: 48, width: 1200 }, 72)[0].showLayoutMenu satisfies boolean

const next = moveSplit(layout, loadLayoutSplits()[layout], 0, 0.4, 1200)
window.store.setLayoutSplit(0, next[0], 1200)
window.store.resetLayoutSplit(0, 1200)
window.store.saveLayoutSplits()
// @ts-expect-error The store accepts fractions as numbers.
window.store.setLayoutSplit(0, '40%', 1200)
// @ts-expect-error Persisted layout entries contain numbers.
window.store.layoutSplits[layout] = ['0.4']

window.store.layoutSplits.c2.slice()
// @ts-expect-error A saved name may refer to a layout no longer supported.
window.store.layoutSplits[layout].slice()
