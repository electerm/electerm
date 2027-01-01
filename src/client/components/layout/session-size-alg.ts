import { getPaneRects } from './layout-splits.ts'

export default function calcSessionSize (layout: string, w: number, h: number, splits?: readonly number[]) {
  return sessionSizes(getPaneRects(layout, w, h, splits))
}

export function sessionSizes (panes: ReturnType<typeof getPaneRects>) {
  return panes.map(({ width, height }) => ({
    width,
    height
  }))
}
