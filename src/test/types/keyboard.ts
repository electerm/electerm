// Compile-only assertions run by the client typecheck.
import keyPressed from '../../client/common/key-pressed.ts'
import shiftPressed from '../../client/common/key-shift-pressed.ts'

declare const keyboard: globalThis.KeyboardEvent
declare const storage: globalThis.StorageEvent

keyPressed(keyboard, 'KeyV')
keyPressed({ type: 'focus' }, 'KeyV')
shiftPressed(keyboard)
shiftPressed({ type: 'focus' })

// @ts-expect-error A key without a physical code cannot match a shortcut.
keyPressed({ type: 'keydown', key: 'v' }, 'KeyV')
// @ts-expect-error Storage events have a key but no key code.
keyPressed(storage, 'KeyV')
const invalidShift = { type: 'keydown', shiftKey: 'yes' }
// @ts-expect-error A modifier flag must be a boolean, even for a non-literal input.
shiftPressed(invalidShift)
