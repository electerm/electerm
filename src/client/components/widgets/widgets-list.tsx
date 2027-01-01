/**
 * widgets list
 */
import type { DataId } from '../../common/bookmark-types'
import type { ClientStore } from '../../types/platform'
import type { InstalledWidget, WidgetInstance } from '../../types/widgets'
import { errorText } from '../../common/error-text'
import ListItemActions from '../common/list-item-actions'
import React, { useState, useEffect } from 'react'
import {
  Button,
  Input,
  Popconfirm,
  Tabs,
  Tooltip
} from 'antd'
import {
  CloseOutlined,
  ImportOutlined,
  WarningOutlined
} from '@ant-design/icons'
import WidgetInstances from './widget-instances'
import WidgetContact from './widget-contact'
import WidgetImportModal from './widget-import-modal'
import OnlineWidgets from './online-widgets'
import HelpIcon from '../common/help-icon'
import classnames from 'classnames'
import highlight from '../common/highlight'
import Modal from '../common/modal'
import message from '../common/message'
import {
  settingPanelMobileBreakpoint
} from '../../common/constants'
import { openDialog } from '../../services/dialogs.ts'
import {
  auto
} from '@electerm/manate/react'

const e = window.translate

const WIDGET_WIKI = 'https://github.com/electerm/electerm/wiki/User-widget-guide'

interface Props {
  activeItemId?: DataId
  store: ClientStore
  onClickItem?(widget: InstalledWidget): void
}

