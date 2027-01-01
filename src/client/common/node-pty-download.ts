// electerm.org groups package architecture aliases under a single download tab.
const downloadTabs: [RegExp, string][] = [
  [/^win-x64(?:-installer\.exe|(?:-portable|-loose)?\.tar\.gz|\.appx)$/, 'windows-win7'],
  [/^mac10-x64\.dmg$/, 'mac-old'],
  [/^mac-arm64\.dmg$/, 'mac-arm64'],
  [/^mac-x64\.dmg$/, 'mac-intel'],
  [/^linux-(x64|amd64|x86_64)\.(tar\.gz|deb|rpm|AppImage|snap)$/, 'linux-x86_64_legacy'],
  [/^linux-(arm64|aarch64)\.(tar\.gz|deb|rpm|AppImage)$/, 'linux-arm64_legacy'],
  [/^linux-armv7l\.(tar\.gz|deb|rpm|AppImage)$/, 'linux-armv7_legacy'],
  [/^linux-(loong64|loongarch64)\.(tar\.gz|deb)$/, 'linux-loong64_legacy']
]

export function nodePtyDownload (src?: string | null) {
  const tab = downloadTabs.find(([pattern]) => pattern.test(src || ''))
  return 'https://electerm.org/#' + (tab ? tab[1] : 'downloads')
}
