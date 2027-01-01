/**
 * Open a terminal tab requested by a widget.
 *
 * Content from a widget can carry decrypted credentials, so the tab is tagged
 * `from: widget:<id>` and tab.js keeps those out of connection history. The
 * widget id is also the default origin, so a widget that suggests its own
 * `from` cannot pretend to be a normal user connection.
 *
 * A `frontend` widget has no node side at all (load-widget.js requires no entry
 * for it), so its UI is only ever sandboxed iframe code. Handing it exec-capable
 * session options would turn that sandbox into local command execution, so the
 * same denylist every other untrusted entry point uses applies here too.
 */
import newTerm from '../../common/new-terminal'
import dangerousSessionFields from '../../common/dangerous-session-fields'

function isTabObject (tab: unknown): tab is Record<string, unknown> {
  return !!tab && typeof tab === 'object' && !Array.isArray(tab)
}

export default function openWidgetTab (widgetId: string, tab: unknown) {
  if (!isTabObject(tab)) {
    throw new Error('openTab needs a tab object')
  }
  const safeTab = Object.fromEntries(
    Object.entries(tab).filter(([key]) => !dangerousSessionFields.includes(key))
  )
  const newTab = {
    ...newTerm(true),
    ...safeTab,
    from: `widget:${widgetId}`
  }
  window.store.addTab(newTab)
  return { id: window.store.activeTabId, success: true }
}
