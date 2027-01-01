import type { ReactNode } from 'react'
import type { StoreState, StoreTab } from '../store/init-state'
import type { ClientStore } from './platform'

export interface RemoteSessionProps {
  tab: StoreTab
  // The desktop viewers receive the tab, but no separate ID from Session.
  id?: string
  config: ClientStore['config']
  width: number
  height: number
  fullscreen: boolean
  resolutions: StoreState['resolutions']
  fullscreenIcon(): ReactNode
  editTab(id: string, update: Partial<StoreTab>): void
  reloadTab(tab: StoreTab): void
}

export interface RemoteControlOptions {
  fixedPosition?: boolean
  showExitFullscreen?: boolean
  className?: string
}
