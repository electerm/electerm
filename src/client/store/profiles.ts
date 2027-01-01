import deepCopy from 'json-deep-copy'
import type { DataId } from '../common/bookmark-types'
import { applyProfile, type Endpoint, type Profile } from '../models/profile.ts'
import { resolveConnection } from '../models/connection.ts'

export default {
  applyProfile (tab: Endpoint): Endpoint {
    return applyProfile(tab, window.store.profiles)
  },

  applyProfileToTabs (tab: Endpoint): Endpoint {
    return resolveConnection(tab, window.store.profiles)
  },

  fixProfiles () {
    const { profiles } = window.store
    const len = profiles.length
    let i = len - 1
    for (;i >= 0; i--) {
      const f = profiles[i]
      // migrate old rdp profile key userName -> username
      if (f.rdp?.userName !== undefined) {
        if (typeof f.rdp.userName === 'string') f.rdp.username = f.rdp.userName
        delete f.rdp.userName
      }
      if (f.name) {
        continue
      }
      let count = 0
      let id = 'PROFILE' + i
      while (profiles.find(d => d.id === id)) {
        count = count + 1
        id = 'PROFILE' + count
      }
      const np: Profile = deepCopy(f)
      np.id = id
      np.name = id
      profiles.splice(i, 1, np)
    }
  },

  makeSureProfileDefault (defaultId: DataId) {
    const { profiles } = window.store
    for (const p of profiles) {
      if (p.id !== defaultId) {
        delete p.isDefault
      }
    }
  }
}
