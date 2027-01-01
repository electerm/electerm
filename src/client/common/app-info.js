import logoPath1Ref from '@electerm/electerm-resource/res/imgs/electerm-round-128x128.png'
import logoPath2Ref from '@electerm/electerm-resource/res/imgs/electerm.png'
import logoPath3Ref from '@electerm/electerm-resource/res/imgs/electerm-watermark.png'

export const packInfo = typeof window.et.packInfo === 'undefined' ? window.pre.packInfo : window.et.packInfo

export const logoPath1 = logoPath1Ref.replace(/^\//, '') + '?ver=' + packInfo.version
export const logoPath2 = logoPath2Ref.replace(/^\//, '') + '?ver=' + packInfo.version
export const logoPath3 = logoPath3Ref.replace(/^\//, '') + '?ver=' + packInfo.version

export const baseUpdateCheckUrls = [
  packInfo.homepage,
  'https://gitee.com/github-zxdong262/electerm/raw/gh-pages'
]

export const srcsSkipUpgradeCheck = [
  '.appx',
  '.snap',
  'skip-upgrade-check'
]
