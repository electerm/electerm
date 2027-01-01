import { useMemo } from 'react'
import { MONITOR_ITEM_GROUP, type MonitorItemId } from './monitor-model'
import { useRemoteMonitor } from './session-monitor'

export function useMonitorDetails (sessionId: string, items: readonly MonitorItemId[], enabled?: boolean) {
  const itemsKey = items.join(',')
  const groups = useMemo(() => [...new Set(items.map(id => MONITOR_ITEM_GROUP[id]).filter(Boolean))], [itemsKey])
  const snapshot = useRemoteMonitor(sessionId, groups, enabled)
  return { snapshot, levels: snapshot.levels }
}
