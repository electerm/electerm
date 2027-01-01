import { getPaneRects } from './layout-splits.ts'

export default function calcSessionSize (layout, w, h, splits) {
  return getPaneRects(layout, w, h, splits).map(({ width, height }) => ({
    width,
    height
  }))
}
