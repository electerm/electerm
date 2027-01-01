import { publishTabEvent, publishWidgetEvent, registerWidgetPanel, widgetTabChannel } from '../../client/common/widget-tab-events.ts'
import { createWidgetThemeHost } from '../../client/common/widget-theme.ts'
import { defaultTheme } from '../../client/common/theme-defaults.ts'

publishTabEvent('tabOpen', window.store.tabs[0])
publishTabEvent('tabStatusChange', { id: 'ssh', cipher: ['aes256-ctr'], nativeRdp: false })
// @ts-expect-error A tab event requires a string tab ID.
publishTabEvent('tabOpen', { id: 4 })
// @ts-expect-error Bookmark events carry a detail object instead of a tab.
publishTabEvent('bookmarkOpen', window.store.tabs[0])
publishWidgetEvent('bookmarkOpen', { bookmarkId: 4, tabId: 'ssh' })
const unregister = registerWidgetPanel('menu', () => {})
unregister()

const channel = widgetTabChannel({ background: '#123456', enabled: true, size: 3 })
channel.connect(document.createElement('iframe'))
channel.dispose()
// @ts-expect-error Widget asset settings contain only scalar values.
widgetTabChannel({ nested: { token: 'private' } })

const host = createWidgetThemeHost(theme => {
  window.store.widgetTheme = theme
  theme?.themeConfig.background?.toLowerCase()
})
host.setTheme(defaultTheme())
host.setTheme({ uiThemeConfig: { main: '#fff' } })
// @ts-expect-error Base colors must be strings.
host.setTheme({ themeConfig: { background: 42 } })
const client = host.attach({
  postMessage ({ request, detail }) {
    request.toFixed()
    detail.uiThemeConfig.main?.trim()
  }
})
client.receive({ method: 'subscribeTheme', hook: 1 })
client.receive({ method: 'themeResult', request: 1, patch: { themeConfig: { cursor: '#fff', red: 42 } } })
// @ts-expect-error A theme result must identify its request.
client.receive({ method: 'themeResult', hook: 1 })
// @ts-expect-error The worker assigns numeric hook IDs.
client.receive({ method: 'unsubscribeTheme', hook: '1' })
client.dispose()