export default auto(function WidgetsList ({ activeItemId, store, onClickItem }: Props) {
  const { widgetInstances } = store
  const [tab, setTab] = useState('widgets') // widgets, online or instances
  const [widgets, setWidgets] = useState<InstalledWidget[]>([])
  const [keyword, setKeyword] = useState('')
  const [importOpen, setImportOpen] = useState(false)

  useEffect(() => {
    loadWidgets()
  }, [])

  const loadWidgets = async () => {
    try {
      const widgets = await window.store.listWidgets()
      setWidgets(widgets)
    } catch (error) {
      console.error('Failed to load widgets:', error)
    }
  }

  const handleSearch = (e: React.ChangeEvent<globalThis.HTMLInputElement>) => {
    setKeyword(e.target.value)
  }

  const handleTabChange = (key: string) => {
    setTab(key)
  }

  const onClickWidget = (widget: InstalledWidget) => {
    if (onClickItem) {
      return onClickItem(widget)
    }
    window.store.setSettingItem(widget)
    // narrow panels drill into the right col content after picking a widget
    if (window.store.innerWidth <= settingPanelMobileBreakpoint) {
      window.store.settingMobileView = 'content'
    }
  }

  // Install: pick a widget folder, copy it whole into <data dir>/widgets/<id>/
  const installFrom = async (dir: string, overwrite: boolean) => {
    const result = await window.pre.runGlobalAsync('importWidget', dir, !!overwrite)
    if (result && result.needOverwrite) {
      Modal.confirm({
        title: e('import') + '?',
        content: `Widget "${result.id}" is already installed. Replace it with the selected folder?`,
        okText: e('import'),
        cancelText: e('cancel'),
        onOk: () => {
          installFrom(dir, true).catch(err => {
            console.error('import widget error', err)
            message.error(errorText(err))
          })
        }
      })
      return
    }
    await afterInstall(result)
  }

  // Install from a repository: the main process downloads it, finds the widget
  // folder inside it and copies that in, so the renderer only reads what came
  // back. Errors are thrown on purpose — the import modal shows them under the
  // input instead of in a toast that outlives the field.
  const installFromSource = async (input: string, overwrite: boolean) => {
    const result = await window.pre.runGlobalAsync(
      'importWidgetFromSource',
      input,
      !!overwrite
    )
    // the modal is closed either way before asking: two overlays at the same
    // z-index would stack in whatever order the DOM happens to have them
    setImportOpen(false)
    if (result && result.needOverwrite) {
      Modal.confirm({
        title: e('import') + '?',
        content: `Widget "${result.id}" is already installed. Replace it with ${result.source}?`,
        okText: e('import'),
        cancelText: e('cancel'),
        onOk: () => {
          installFromSource(input, true).catch(err => {
            console.error('import widget error', err)
            message.error(errorText(err))
          })
        }
      })
      return
    }
    await afterInstall(result)
  }

  const afterInstall = async (result: { id: string }) => {
    const installed = await window.store.listWidgets()
    setWidgets(installed)
    const item = installed.find(w => w.id === result.id)
    if (item) {
      onClickWidget(item)
      await window.store.startInstalledAssetWidget(item)
    }
  }

  const handleChooseFolder = async () => {
    setImportOpen(false)
    try {
      const dirs = await openDialog({
        title: e('import'),
        properties: ['openDirectory']
      })
      if (!Array.isArray(dirs) || !dirs[0]) {
        return
      }
      await installFrom(dirs[0], false)
    } catch (err) {
      console.error('import widget error', err)
      message.error(errorText(err))
    }
  }

  const handleDelete = async (widget: InstalledWidget) => {
    try {
      await window.pre.runGlobalAsync('deleteWidget', widget.id)
      // the launch list lives in the renderer, so uninstalling has to clear it
      // here: a leftover entry tries to start a folder that is gone, on every
      // launch
      window.store.forgetWidgetAutoRun(widget.id)
      await loadWidgets()
      // deleting stops whatever the widget had running, and the instance list
      // is the main process's (see refreshWidgetInstances)
      await window.store.refreshWidgetInstances()
      if (activeItemId === widget.id) {
        window.store.closeWidgetInstance()
      }
    } catch (err) {
      console.error('delete widget error', err)
      message.error(errorText(err))
    }
  }

  const renderWidgetActions = (widget: InstalledWidget) => {
    // a built-in that a user widget tried to shadow: the built-in wins, and the
    // ignored folder is reported here instead of vanishing
    if (widget.warning) {
      return (
        <Tooltip title={widget.warning}>
          <WarningOutlined className='pointer list-item-widget-error' />
        </Tooltip>
      )
    }
    if (widget.builtin !== false) {
      return null
    }
    if (widget.state === 'error') {
      return (
        <Tooltip title={widget.error}>
          <WarningOutlined className='pointer list-item-widget-error' />
        </Tooltip>
      )
    }
    return (
      <Popconfirm
        title={e('del') + '?'}
        onConfirm={() => handleDelete(widget)}
        okText={e('del')}
        cancelText={e('cancel')}
        placement='top'
      >
        <CloseOutlined
          title={e('del')}
          className='pointer list-item-remove'
        />
      </Popconfirm>
    )
  }

  const renderWidgetItem = (widget: InstalledWidget) => {
    const title = widget.info.name
    const cls = classnames(
      'item-list-unit',
      {
        active: activeItemId === widget.id
      }
    )
    const titleHighlight = highlight(
      title,
      keyword
    )
    return (
      <div
        key={widget.id}
        className={cls}
        onClick={() => onClickWidget(widget)}
      >
        <div
          title={widget.error || title}
          className='elli pd1y pd2x list-item-title'
        >
          {titleHighlight || e('new')}
        </div>
        <ListItemActions>
          {renderWidgetActions(widget)}
        </ListItemActions>
      </div>
    )
  }

  const renderWidgetsList = () => {
    const query = keyword.toLowerCase()
    const filteredWidgets = query
      ? widgets.filter(widget => widget.info.name.toLowerCase().includes(query))
      : widgets

    return (
      <div className='item-list item-type-widgets'>
        {/* On narrow screens the empty detail panel is hidden behind the list. */}
        {!activeItemId && store.innerWidth <= settingPanelMobileBreakpoint && (
          <div className='pd1y'><WidgetContact /></div>
        )}
        <div className='pd1y widgets-import-row'>
          <Button
            block
            icon={<ImportOutlined />}
            onClick={() => setImportOpen(true)}
          >
            {e('import')}
            <span onClick={event => event.stopPropagation()}>
              <HelpIcon link={WIDGET_WIKI} />
            </span>
          </Button>
        </div>
        <div className='pd1y'>
          <Input.Search
            type='text'
            placeholder={e('search')}
            value={keyword}
            onChange={handleSearch}
            className='form-control'
          />
        </div>
        <div className='item-list-wrap pd1y'>
          {filteredWidgets.map(renderWidgetItem)}
        </div>
      </div>
    )
  }

  const renderTabs = () => {
    const instancesTag = e('runningInstances') + ` (${widgetInstances.length})`
    const items = [
      {
        key: 'widgets',
        label: e('widgets'),
        children: null
      },
      {
        key: 'online',
        label: e('online'),
        children: null
      },
      {
        key: 'instances',
        label: instancesTag,
        children: null
      }
    ]
    return (
      <Tabs
        activeKey={tab}
        onChange={handleTabChange}
        items={items}
      />
    )
  }

  // clicking a running instance shows its detail + log in the right column
  // (the widgets list above drills into the run form instead)
  const onClickWidgetInstance = (instance: WidgetInstance) => {
    window.store.selectWidgetInstance(instance)
  }

  const renderInstancesSection = () => {
    return (
      <WidgetInstances
        widgetInstances={widgetInstances}
        activeItemId={activeItemId}
        onClickItem={onClickWidgetInstance}
      />
    )
  }

  return (
    <div>
      {renderTabs()}
      <div className='pd2x pd1y'>
        {
          tab === 'widgets'
            ? renderWidgetsList()
            : tab === 'online'
              ? <OnlineWidgets
                  installed={widgets}
                  onInstalled={async (result) => {
                    await afterInstall(result)
                    setTab('widgets')
                  }}
                />
              : renderInstancesSection()
        }
      </div>
      <WidgetImportModal
        open={importOpen}
        onCancel={() => setImportOpen(false)}
        onImport={(input) => installFromSource(input, false)}
        onChooseFolder={handleChooseFolder}
      />
    </div>
  )
})
