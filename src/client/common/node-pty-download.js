import normalizeReleaseTag from './normalize-release-tag.js'

// Match the published package names. A failed node-pty load alone doesn't
// identify the OS version or prove that an older runtime is required.
export function nodePtyDownload (src, version) {
  const tag = normalizeReleaseTag(version)
  const fallback = { url: 'https://electerm.org/#downloads' }
  if (!tag || !src) return fallback

  let target
  if (/^win-x64(?:-installer\.exe|(?:-portable|-loose)?\.tar\.gz|\.appx)$/.test(src)) {
    target = 'win7.tar.gz'
  } else if (src === 'mac-x64.dmg') {
    target = 'mac10-x64.dmg'
  } else if (/^linux-(x64|amd64|x86_64|arm64|aarch64|armv7l|loong64|loongarch64)\.(tar\.gz|deb|rpm|AppImage)$/.test(src)) {
    target = src.replace('.', '-legacy.')
  } else {
    return fallback
  }
  const file = `electerm-${tag.slice(1)}-${target}`
  return { file, url: `https://github.com/electerm/electerm/releases/download/${tag}/${file}` }
}
