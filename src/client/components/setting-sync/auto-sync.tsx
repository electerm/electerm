import { useEffect, useRef } from 'react'
import type { ClientStore } from '../../types/platform'

export default function AutoSync ({ config }: Pick<ClientStore, 'config'>) {
  const lastSyncTimeRef = useRef(0)

  useEffect(() => {
    if (!config.syncSetting?.autoSync || (config.syncSetting.autoSyncInterval ?? 0) <= 0) {
      return
    }
    const checkAndSync = async () => {
      const syncSetting = config.syncSetting || {}
      const { autoSync, autoSyncInterval = 0 } = syncSetting

      if (!autoSync) {
        return
      }

      if (autoSyncInterval <= 0) {
        return
      }

      const now = Date.now()
      const intervalMs = autoSyncInterval * 60 * 1000
      if (now - lastSyncTimeRef.current >= intervalMs) {
        const { store } = window
        if (await store.runAutoSync(autoSyncInterval)) lastSyncTimeRef.current = now
      }
    }

    const intervalId = setInterval(checkAndSync, 10000)
    return () => clearInterval(intervalId)
  }, [
    config.syncSetting?.autoSync,
    config.syncSetting?.autoSyncInterval,
    config.syncSetting?.autoSyncDirection
  ])

  return null
}
