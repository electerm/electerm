import { getPaneRects, getHandleRects } from './layout-splits.ts'

// Panes are positioned with left/top/right/bottom rather than a width so the
// first pane can still stretch to the window edge with a negative margin
// (layout.styl), while handles carry an explicit size.
export default function layoutAlg (
  layout: string, w: number, h: number, splits?: readonly number[],
  panes = getPaneRects(layout, w, h, splits)
) {
  return {
    wrapStyles: panes.map(rect => ({
      left: rect.left,
      top: rect.top,
      right: w - rect.left - rect.width,
      bottom: h - rect.top - rect.height
    })),
    handleStyles: getHandleRects(layout, w, h, splits)
  }
}
