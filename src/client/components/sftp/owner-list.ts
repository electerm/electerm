/**
 * get owner group/users list of local and remote sessions
 *
 * for mac list users: `dscl . -list /Users UniqueID`
 * for mac list groups: `dscl . list /Groups PrimaryGroupID`
 * for linux list users: `cat /etc/passwd`
 * for linux list groups: `cat /etc/group`
 * for windows list users: do not know yet
 * for windows list groups: do not know yet
 */

import { runCmd } from '../terminal/terminal-apis'
import { isWin, isMac } from '../../common/platform.ts'

type OwnerNames = Record<string, string>

function parseNames (str: string) {
  return str.split('\n')
    .reduce<OwnerNames>((p, d) => {
      const [name, , id] = d.split(':')
      return {
        ...p,
        [id + '']: name
      }
    }, {})
}

const linuxListUser = 'cat /etc/passwd'
const linuxListGroup = 'cat /etc/group'

// The local shell (node-bash) only exists on desktop builds; web/mobile builds
// (electerm-web in a browser, electerm-ios/electerm-android) ship without it, so
// `fs.run` rejects. These owner/group lists are a best-effort nicety for the
// local file panel, and every rejection would surface as a spurious error
// notification on those platforms — skip the probe entirely when we know there
// is no local shell. `hasNodePty === false` is the explicit signal reported by
// the server (see checkNodePty); an absent flag keeps desktop behaviour intact.
const noLocalShell = isWin || window.et.hasNodePty === false

export async function remoteListUsers (pid: string): Promise<OwnerNames> {
  const users = await runCmd(pid, linuxListUser)
    .catch(console.error)
  if (typeof users === 'string' && users) {
    return parseNames(users)
  }
  return {}
}

export async function remoteListGroups (pid: string): Promise<OwnerNames> {
  const groups = await runCmd(pid, linuxListGroup)
    .catch(console.error)
  if (typeof groups === 'string' && groups) {
    return parseNames(groups)
  }
  return {}
}

export async function localListUsers (): Promise<OwnerNames> {
  if (noLocalShell || !window.fs.run) {
    return {}
  } else if (isMac) {
    const g = await window.fs.run('dscl . -list /Users UniqueID')
      .catch(console.error)
    return g
      ? g.split('\n')
        .reduce((p, s) => {
          const [name, id] = s.split(/\s+/)
          if (!id) {
            return p
          }
          return {
            ...p,
            [id + '']: name
          }
        }, {})
      : {}
  } else {
    const g = await window.fs.run(linuxListUser).catch(console.error)
    return g
      ? parseNames(g)
      : {}
  }
}

export async function localListGroups (): Promise<OwnerNames> {
  if (noLocalShell || !window.fs.run) {
    return {}
  } else if (isMac) {
    const g = await window.fs.run('dscl . list /Groups PrimaryGroupID')
      .catch(console.error)
    return g
      ? g.split('\n')
        .reduce((p, s) => {
          const [name, id] = s.split(/\s+/)
          return {
            ...p,
            [id + '']: name
          }
        }, {})
      : {}
  } else {
    const g = await window.fs.run(linuxListGroup).catch(console.error)
    return g
      ? parseNames(g)
      : {}
  }
}
