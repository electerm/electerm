import { Component } from 'manate/react/class-components'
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

  computeSessionStyle = (batch: number) => {
    const style = this.props.styles[batch] || this.props.styles[0] || {}
    return pixed(style)
  }

  renderSessions () {
    const {
      config,
      tabs,
      activeTabId,
      sizes
    } = this.props
    const fallbackSize = sizes[0] || { height: 0, width: 0 }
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
      const sessionWrapProps = {
        style: this.computeSessionStyle(batch),
        className: cls
      }
      const sessProps = {
        activeTabId,
        layout: this.props.layout,
        tab,
        width,
        height,
        ...pick(this.props, [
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
        config,
        ...pick(this, [
          'reloadTab',
          'computeHeight',
          'delTab',
          'editTab'
        ]),
        currentBatchTabId
      }
      return (
        <div {...sessionWrapProps} key={id}>
          <Session
            {...sessProps}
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
