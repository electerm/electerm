import {
  buildComboData, buildComboLabel, isModifier, keyOptions, loadActive, saveActive
} from '../../client/components/terminal/shortcut-bar-defs.ts'
import { createKeyRepeat } from '../../client/components/terminal/shortcut-bar-press.ts'

declare const slot: string
const [key, prefix] = keyOptions
if (isModifier(slot)) buildComboData([slot], key, prefix).toUpperCase()
// @ts-expect-error A bare prefix key is not a modifier.
buildComboLabel(['key-a'], key)

const buttons = loadActive()
const repeat = createKeyRepeat({
  send: button => button.data.toUpperCase(),
  onRepeatChange: button => button?.id
})
repeat.down(buttons[0], { clientX: 5, clientY: 10 })
repeat.up() satisfies boolean
// @ts-expect-error Stored button data is terminal text.
buttons[0].data.toFixed()
// @ts-expect-error Every custom button must carry the bytes to send.
saveActive([{ id: 'custom', label: 'Custom', custom: true }])
// @ts-expect-error Pointer ownership is tracked using numeric IDs.
repeat.cancel({ pointerId: '1' })
