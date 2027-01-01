import type { ComponentType } from 'react'
import type { DataId } from '../../common/bookmark-types'
import type { SettingsTabProps } from './setting-modal'
import { auto } from 'manate/react'
import SettingsPage from './settings-page'
import SettingAI from './setting-ai'
import SettingCol from './col'
import { PanelSuspense } from '../common/lazy-boundary'
import SyncSettingEntry from '../setting-sync/setting-sync'
import Shortcuts from '../shortcuts/shortcuts'
import SettingPasswords from './setting-passwords'
import RemoteSettings from '../electerm-remote/remote-settings'
import {
  CodeOutlined, ControlOutlined, DesktopOutlined, KeyOutlined, RobotOutlined,
  SwapOutlined, ThunderboltOutlined
} from '@ant-design/icons'
import {
  settingMap,
  settingCommonId,
  settingSyncId,
  settingRemoteId,
  settingTerminalId,
  settingAIId,
  settingShortcutsId,
  settingPasswordsId
} from '../../common/constants'
import { pick } from 'lodash-es'
import { isAIDisabled } from '../../common/ai-feature'

const icons: Partial<Record<DataId, typeof ControlOutlined>> = {
  [settingCommonId]: ControlOutlined,
  [settingTerminalId]: CodeOutlined,
  [settingAIId]: RobotOutlined,
  [settingShortcutsId]: ThunderboltOutlined,
  [settingSyncId]: SwapOutlined,
  [settingRemoteId]: DesktopOutlined,
  [settingPasswordsId]: KeyOutlined
}

export default auto(function TabSettings (props: SettingsTabProps) {
  const {
    settingTab
  } = props
  if (settingTab !== settingMap.setting) {
    return null
  }
  const {
    settingItem,
    listProps,
    store
  } = props
  let elem = null

  const sid = settingItem.id
  if (sid === settingSyncId) {
    const syncProps = pick(store, [
      'config',
      'isSyncingSetting',
      'isSyncDownload',
      'isSyncUpload',
      'syncType',
      'syncServerStatus'
    ])
    const SyncSetting: ComponentType<typeof syncProps> = SyncSettingEntry
    elem = <SyncSetting {...syncProps} />
  } else if (sid === settingRemoteId && !window.et.isWebApp) {
    elem = <RemoteSettings />
  } else if (sid === settingAIId && !isAIDisabled()) {
    elem = <SettingAI autoCompress={store.aiAutoCompress} config={store.config} />
  } else if (sid === settingShortcutsId) {
    elem = <Shortcuts shortcuts={store.config.shortcuts} />
  } else if (sid === settingPasswordsId) {
    elem = (
      <PanelSuspense>
        <SettingPasswords bookmarks={store.bookmarks} editItem={store.editItem} />
      </PanelSuspense>
    )
  } else {
    // Non-English editors also load a component locale on first use.
    // Keep the navigation responsive while that module resolves.
    elem = (
      <PanelSuspense>
        <SettingsPage key={sid} terminal={sid === settingTerminalId} config={store.config} store={store} />
      </PanelSuspense>
    )
  }

  return (
    <div
      className='setting-tabs-setting'
    >
      <SettingCol>
        <nav className='item-type-setting preferences-nav' aria-label={window.translate('settings')}>
          {listProps.list.map(item => {
            if (!item || typeof item !== 'object' || !('title' in item) || typeof item.title !== 'string') return null
            const Icon = icons[item.id]
            return (
              <button
                key={item.id} type='button' className='item-list-unit'
                aria-current={sid === item.id ? 'page' : undefined}
                onClick={() => listProps.onClickItem(item, settingMap.setting)}
              >
                {Icon && <Icon />}
                <span className='list-item-title'>{item.title}</span>
              </button>
            )
          })}
        </nav>
        {elem}
      </SettingCol>
    </div>
  )
})
