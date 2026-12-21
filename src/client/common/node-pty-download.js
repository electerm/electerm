import normalizeReleaseTag from './normalize-release-tag.js'

// Match the published package names. A failed node-pty load alone doesn't
// identify the OS version or prove that an older runtime is required.
export function nodePtyDownload (src, version, language) {
  const zh = language?.startsWith('zh')
  const tag = normalizeReleaseTag(version)
  const fallback = {
    hint: zh ? '请下载与你的系统和处理器架构匹配的版本。' : 'Choose the build for your operating system and processor.',
    url: 'https://electerm.org/#downloads'
  }
  if (!tag || !src) return fallback

  let target, hint
  if (/^win-x64(?:-installer\.exe|(?:-portable|-loose)?\.tar\.gz|\.appx)$/.test(src)) {
    target = 'win7.tar.gz'
    hint = zh ? '如果使用 Windows 7 或 8.x，请下载兼容版。' : 'For Windows 7 or 8.x, download the compatible build.'
  } else if (src === 'mac-x64.dmg') {
    target = 'mac10-x64.dmg'
    hint = zh ? '如果使用 macOS 10 的 Intel Mac，请下载兼容版。' : 'For macOS 10 on an Intel Mac, download the compatible build.'
  } else if (/^linux-(x64|amd64|x86_64|arm64|aarch64|armv7l|loong64|loongarch64)\.(tar\.gz|deb|rpm|AppImage)$/.test(src)) {
    target = src.replace('.', '-legacy.')
    if (src.startsWith('linux-loong')) {
      hint = zh ? '仅当系统使用龙芯旧世界 ABI 时，请下载兼容版。' : 'Use this build only for the LoongArch old-world ABI.'
    } else {
      hint = zh ? '如果系统使用较旧的 glibc，请下载兼容版。' : 'If your system uses an older glibc, download the legacy build.'
    }
  } else {
    return fallback
  }
  const file = `electerm-${tag.slice(1)}-${target}`
  return { hint, file, url: `https://github.com/electerm/electerm/releases/download/${tag}/${file}` }
}
