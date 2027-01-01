import { buildConst } from '../build-const.ts'

export const syncTypes = buildConst([
  'github',
  'gitee',
  'custom',
  'cloud',
  'webdav'
])

export type SyncType = keyof typeof syncTypes

export const allowedSyncTypes = (): SyncType[] => {
  const custom = window.et.syncTypes
  if (!Array.isArray(custom)) {
    return Object.keys(syncTypes) as SyncType[]
  }
  const list = custom.filter((type: unknown): type is SyncType =>
    typeof type === 'string' && Object.hasOwn(syncTypes, type)
  )
  return list.length
    ? list
    : Object.keys(syncTypes) as SyncType[]
}

export const syncTokenCreateUrls = {
  gitee: 'https://gitee.com/github-zxdong262/electerm/wikis/Create%20personal%20access%20token?sort_id=3028409',
  github: 'https://github.com/electerm/electerm/wiki/Create-personal-access-token',
  custom: 'https://github.com/electerm/electerm/wiki/Custom-sync-server',
  cloud: 'https://sync.electerm.org',
  webdav: 'https://github.com/electerm/electerm/wiki/WebDAV-sync'
} satisfies Record<SyncType, string>

export const syncDataMaps = {
  settings: ['config'],
  bookmarks: ['bookmarks', 'bookmarkGroups'],
  terminalThemes: ['terminalThemes'],
  quickCommands: ['quickCommands'],
  profiles: ['profiles'],
  aiConfigs: ['aiConfigs'],
  addressBookmarks: ['addressBookmarks'],
  workspaces: ['workspaces'],
  triggers: ['triggers']
} as const
