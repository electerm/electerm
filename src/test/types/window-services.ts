import * as appWindow from '../../client/services/window.ts'
import { openDialog, saveDialog } from '../../client/services/dialogs.ts'

appWindow.isMaximized().valueOf()
appWindow.getZoomFactor().toFixed()
appWindow.setBackgroundColor(null)
appWindow.setTitleBarOverlay({ color: 'black', symbolColor: 'white' })
appWindow.onConfirmExit((event, action) => appWindow.confirmExit(action))
appWindow.focusWindow()?.then(() => {})
// @ts-expect-error Focus may be unavailable on web hosts.
appWindow.focusWindow().then(() => {})
// @ts-expect-error Zoom factors are numeric.
appWindow.setZoomFactor('1')
// @ts-expect-error The close confirmation event cannot request a restart.
appWindow.confirmExit('restart')

openDialog({ properties: ['openFile'], noBrowserTransfer: true }).then(result => {
  if (Array.isArray(result)) result[0].toLowerCase()
  else result?.fileContent.trim()
})
saveDialog({ properties: ['showOverwriteConfirmation'] }).then(result => result.filePath.trim())
// @ts-expect-error Save dialogs cannot select multiple inputs.
saveDialog({ properties: ['multiSelections'] })
// @ts-expect-error Desktop and web uploads have distinct result shapes.
openDialog({}).then(result => result?.fileName)
