import { getPaneRects, getHandleRects } from './layout-splits.js'

// Panes are positioned with left/top/right/bottom rather than a width so the
// first pane can still stretch to the window edge with a negative margin
// (layout.styl), while handles carry an explicit size.
export default function layoutAlg (layout, w, h, splits) {
  return {
    wrapStyles: getPaneRects(layout, w, h, splits).map(rect => ({
      left: rect.left,
      top: rect.top,
      right: w - rect.left - rect.width,
      bottom: h - rect.top - rect.height
    })),
    handleStyles: getHandleRects(layout, w, h, splits)
  }
}
