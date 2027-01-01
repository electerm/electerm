import type { ExitAction, IpcListener, WindowSize } from '../types/ipc'

// Store initialization and pinch gestures need synchronous values.
export const isMaximized = () => window.pre.runSync('isMaximized')
export const isSystemTitleBar = () => window.pre.runSync('isSystemTitleBar')
export const isSecondInstance = () => window.pre.runSync('isSecondInstance')
export const getZoomFactor = () => window.pre.getZoomFactor()
export const setZoomFactor = (factor: number) => window.pre.setZoomFactor(factor)

export const getScreenSize = () => window.pre.runGlobalAsync('getScreenSize')
export const setWindowSize = (size: WindowSize) => window.pre.runGlobalAsync('setWindowSize', size)
export const setTitle = (title: string) => window.pre.runGlobalAsync('setTitle', title)
export const setBackgroundColor = (color: string | null) => window.pre.runGlobalAsync('setBackgroundColor', color)
export const setTitleBarOverlay = (colors: { color: string, symbolColor: string }) => window.pre.runGlobalAsync('setTitleBarOverlay', colors)

export const newWindow = () => window.pre.runGlobalAsync('newWindow')
export const openDevTools = () => window.pre.runGlobalAsync('openDevTools')
export const minimize = () => window.pre.runGlobalAsync('minimize')
export const maximize = () => window.pre.runGlobalAsync('maximize')
export const unmaximize = () => window.pre.runGlobalAsync('unmaximize')
// Web notifications can be clicked without a desktop bridge.
export const focusWindow = (): Promise<void> | undefined => window.pre?.runGlobalAsync?.('focusWindow')

export const requestExit = () => window.pre.runGlobalAsync('closeApp', 'exit')
export const restart = () => window.pre.runGlobalAsync('restart', 'restart')
export const cancelExit = () => window.pre.runGlobalAsync('setCloseAction', 'closeApp')

export const confirmExit = (action: ExitAction) => window.pre.runGlobalAsync(action)

export const onFocus = (listener: IpcListener<'focused'>) => window.pre.ipcOnEvent('focused', listener)
export const onBlur = (listener: IpcListener<'blur'>) => window.pre.ipcOnEvent('blur', listener)
export const onZoomReset = (listener: IpcListener<'zoom-reset'>) => window.pre.ipcOnEvent('zoom-reset', listener)
export const onZoomIn = (listener: IpcListener<'zoomin'>) => window.pre.ipcOnEvent('zoomin', listener)
export const onZoomOut = (listener: IpcListener<'zoomout'>) => window.pre.ipcOnEvent('zoomout', listener)
export const onConfirmExit = (listener: IpcListener<'confirm-exit'>) => window.pre.ipcOnEvent('confirm-exit', listener)
