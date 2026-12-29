import { getPaneRects } from './layout-splits.js'

export default function calcSessionSize (layout, w, h, splits) {
  return getPaneRects(layout, w, h, splits).map(({ width, height }) => ({
    width,
    height
  }))
}
