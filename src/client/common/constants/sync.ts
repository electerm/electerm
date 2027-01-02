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
  gitee: 'https://docs.electerm.org/sync/#gitee-access-token',
  github: 'https://docs.electerm.org/sync/#github-token-and-gist',
  custom: 'https://docs.electerm.org/sync/#custom-sync-server',
  cloud: 'https://sync.electerm.org',
  webdav: 'https://docs.electerm.org/sync/#webdav-sync'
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
