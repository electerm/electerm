export const noTerminalBgValue = '[🚫]'
export const textTerminalBgValue = '[📝]'
export const minTerminalFontSize = 5
export const maxBatchInput = 30
export const defaultEnvLang = 'en_US.UTF-8'

export const rendererTypes = {
  dom: 'dom',
  webGL: 'webGL'
} as const

export const terminalTypes = [
  'xterm-256color',
  'xterm-new',
  'xterm-color',
  'xterm-vt220',
  'xterm',
  'linux',
  'vt100',
  'ansi',
  'rxvt'
] as const

export type RendererType = keyof typeof rendererTypes
