// Vite resolves resource imports to their public asset URLs.
declare module '@electerm/electerm-resource/res/imgs/*.png' {
  const url: string
  export default url
}

declare module '*.styl' {}
