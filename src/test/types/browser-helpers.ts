import { shouldArmClickRename } from '../../client/common/click-rename.ts'
import findParent from '../../client/common/find-parent.ts'
import hasActiveInput from '../../client/common/has-active-input.ts'
import { installPinchZoom } from '../../client/common/pinch-zoom.ts'
import runIdle from '../../client/common/run-idle.ts'
import { installTouchDrag, isTouchDrag } from '../../client/common/touch-drag.ts'

declare const drag: globalThis.DragEvent
installPinchZoom()()
installTouchDrag()()
isTouchDrag(drag.dataTransfer) satisfies boolean
// @ts-expect-error Touch drags are tracked by the data transfer, not the event.
isTouchDrag(drag)

const row = findParent(drag.target, '.sftp-item')
if (row) row.classList.add('sftp-ondrag')
// @ts-expect-error Unmatched selectors return false.
row.classList.remove('sftp-ondrag')
hasActiveInput() satisfies true | globalThis.Element | null

const file = { id: 'report', isEditing: false }
shouldArmClickRename({ file, selectedIds: new Set([file.id]) }) satisfies boolean
// @ts-expect-error Selection is keyed by file ID.
shouldArmClickRename({ file, selectedIds: new Set([file]) })

runIdle(deadline => deadline?.timeRemaining(), { timeout: 1000 }) satisfies number
// @ts-expect-error Timer callbacks can run without an idle deadline.
runIdle(deadline => deadline.timeRemaining())
