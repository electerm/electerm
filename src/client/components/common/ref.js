import { transferRefId } from '../../models/transfer.ts'

// components instance reference holder
window.refs = new Map()
window.refsStatic = new Map()
window.refsTransfers = new Map()
window.refsTabs = new Map()
window.filesRef = new Map()

class Ref {
  constructor (key) {
    this.key = key
  }

  add (key, inst) {
    window[this.key].set(key, inst)
  }

  get (key) {
    return window[this.key].get(key)
  }

  forEach (callback) {
    window[this.key].forEach(callback)
  }

  entries () {
    return window[this.key].entries()
  }

  remove (key) {
    window[this.key].delete(key)
  }
}

class TabsRef extends Ref {
  constructor (key) {
    super(key)
    // Map to track add count for each key: key -> number
    this.addCounts = new Map()
  }

  add (key, inst) {
    // Increment add count
    const currentCount = this.addCounts.get(key) || 0
    this.addCounts.set(key, currentCount + 1)

    // Add/update the ref
    window[this.key].set(key, inst)
  }

  remove (key) {
    const currentCount = this.addCounts.get(key) || 0

    if (currentCount <= 0) {
      return
    }

    const newCount = currentCount - 1
    if (newCount === 0) {
      window[this.key].delete(key)
      this.addCounts.delete(key)
    } else {
      this.addCounts.set(key, newCount)
    }
  }
}

// A one-use request keyed by the live tab object. History, restored tabs,
// ordinary duplicates and reloads never inherit a connection capability.
export const sharedSshRequests = new WeakMap()
export const pendingTabMoves = new WeakMap()

export const refs = new Ref('refs')
export const refsTransfers = new Ref('refsTransfers')
export const refsStatic = new Ref('refsStatic')
export const refsTabs = new TabsRef('refsTabs')
export const filesRef = new Ref('filesRef')

// Resolve at the point of use. A tab or row can remount under the same ID.
export function getTerminalRef (tabId) {
  return refs.get('term-' + tabId)
}

export function getTerminalInfoRef (tabId) {
  return refs.get('term-info-' + tabId)
}

export function getSftpRef (tabId) {
  return refs.get('sftp-' + tabId)
}

export function getRemoteViewerRef (tabId) {
  return refs.get('remote-viewer-' + tabId)
}

export function getTabRef (tabId) {
  return refsTabs.get('tab-' + tabId)
}

export function getTabBarRef (batch) {
  return refs.get('tab-bar-' + batch)
}

export function getTransferRef (transfer) {
  return refsTransfers.get(transferRefId(transfer))
}

export function getFileRef (fileId) {
  return filesRef.get('file-' + fileId)
}
