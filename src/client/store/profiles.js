import deepCopy from 'json-deep-copy'
import { applyProfile } from '../models/profile.ts'
import { resolveConnection } from '../models/connection.ts'

export default {
  applyProfile (tab) {
    return applyProfile(tab, window.store.profiles)
  },

  applyProfileToTabs (tab) {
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
        f.rdp.username = f.rdp.userName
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
      const np = deepCopy(f)
      np.id = id
      np.name = id
      profiles.splice(i, 1, np)
    }
  },

  makeSureProfileDefault (defaultId) {
    const { profiles } = window.store
    for (const p of profiles) {
      if (p.id !== defaultId) {
        delete p.isDefault
      }
    }
  }
}
