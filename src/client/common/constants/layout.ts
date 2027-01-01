import { buildConst } from '../build-const.ts'

export const termControlHeight = 32
export const maxDragMove = 30
export const splitDraggerWidth = 5
export const minTerminalWidth = 90
export const filePropMinWidth = 1
export const contextMenuHeight = 28
export const contextMenuWidth = 280
export const contextMenuPaddingTop = 10
export const sftpControlHeight = 42 + 30
export const sidebarWidth = 43
export const maxZoom = 8
export const minZoom = 0.5
export const extraTabWidth = 113
export const tabWidth = 160
export const tabMargin = 1
export const footerHeight = 36
export const remoteMonitorBarHeight = 28
export const quickCommandBoxHeight = 180
export const shortcutBarHeight = 44

export const mobileBreakpoint = 600
// breakpoint matching the setting panel's `@media (max-width: 800px)` CSS —
// must be kept in sync with setting-wrap.styl
export const settingPanelMobileBreakpoint = 800

export const paneMap = buildConst([
  'ssh',
  'sftp',
  'terminal',
  'fileManager'
])

export const splitMapDesc = {
  c1: 'single',
  c2: 'twoColumns',
  c3: 'threeColumns',
  r2: 'twoRows',
  r3: 'threeRows',
  c2x2: 'grid2x2',
  c1r2: 'twoRowsRight',
  r1c2: 'twoColumnsBottom'
} as const

export type Pane = keyof typeof paneMap
export type SplitLayout = keyof typeof splitMapDesc
type SplitMap = { [K in SplitLayout]: K }

// Every key comes from this local, complete table.
export const splitMap = buildConst(Object.keys(splitMapDesc)) as SplitMap

export const splitConfig = {
  c1: {
    children: 1,
    handle: 0
  },
  c2: {
    children: 2,
    handle: 1
  },
  c3: {
    children: 3,
    handle: 2
  },
  r2: {
    children: 2,
    handle: 1
  },
  r3: {
    children: 3,
    handle: 2
  },
  c2x2: {
    children: 4,
    handle: 2
  },
  c1r2: {
    children: 3,
    handle: 2
  },
  r1c2: {
    children: 3,
    handle: 2
  }
} as const satisfies Record<SplitLayout, { children: number, handle: number }>

export function isSplitLayout (value: unknown): value is SplitLayout {
  return typeof value === 'string' && Object.hasOwn(splitConfig, value)
}
