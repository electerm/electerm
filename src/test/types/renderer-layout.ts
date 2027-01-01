import type { ComponentProps } from 'react'
import type WebSession from '../../client/components/web/web-session'
import { getPaneRects } from '../../client/components/layout/layout-splits.ts'
import layoutAlg from '../../client/components/layout/layout-alg.ts'
import pixed from '../../client/components/layout/pixed.ts'
import calcSessionSize, { sessionSizes } from '../../client/components/layout/session-size-alg.ts'

const args = ['c2', 1080, 720, [0.4]] as const
const panes = getPaneRects(...args)
const { wrapStyles, handleStyles } = layoutAlg(...args, panes)
pixed(wrapStyles[0]).left satisfies string
pixed(handleStyles[0]).width satisfies string
sessionSizes(panes) satisfies ReturnType<typeof calcSessionSize>
// @ts-expect-error Pixel offsets must remain numeric until styles are formatted.
wrapStyles[0].left = '10px'
// @ts-expect-error Dimensions alone do not position a pane.
layoutAlg(...args, calcSessionSize(...args))

const view: ComponentProps<typeof WebSession> = {
  tab: window.store.tabs[0],
  reloadTab (tab) { tab.id satisfies string }
}
view.reloadTab(view.tab)
// @ts-expect-error A URL alone is not a session.
view.reloadTab({ url: 'about:blank' })
window.pre.runGlobalAsync('checkPassword', 'fixture') satisfies Promise<boolean>
// @ts-expect-error The desktop login field submits text.
window.pre.runGlobalAsync('checkPassword', 1)
