import { Component } from '@electerm/manate/react/class-components'
import Session, { type SessionProps } from './session.tsx'
import type { StoreTab } from '../../store/init-state'
import type layoutAlg from '../layout/layout-alg'
import type { sessionSizes } from '../layout/session-size-alg'

import { pick } from 'lodash-es'
import classNames from 'classnames'
import {
  termControlHeight,
  splitConfig
} from '../../common/constants.ts'
import pixed from '../layout/pixed'

type SessionsProps = Omit<SessionProps,
  'tab' | 'currentBatchTabId' | 'delTab' | 'editTab' | 'reloadTab' | 'computeHeight' | 'width' | 'height'> & {
  tabs: readonly StoreTab[]
  styles: ReturnType<typeof layoutAlg>['wrapStyles']
  sizes: ReturnType<typeof sessionSizes>
  layoutStyle: ReturnType<typeof pixed>
  [key: `activeTabId${number}`]: string | undefined
}

export default class Sessions extends Component<SessionsProps> {
  // Function to reload a tab using store.reloadTab
  reloadTab = (tab: StoreTab) => {
    window.store.updateTab(tab.id, tab)
    window.store.reloadTab(tab.id)
  }

  // Function to delete tab using store.delTab
  delTab = (id: string) => {
    window.store.delTab(id)
  }

  // Function to edit tab properties using store.editItem
  editTab = (id: string, update: Partial<StoreTab>) => {
    window.store.updateTab(id, update)
  }

  computeHeight = (height: number) => {
    const {
      tabsHeight
    } = this.props
    return height -
      tabsHeight -
      termControlHeight
  }

  renderSessions () {
    const {
      tabs,
      activeTabId,
      sizes,
      styles
    } = this.props
    const fallbackSize = sizes[0] || { height: 0, width: 0 }
    const paneStyles = styles.map(pixed)
    const shared = {
      activeTabId,
      ...pick(this.props, [
        'layout',
        'config',
        'resolutions',
        'fileOperation',
        'pinnedQuickCommandBar',
        'tabsHeight',
        'appPath',
        'leftSidePanelWidth',
        'pinned',
        'openedSideBar',
        'fullscreen'
      ]),
      reloadTab: this.reloadTab,
      computeHeight: this.computeHeight,
      delTab: this.delTab,
      editTab: this.editTab
    }
    return tabs.map((tab) => {
      const { id, batch } = tab
      // MCP/AI-created tabs may carry an out-of-range or missing batch.
      // Never crash the whole UI on bad data — fall back to batch 0 size.
      const { height, width } = sizes[batch] || fallbackSize
      const currentBatchTabId = this.props[`activeTabId${batch}`]
      const cls = classNames(
        `session-wrap session-${id}`,
        {
          'session-current': id === activeTabId,
          'session-batch-active': id === currentBatchTabId
        }
      )
      return (
        <div style={paneStyles[batch] || paneStyles[0]} className={cls} key={id}>
          <Session
            {...shared}
            tab={tab}
            width={width}
            height={height}
            currentBatchTabId={currentBatchTabId}
          />
        </div>
      )
    })
  }

  render () {
    const { layoutStyle, tabs, layout } = this.props
    if (!tabs || !tabs.length) {
      return null
    }
    const sessProps = {
      style: layoutStyle,
      className: 'sessions' + (splitConfig[layout]?.handle ? ' sessions-split' : '')
    }
    return (
      <div
        {...sessProps}
      >
        {this.renderSessions()}
      </div>
    )
  }
}
