import getProxy from '../../common/get-proxy.ts'
import { sameAccount, sameRoute } from '../../common/bookmark-password.ts'
import type { Endpoint } from '../../models/profile'
import type { StoreTab } from '../../store/init-state'
import type { ClientStore } from '../../types/platform'
import type { PaneFile } from '../../types/sftp-view'

// The clipboard only holds the paths of the entries copied here.
export interface CopiedFiles {
  text: string
  server: Endpoint
  files: (PaneFile & { tabId: string })[]
}

// What a tab's remote paths belong to: its connection settings and the login
// SFTP really used, which the settings do not always name.
export function serverOf (tab: StoreTab, login: string | undefined, store: ClientStore): Endpoint {
  const server = store.applyProfileToTabs(tab)
  const ftp = server.type === 'ftp'
  return {
    ...server,
    type: ftp ? 'ftp' : 'ssh',
    port: server.port || (ftp ? 21 : 22),
    username: login || (ftp ? server.user || 'anonymous' : server.username),
    proxy: getProxy(server, store.config)
  }
}

// The same test as for writing a typed password into a bookmark. Without a
// login name there is nothing to compare, so the answer is no.
export function isSameServer (a: Endpoint, b: Endpoint, store: ClientStore) {
  return !!a.username && a.type === b.type && sameAccount(a, b) && sameRoute(a, b, store)
}
