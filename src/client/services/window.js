// Store initialization and pinch gestures need synchronous values.
export const isMaximized = () => window.pre.runSync('isMaximized')
export const isSystemTitleBar = () => window.pre.runSync('isSystemTitleBar')
export const isSecondInstance = () => window.pre.runSync('isSecondInstance')
export const getZoomFactor = () => window.pre.getZoomFactor()
export const setZoomFactor = factor => window.pre.setZoomFactor(factor)

/** @returns {Promise<{ width: number, height: number }>} */
export const getScreenSize = () => window.pre.runGlobalAsync('getScreenSize')
export const setWindowSize = size => window.pre.runGlobalAsync('setWindowSize', size)
export const setTitle = title => window.pre.runGlobalAsync('setTitle', title)
/** @param {string | null} color Pass null for a transparent background. */
export const setBackgroundColor = color => window.pre.runGlobalAsync('setBackgroundColor', color)
/** @param {{ color: string, symbolColor: string }} colors */
export const setTitleBarOverlay = colors => window.pre.runGlobalAsync('setTitleBarOverlay', colors)

export const newWindow = () => window.pre.runGlobalAsync('newWindow')
export const openDevTools = () => window.pre.runGlobalAsync('openDevTools')
export const minimize = () => window.pre.runGlobalAsync('minimize')
export const maximize = () => window.pre.runGlobalAsync('maximize')
export const unmaximize = () => window.pre.runGlobalAsync('unmaximize')
// Web notifications can be clicked without a desktop bridge.
export const focusWindow = () => window.pre?.runGlobalAsync?.('focusWindow')

export const requestExit = () => window.pre.runGlobalAsync('closeApp', 'exit')
export const restart = () => window.pre.runGlobalAsync('restart', 'restart')
export const cancelExit = () => window.pre.runGlobalAsync('setCloseAction', 'closeApp')

/** @param {'closeApp' | 'exit' | 'quit'} action From the confirm-exit event. */
export const confirmExit = action => window.pre.runGlobalAsync(action)

export const onFocus = listener => window.pre.ipcOnEvent('focused', listener)
export const onBlur = listener => window.pre.ipcOnEvent('blur', listener)
export const onZoomReset = listener => window.pre.ipcOnEvent('zoom-reset', listener)
export const onZoomIn = listener => window.pre.ipcOnEvent('zoomin', listener)
export const onZoomOut = listener => window.pre.ipcOnEvent('zoomout', listener)
export const onConfirmExit = listener => window.pre.ipcOnEvent('confirm-exit', listener)
