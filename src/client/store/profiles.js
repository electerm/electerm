import { pickBy } from 'lodash-es'
import deepCopy from 'json-deep-copy'
import { resolveSshAuth } from '../common/ssh-auth-fields.js'
import { connectionMap } from '../common/constants/connection.js'

export default {
  applyProfile (tab) {
    const { profile, type } = tab
    if (type === connectionMap.ssh || (!type && tab.host)) {
      return resolveSshAuth(tab, window.store.profiles)
    }
    if (!profile) {
      return tab
    }
    let p = window.store.profiles.find(x => x.id === profile)
    if (!p) {
      return tab
    }
    p = deepCopy(p)
    delete p.name
    delete p.id
    if (type === connectionMap.rdp) {
      const filtered = pickBy(p.rdp, (value) => value !== undefined && value !== '')
      // which client opens this bookmark is the bookmark's own decision. A
      // profile is shared by many bookmarks (and syncs), so a `false` left in a
      // profile must never turn the local client off for a bookmark that asks
      // for it
      delete filtered.nativeRdp
      return {
        ...tab,
        ...filtered
      }
    } else if (type === connectionMap.vnc) {
      const filtered = pickBy(p.vnc, (value) => value !== undefined && value !== '')
      return {
        ...tab,
        ...filtered
      }
    } else if (type === connectionMap.telnet) {
      const filtered = pickBy(p.telnet, (value) => value !== undefined && value !== '')
      return {
        ...tab,
        ...filtered
      }
    } else if (type === connectionMap.ftp) {
      const filtered = pickBy(p.ftp, (value) => value !== undefined && value !== '')
      return {
        ...tab,
        ...filtered
      }
    }
    delete p.rdp
    delete p.vnc
    delete p.telnet
    delete p.ftp
    const filtered = pickBy(p, (value) => value !== undefined && value !== '')
    return {
      ...tab,
      ...filtered
    }
  },

  applyProfileToTabs (tab) {
    if (tab.connectionHoppings?.length) {
      tab.connectionHoppings = tab.connectionHoppings.map(s => {
        return window.store.applyProfile(s)
      })
    }
    return window.store.applyProfile(tab)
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
