import { lazy } from 'react'
import { auto } from '@electerm/manate/react'
import { getRemoteMonitorTab } from '../remote-monitor/visibility'
import LazyBoundary, { PanelSuspense } from '../common/lazy-boundary'
import type { ClientStore } from '../../types/platform'

type Props = { store: ClientStore } & ClientStore['terminalInfoProps']

const TerminalInfo = lazy(() => import('./terminal-info'))

export default auto(function TerminalInfoEntry (props: Props) {
  const tab = getRemoteMonitorTab(props.store)
  if (props.store.rightPanelTab !== 'info' || props.pid === undefined || props.pid !== tab?.id) return null

  return (
    <LazyBoundary>
      <PanelSuspense>
        <TerminalInfo {...props} />
      </PanelSuspense>
    </LazyBoundary>
  )
})
