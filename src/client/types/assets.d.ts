// Vite resolves resource imports to their public asset URLs.
declare module '@electerm/electerm-resource/res/imgs/*.png' {
  const url: string
  export default url
}

declare module '@electerm/electerm-resource/res/imgs/*.svg?raw' {
  const markup: string
  export default markup
}

declare module '*.styl' {}

declare module '@xterm/xterm/css/xterm.css' {}
