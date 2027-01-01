import type { ClientStore } from './store'
import runIdle from '../common/run-idle.ts'

export function scheduleStartupTasks (store: Pick<ClientStore, 'loadFontList' | 'listWidgets' | 'config' | 'upgradeInfo' | 'onCheckUpdate' | 'onError'>) {
  const tasks: (() => unknown)[] = [
    () => store.loadFontList(),
    () => store.listWidgets(),
    () => {
      if (store.config.checkUpdateOnStart && !store.upgradeInfo.checkingRemoteVersion) {
        store.onCheckUpdate(false)
      }
    }
  ]

  // Give the first session time to mount and request its lazy chunks. Start
  // one job per idle period, without waiting on a slow filesystem or network.
  function next () {
    const task = tasks.shift()
    if (!task) return
    runIdle(() => {
      Promise.resolve().then(task).catch(store.onError)
      next()
    }, { timeout: 1000 })
  }
  window.setTimeout(next, 250)
}
