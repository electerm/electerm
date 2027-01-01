import type { ComponentProps } from 'react'
import type { Terminal } from '@xterm/xterm'
import type ShortcutEdit from '../../client/components/shortcuts/shortcut-editor'
import ShortcutControl from '../../client/components/shortcuts/shortcut-control'
import { shortcutHandlers, handleTerminalSelectionReplace } from '../../client/components/shortcuts/shortcut-handler'
import { getKeyCombo } from '../../client/components/shortcuts/terminal-key-combo'
import { isShortcutTaken, shortcutChecks } from '../../client/components/shortcuts/shortcut-utils'
import { TabSwitcher } from '../../client/components/shortcuts/tab-switcher'

declare const key: globalThis.KeyboardEvent
declare const mouse: globalThis.MouseEvent
declare const wheel: globalThis.WheelEvent
const { store } = window
const props = { config: store.config }
const control = new ShortcutControl(props)
for (const event of [key, mouse, wheel]) {
  const combo: string = getKeyCombo(event)
  control.handleKeyboardEvent(event)
  isShortcutTaken(combo, undefined, { commandId: 42 })
}
// @ts-expect-error A focus event cannot trigger a key combination.
getKeyCombo(new globalThis.FocusEvent('focus'))
// @ts-expect-error SFTP only intercepts key presses.
control.handleSftpKeyboardEvent(wheel)
const switcher = new TabSwitcher()
switcher.sync(store)
switcher.step(store, -1, wheel)
// @ts-expect-error Traversal is always one tab forward or backward.
switcher.step(store, 2, key)

// Tab and menu labels need the current config without a terminal instance.
const label = shortcutHandlers.getShortcut.call({ props }, 'app_closeCurrentTab')
shortcutChecks({ app_closeCurrentTab_shortcut: label })
// @ts-expect-error Only registered actions can be looked up.
shortcutHandlers.getShortcut.call({ props }, 'terminal_missing')
// @ts-expect-error Shortcut overrides contain combinations, never numeric key codes.
shortcutChecks({ terminal_clear_shortcutMac: 76 })

declare const term: Terminal
const pane = {
  props: { ...props, tab: { id: 'ssh', enableSftp: true } },
  term,
  socket: { send (data: string) {} },
  getShortcut: shortcutHandlers.getShortcut,
  handleInputEvent (data: string) {},
  pasteClipboardImage () {},
  pasteShortcut (event: globalThis.Event) { return false }
}
handleTerminalSelectionReplace(key, pane)
shortcutHandlers.handleKeyboardEvent.call(pane, wheel)
// @ts-expect-error The terminal path also needs a tab, socket and input handlers.
shortcutHandlers.handleKeyboardEvent.call({ props, term }, key)

declare const hotkey: ComponentProps<typeof ShortcutEdit<'hotkey'>>
const layout = new Map([['KeyA', 'q']])
hotkey.updateConfig('hotkey', 'meta+a', layout)
// @ts-expect-error The hotkey editor cannot commit a quick command binding.
hotkey.updateConfig('shortcut', 'meta+a', layout)
// @ts-expect-error Keyboard layout validation must finish before the conflict check.
hotkey.isTaken('meta+a', Promise.resolve(layout))
